import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { db } from "@/lib/db";
import { createColombiaDate } from "@/lib/api";
import { verifyEntityMutationAccess } from "@/lib/auth-guards";
import { toNumber } from "@/lib/decimal-serializer";
import { validateBody, transactionUpdateSchema } from "@/lib/validations";
import {
  applyBalanceDelta,
  applyBudgetDelta,
  assertSubAccountBelongsToAccount,
  getTransactionBalanceDelta,
  type FinanceLedgerClient,
  type TransactionType,
} from "@/lib/finance-ledger";
import {
  getPaymentInstallmentIds,
  getPaymentMeta,
  isDebtPaymentTransaction,
  isInternalNotes,
  parseLegacyPaymentMeta,
  serializePaymentMeta,
} from "@/lib/finance/payment-metadata";

type BudgetRecord = Awaited<ReturnType<typeof db.budget.findFirst>>;

function normalizeSubAccountId(value: string | null | undefined) {
  return value && value !== "none" && value !== "__none__" ? value : null;
}

/**
 * F-70b · Al cambiar la cuenta/bolsillo de un pago de deuda, las cuotas que
 * pagó deben mostrar "Paga desde" la cuenta nueva (y las cuotas siguientes de
 * la misma compra también, para que el próximo pago salga de ahí).
 */
async function syncDebtPaymentAccount(
  tx: FinanceLedgerClient,
  params: {
    userId: string;
    transactionId: string;
    notes: string | null | undefined;
    internalMeta: string | null | undefined;
    accountId: string | null;
    subAccountId: string | null;
  }
) {
  const { userId, transactionId, notes, internalMeta, accountId, subAccountId } = params;
  if (!accountId) return;
  const meta = getPaymentMeta(notes, internalMeta);
  const ids = getPaymentInstallmentIds(notes, internalMeta);
  if (ids.length === 0) return;

  const paidRows = await tx.installment.findMany({
    where: { id: { in: ids } },
    include: { debt: { select: { userId: true } } },
  });
  const ownRows = paidRows.filter((row) => row.debt.userId === userId);
  if (ownRows.length === 0) return;

  if (meta?.kind === "abono") {
    // El abono es un gasto real de la cuenta elegida: se actualiza el registro
    // del abono y las cuotas sobre las que se aplicó.
    await tx.abono.updateMany({
      where: { transactionId, userId },
      data: { accountId, subAccountId },
    });
    await tx.installment.updateMany({
      where: { id: { in: ownRows.map((row) => row.id) } },
      data: { accountId, subAccountId },
    });
    return;
  }

  // Pago de cuota(s): actualizar la cadena completa de cada compra pagada
  // (la cuota pagada + las siguientes de la misma compra).
  const debtIds = [...new Set(ownRows.map((row) => row.debtId))];
  const chainCandidates = await tx.installment.findMany({
    where: { debtId: { in: debtIds } },
    select: {
      id: true,
      debtId: true,
      description: true,
      totalInstallments: true,
      purchaseDate: true,
    },
  });
  const toUpdate = new Set<string>(ownRows.map((row) => row.id));
  for (const paid of ownRows) {
    const purchaseTime = new Date(paid.purchaseDate).getTime();
    for (const row of chainCandidates) {
      if (row.debtId !== paid.debtId) continue;
      if (row.description !== paid.description) continue;
      if (row.totalInstallments !== paid.totalInstallments) continue;
      if (new Date(row.purchaseDate).getTime() !== purchaseTime) continue;
      toUpdate.add(row.id);
    }
  }
  await tx.installment.updateMany({
    where: { id: { in: [...toUpdate] } },
    data: { accountId, subAccountId },
  });
}

export async function PUT(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ error: "No autorizado" }, { status: 401 });
    }

    const { id } = await params;
    let body;
    try {
      body = await validateBody(req, transactionUpdateSchema);
    } catch (err) {
      if (err instanceof Response) return err;
      return NextResponse.json({ error: "Datos inválidos" }, { status: 400 });
    }

    const existing = await db.transaction.findFirst({
      where: { id, userId: session.user.id },
    });
    if (!existing) {
      return NextResponse.json({ error: "Transacción no encontrada" }, { status: 404 });
    }

    const counterpart = existing.relatedTransactionId
      ? await db.transaction.findFirst({
          where: { id: existing.relatedTransactionId, userId: session.user.id },
        })
      : null;

    const oldAmount = toNumber(existing.amount);
    const newType = (body.type ?? existing.type) as TransactionType;
    const newAmount = body.amount !== undefined ? body.amount : oldAmount;
    const debtLinked = isDebtPaymentTransaction(existing);

    if (body.description !== undefined && !body.description.trim()) {
      return NextResponse.json(
        { error: "La descripción no puede quedar vacía" },
        { status: 400 }
      );
    }

    // Los pagos de deuda (cuotas, tarjeta, préstamos y abonos) mueven tu deuda
    // además de la cuenta. Editar su monto o su tipo sin reversar el pago
    // dejaría la deuda descuadrada; el servidor lo impide con un mensaje claro.
    const changesAmount =
      body.amount !== undefined && Math.abs(body.amount - oldAmount) > 0.0001;
    const changesType = body.type !== undefined && body.type !== existing.type;
    if (debtLinked && (changesAmount || changesType)) {
      return NextResponse.json(
        {
          error:
            "Este movimiento es un pago de deuda. Para cambiar el monto o el tipo, revierte el pago y regístralo de nuevo desde Deudas.",
        },
        { status: 400 }
      );
    }

    const newAccountId =
      body.accountId !== undefined ? body.accountId : existing.accountId;
    const newSubAccountId =
      body.subAccountId !== undefined
        ? normalizeSubAccountId(body.subAccountId)
        : existing.subAccountId;
    const newDescription =
      body.description !== undefined ? body.description : existing.description;
    const newDate =
      body.date !== undefined
        ? createColombiaDate(body.date.split("T")[0])
        : existing.date;
    // F-70b · El payload interno de pagos de deuda (installmentIds/JSON) se
    // guarda en `internalMeta`. Si una fila vieja lo tiene en `notes`, se
    // migra al editarse y se oculta: nunca se guarda como nota visible.
    const hadLegacyInternalNotes = !existing.internalMeta && isInternalNotes(existing.notes);
    const legacyMeta = hadLegacyInternalNotes
      ? parseLegacyPaymentMeta(existing.notes)
      : null;
    const newInternalMeta =
      existing.internalMeta ??
      (legacyMeta ? serializePaymentMeta(legacyMeta) : null);
    const requestedNotes =
      body.notes !== undefined ? body.notes : hadLegacyInternalNotes ? null : existing.notes;
    const newNotes =
      requestedNotes && isInternalNotes(requestedNotes)
        ? null
        : requestedNotes?.trim()
          ? requestedNotes
          : null;
    const newReceiptUrl =
      body.receiptUrl !== undefined ? body.receiptUrl : existing.receiptUrl;

    const existingDestAccountId =
      existing.type === "transfer" ? counterpart?.accountId ?? null : null;
    const existingDestSubAccountId =
      existing.type === "transfer" ? counterpart?.subAccountId ?? null : null;
    const destAccountId =
      body.transferToAccountId !== undefined
        ? body.transferToAccountId
        : existingDestAccountId;
    const destSubAccountId =
      body.transferToSubAccountId !== undefined
        ? normalizeSubAccountId(body.transferToSubAccountId)
        : normalizeSubAccountId(existingDestSubAccountId);

    // Transferencia entre cuentas propias: exige destino (excepto un pago de
    // deuda con tarjeta, que es una salida de una sola pata, o una transferencia
    // vieja que nunca tuvo contraparte).
    const isSingleLegTransfer =
      newType === "transfer" && !debtLinked && existing.type === "transfer" && !counterpart;
    if (newType === "transfer" && !debtLinked) {
      if (!newAccountId) {
        return NextResponse.json(
          { error: "Elige la cuenta origen de la transferencia" },
          { status: 400 }
        );
      }
      if (!destAccountId && !isSingleLegTransfer) {
        return NextResponse.json(
          { error: "Elige la cuenta destino de la transferencia" },
          { status: 400 }
        );
      }
      if (
        destAccountId &&
        newAccountId === destAccountId &&
        normalizeSubAccountId(newSubAccountId) ===
          normalizeSubAccountId(destSubAccountId)
      ) {
        return NextResponse.json(
          { error: "El origen y el destino de la transferencia no pueden ser el mismo lugar" },
          { status: 400 }
        );
      }
    }

    const isTransfer = newType === "transfer";
    const newCategory = isTransfer
      ? debtLinked
        ? existing.category
        : null
      : body.category !== undefined
        ? body.category || null
        : existing.category;
    const newSubCategory = isTransfer
      ? debtLinked
        ? existing.subCategory
        : null
      : body.subCategory !== undefined
        ? body.subCategory || null
        : existing.subCategory;
    const newExcludeFromBudget = isTransfer
      ? debtLinked
        ? Boolean(existing.excludeFromBudget)
        : false
      : body.excludeFromBudget !== undefined
        ? Boolean(body.excludeFromBudget)
        : Boolean(existing.excludeFromBudget);

    const entitiesToVerify: { type: "account" | "subAccount" | "debt"; id: string }[] = [];
    if (newAccountId) entitiesToVerify.push({ type: "account", id: newAccountId });
    if (newSubAccountId) entitiesToVerify.push({ type: "subAccount", id: newSubAccountId });
    if (isTransfer && !debtLinked && destAccountId) {
      entitiesToVerify.push({ type: "account", id: destAccountId });
    }
    if (isTransfer && !debtLinked && destSubAccountId) {
      entitiesToVerify.push({ type: "subAccount", id: destSubAccountId });
    }
    const accessError = await verifyEntityMutationAccess(
      session.user.id,
      entitiesToVerify
    );
    if (accessError) return accessError;

    try {
      await assertSubAccountBelongsToAccount(
        db,
        newSubAccountId,
        newAccountId,
        "El bolsillo origen no pertenece a la cuenta origen"
      );
      if (isTransfer && !debtLinked) {
        await assertSubAccountBelongsToAccount(
          db,
          destSubAccountId,
          destAccountId,
          "El bolsillo destino no pertenece a la cuenta destino"
        );
      }
    } catch (validationError) {
      return NextResponse.json(
        {
          error:
            validationError instanceof Error
              ? validationError.message
              : "La cuenta o el bolsillo no son válidos",
        },
        { status: 400 }
      );
    }

    const keepIncomingPair =
      existing.type === "income" &&
      counterpart?.type === "transfer" &&
      newType === "income" &&
      !debtLinked;

    // Al editar la pata de ingreso, la cuenta elegida es el destino de la
    // transferencia. Si coincide con el origen, el dinero saldría y entraría
    // en el mismo lugar; se rechaza igual que al crear una transferencia.
    if (
      keepIncomingPair &&
      counterpart &&
      counterpart.accountId === newAccountId &&
      normalizeSubAccountId(counterpart.subAccountId) ===
        normalizeSubAccountId(newSubAccountId)
    ) {
      return NextResponse.json(
        { error: "El origen y el destino de la transferencia no pueden ser el mismo lugar" },
        { status: 400 }
      );
    }

    const updated = await db.$transaction(async (tx) => {
      const reverseRow = async (row: typeof existing) => {
        const delta = getTransactionBalanceDelta(
          row.type as TransactionType,
          toNumber(row.amount)
        );
        await applyBalanceDelta(tx, {
          accountId: row.accountId,
          subAccountId: row.subAccountId,
          amount: -delta,
        });
        if (row.type === "income" || row.type === "expense") {
          await applyBudgetDelta(tx, {
            userId: session.user.id,
            category: row.category,
            subCategory: row.subCategory,
            type: row.type,
            amount: -toNumber(row.amount),
            excludeFromBudget: row.excludeFromBudget,
            date: row.date,
          });
        }
      };

      if (keepIncomingPair && counterpart) {
        // Editar la pata de destino (ingreso) de una transferencia mantiene el
        // par: se sincronizan monto, fecha y descripción en ambas patas.
        await reverseRow(existing);
        await reverseRow(counterpart);

        const baseDescription = newDescription.replace(
          /^Transferencia recibida:\s*/i,
          ""
        );
        await tx.transaction.update({
          where: { id: counterpart.id },
          data: {
            amount: newAmount,
            description: baseDescription,
            date: newDate,
          },
        });
        await applyBalanceDelta(tx, {
          accountId: counterpart.accountId,
          subAccountId: counterpart.subAccountId,
          amount: -newAmount,
        });

        const updatedPrimary = await tx.transaction.update({
          where: { id },
          data: {
            amount: newAmount,
            description: newDescription,
            accountId: newAccountId,
            subAccountId: newSubAccountId,
            category: newCategory,
            subCategory: newSubCategory,
            date: newDate,
            notes: newNotes,
            internalMeta: newInternalMeta,
            excludeFromBudget: newExcludeFromBudget,
            receiptUrl: newReceiptUrl,
          },
          include: {
            account: { select: { id: true, name: true, type: true, color: true } },
            subAccount: { select: { id: true, name: true } },
          },
        });
        await applyBalanceDelta(tx, {
          accountId: newAccountId,
          subAccountId: newSubAccountId,
          amount: newAmount,
        });
        await applyBudgetDelta(tx, {
          userId: session.user.id,
          category: newCategory,
          subCategory: newSubCategory,
          type: "income",
          amount: newAmount,
          excludeFromBudget: newExcludeFromBudget,
          date: newDate,
        });
        return updatedPrimary;
      }

      // Revertir la transacción original y su contraparte (si existía).
      await reverseRow(existing);
      if (counterpart) {
        await reverseRow(counterpart);
        await tx.transaction.delete({ where: { id: counterpart.id } });
      }

      const shouldCreateCounterpart =
        isTransfer && !debtLinked && Boolean(destAccountId);

      let updatedPrimary = await tx.transaction.update({
        where: { id },
        data: {
          type: newType,
          amount: newAmount,
          description: newDescription,
          accountId: newAccountId,
          subAccountId: newSubAccountId,
          category: newCategory,
          subCategory: newSubCategory,
          date: newDate,
          notes: newNotes,
          internalMeta: newInternalMeta,
          excludeFromBudget: newExcludeFromBudget,
          receiptUrl: newReceiptUrl,
          relatedTransactionId: null,
        },
        include: {
          account: { select: { id: true, name: true, type: true, color: true } },
          subAccount: { select: { id: true, name: true } },
        },
      });

      await applyBalanceDelta(tx, {
        accountId: newAccountId,
        subAccountId: newSubAccountId,
        amount: getTransactionBalanceDelta(newType, newAmount),
      });
      if (newType !== "transfer") {
        await applyBudgetDelta(tx, {
          userId: session.user.id,
          category: newCategory,
          subCategory: newSubCategory,
          type: newType,
          amount: newAmount,
          excludeFromBudget: newExcludeFromBudget,
          date: newDate,
        });
      }

      if (shouldCreateCounterpart && destAccountId) {
        const sourceAccount = await tx.account.findUnique({
          where: { id: newAccountId || "" },
          select: { name: true },
        });
        const createdCounterpart = await tx.transaction.create({
          data: {
            userId: session.user.id,
            type: "income",
            amount: newAmount,
            description: `Transferencia recibida: ${newDescription}`,
            accountId: destAccountId,
            subAccountId: destSubAccountId,
            category: "Otros",
            date: newDate,
            notes: `Transferencia desde ${sourceAccount?.name || "cuenta"}`,
            excludeFromBudget: true,
            relatedTransactionId: updatedPrimary.id,
          },
        });
        await applyBalanceDelta(tx, {
          accountId: destAccountId,
          subAccountId: destSubAccountId,
          amount: newAmount,
        });
        updatedPrimary = await tx.transaction.update({
          where: { id: updatedPrimary.id },
          data: { relatedTransactionId: createdCounterpart.id },
          include: {
            account: { select: { id: true, name: true, type: true, color: true } },
            subAccount: { select: { id: true, name: true } },
          },
        });
      }

      // F-70b · Si cambió la cuenta/bolsillo de un pago de deuda, las cuotas
      // que pagó (y las siguientes de la misma compra) deben apuntar a la
      // cuenta nueva para que "Paga desde" no siga mostrando la vieja.
      if (
        debtLinked &&
        (newAccountId !== existing.accountId ||
          normalizeSubAccountId(newSubAccountId) !== existing.subAccountId)
      ) {
        await syncDebtPaymentAccount(tx, {
          userId: session.user.id,
          transactionId: existing.id,
          notes: existing.notes,
          internalMeta: newInternalMeta,
          accountId: newAccountId ?? null,
          subAccountId: normalizeSubAccountId(newSubAccountId),
        });
      }

      return updatedPrimary;
    });

    return NextResponse.json(updated);
  } catch (error) {
    if (error instanceof Response) return error;
    console.error("Update transaction error:", error);
    return NextResponse.json({ error: "Error al actualizar transacción" }, { status: 500 });
  }
}

export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ error: "No autorizado" }, { status: 401 });
    }

    const { id } = await params;

    const existing = await db.transaction.findFirst({
      where: { id, userId: session.user.id },
    });

    if (!existing) {
      return NextResponse.json({ error: "Transacción no encontrada" }, { status: 404 });
    }

    // Helper: reverse a balance on account or subAccount
    const reverseBalance = async (accId: string | null, subAccId: string | null, amount: number) => {
      if (subAccId) {
        await db.subAccount.update({
          where: { id: subAccId },
          data: { balance: { increment: toNumber(amount) } },
        });
      } else if (accId) {
        await db.account.update({
          where: { id: accId },
          data: { balance: { increment: toNumber(amount) } },
        });
      }
    };

    // --- Handle transfer counterpart deletion ---
    if (existing.type === "transfer" && existing.relatedTransactionId) {
      // This is a source transfer transaction — also delete the counterpart income tx
      const counterpart = await db.transaction.findFirst({
        where: { id: existing.relatedTransactionId, userId: session.user.id },
      });

      // Reverse source account balance (transfer deducts from source, so add back)
      await reverseBalance(existing.accountId, existing.subAccountId, toNumber(existing.amount));

      // Reverse destination account balance and delete counterpart
      if (counterpart) {
        await reverseBalance(counterpart.accountId, counterpart.subAccountId, -toNumber(counterpart.amount));
        await db.transaction.delete({ where: { id: counterpart.id } });
      }

      // Reverse budget for counterpart if applicable
      if (counterpart?.category && !counterpart.excludeFromBudget) {
        // Find matching budget (subCategory-specific first, then parent)
        let counterpartBudget: BudgetRecord = null;
        if (counterpart.subCategory) {
          counterpartBudget = await db.budget.findFirst({
            where: { userId: session.user.id, category: counterpart.category, subCategory: counterpart.subCategory, type: "income" },
          });
        }
        if (!counterpartBudget) {
          counterpartBudget = await db.budget.findFirst({
            where: { userId: session.user.id, category: counterpart.category, subCategory: null, type: "income" },
          });
        }
        if (counterpartBudget) {
          await db.budget.update({
            where: { id: counterpartBudget.id },
            data: { spent: { increment: -counterpart.amount } },
          });
        }
      }

      await db.transaction.delete({ where: { id } });
      return NextResponse.json({ success: true });
    }

    // --- Handle transfer counterpart (income side) deletion ---
    if (existing.type === "income" && existing.relatedTransactionId) {
      // This is the destination side of a transfer — also delete the source transfer tx
      const sourceTransfer = await db.transaction.findFirst({
        where: { id: existing.relatedTransactionId, userId: session.user.id },
      });

      // Reverse destination account balance (income added to destination, so subtract)
      await reverseBalance(existing.accountId, existing.subAccountId, -toNumber(existing.amount));

      // Reverse source account balance and delete source transfer
      if (sourceTransfer) {
        await reverseBalance(sourceTransfer.accountId, sourceTransfer.subAccountId, toNumber(sourceTransfer.amount));
        await db.transaction.delete({ where: { id: sourceTransfer.id } });
      }

      // Reverse budget for source if applicable
      // (transfers don't typically have budgets, but handle just in case)

      await db.transaction.delete({ where: { id } });
      return NextResponse.json({ success: true });
    }

    // --- Regular income / expense deletion (unchanged logic) ---

    // Reverse balance change on the correct entity
    const reverseAmount = existing.type === "income" ? -toNumber(existing.amount) : existing.type === "expense" ? toNumber(existing.amount) : 0;
    if (reverseAmount !== 0) {
      await reverseBalance(existing.accountId, existing.subAccountId, reverseAmount);
    }

    // Reverse budget spent (with subCategory matching)
    if (existing.category && !existing.excludeFromBudget) {
      const budgetType = existing.type === "income" ? "income" : "expense";
      let budget: BudgetRecord = null;
      // Try subCategory-specific budget first
      if (existing.subCategory) {
        budget = await db.budget.findFirst({
          where: { userId: session.user.id, category: existing.category, subCategory: existing.subCategory, type: budgetType },
        });
      }
      // Fall back to parent budget
      if (!budget) {
        budget = await db.budget.findFirst({
          where: { userId: session.user.id, category: existing.category, subCategory: null, type: budgetType },
        });
      }
      if (budget) {
        await db.budget.update({
          where: { id: budget.id },
          data: { spent: { increment: -existing.amount } },
        });
      }
    }

    await db.transaction.delete({ where: { id } });

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Delete transaction error:", error);
    return NextResponse.json({ error: "Error al eliminar transacción" }, { status: 500 });
  }
}
