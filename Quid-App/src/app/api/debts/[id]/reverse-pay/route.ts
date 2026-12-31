import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { db } from "@/lib/db";
import { toNumber } from "@/lib/decimal-serializer";
import { adjustBudgetSpent, applyCreditInstallmentBudgetImpact } from "@/lib/budget-impact";
import { applyBalanceDelta } from "@/lib/finance-ledger";
import { syncDebtState } from "@/lib/debts/sync-debt-state";
import { getPurchaseRemainingCapital } from "@/lib/installment-payment";
import {
  getPaymentInstallmentIds,
  getPaymentMeta,
} from "@/lib/finance/payment-metadata";

/**
 * Reverse the last payment made for a debt's installments.
 *
 * With the "mark as paid + auto-create next" model:
 * - When we paid: installment was marked isPaid=true, and a NEW installment was auto-created
 * - To reverse: delete the auto-created next installment, then mark the original back as unpaid
 * - Also restores account/subaccount balances, deletes transactions, reverses budget, restores debt.currentBalance
 */
export async function POST(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ error: "No autorizado" }, { status: 401 });
    }

    const { id } = await params;

    const debt = await db.debt.findFirst({
      where: { id, userId: session.user.id },
    });

    if (!debt) {
      return NextResponse.json({ error: "Deuda no encontrada" }, { status: 404 });
    }

    // ── 1. Find the most recent PAYMENT transactions for this debt ──
    // Note: Only look for "Pago" transactions, NOT "Abono" transactions (those have their own reverse endpoint)
    // CC payments are "transfer" type, loan payments are "expense" type
    const transactions = await db.transaction.findMany({
      where: {
        userId: session.user.id,
        sourceModule: "finance",
        sourceId: debt.id,
        type: { in: ["expense", "transfer"] },
        description: { startsWith: "Pago" },
        // F-70b · Los pagos nuevos tienen `notes = null` e `internalMeta`; los
        // viejos traen el payload en notas. Se excluyen solo los abonos viejos.
        OR: [
          { notes: null },
          { notes: { not: { startsWith: "Abono a capital" } } },
        ],
      },
      orderBy: { createdAt: "desc" },
    });

    if (transactions.length === 0) {
      return NextResponse.json(
        { error: "No hay pagos para reversar" },
        { status: 400 }
      );
    }

    // Group the MOST RECENT transactions into a batch (created within 2 seconds of the newest one)
    // This ensures we only reverse ONE payment operation, even if the user pressed pay multiple times
    const mostRecentTime = transactions[0].createdAt.getTime();
    const batchTransactions = transactions.filter(
      (tx) => Math.abs(tx.createdAt.getTime() - mostRecentTime) < 2000
    );

    // Calculate total amount from the batch transactions
    const batchTotalAmount = batchTransactions.reduce((sum, tx) => sum + toNumber(tx.amount), 0);

    // ── 2. Identify the installments that were paid in this batch ──
    // Strategy A: extraer los IDs del metadato nuevo (`internalMeta`) o, en
    // filas viejas, del payload que quedó dentro de `notes`.
    let allInstallmentIds: string[] = [];
    for (const tx of batchTransactions) {
      const fromMeta = getPaymentInstallmentIds(tx.notes, tx.internalMeta);
      if (fromMeta.length > 0) {
        allInstallmentIds.push(...fromMeta);
      } else if (tx.notes) {
        // Try new format with pipe delimiter first
        const matchWithPipe = tx.notes.match(/installmentIds:([^|]+)/);
        if (matchWithPipe) {
          const ids = matchWithPipe[1].split(",").map((id: string) => id.trim()).filter(Boolean);
          allInstallmentIds.push(...ids);
        } else {
          // Fallback: old format (whitespace delimited)
          const matchOld = tx.notes.match(/installmentIds:\s*([^\s]+)/);
          if (matchOld) {
            const ids = matchOld[1].split(",").filter(Boolean);
            allInstallmentIds.push(...ids);
          }
        }
      }
    }

    // Deduplicate installment IDs (in case multiple transactions reference the same installment)
    allInstallmentIds = [...new Set(allInstallmentIds)];

    // Strategy B: Fallback — match by purchase names from notes (legacy format)
    if (allInstallmentIds.length === 0) {
      const purchaseNames: string[] = [];
      for (const tx of batchTransactions) {
        const meta = getPaymentMeta(tx.notes, tx.internalMeta);
        if (meta?.kind === "abono" && meta.names.length > 0) {
          purchaseNames.push(...meta.names);
        } else if (tx.notes) {
          const match = tx.notes.match(/Compras pagadas:\s*(.+?)(?:\s*\||$)/);
          if (match) {
            const names = match[1].split(",").map((n) => n.trim()).filter(Boolean);
            purchaseNames.push(...names);
          }
        }
      }

      if (purchaseNames.length > 0) {
        const paidInstallments = await db.installment.findMany({
          where: {
            debtId: debt.id,
            paidAmount: { gt: 0 },
            description: { in: purchaseNames },
          },
          orderBy: { updatedAt: "desc" },
        });

        allInstallmentIds = paidInstallments
          .slice(0, purchaseNames.length)
          .map((inst) => inst.id);
      }
    }

    // Strategy C: Last resort — find recently paid installments by total amount match
    if (allInstallmentIds.length === 0) {
      const paidInstallments = await db.installment.findMany({
        where: {
          debtId: debt.id,
          paidAmount: { gt: 0 },
        },
        orderBy: { updatedAt: "desc" },
      });

      let runningTotal = 0;
      const matched: string[] = [];
      for (const inst of paidInstallments) {
        if (runningTotal + toNumber(inst.installmentAmount) <= batchTotalAmount + 1) {
          matched.push(inst.id);
          runningTotal += toNumber(inst.installmentAmount);
        }
        if (Math.abs(runningTotal - batchTotalAmount) < 1) break;
      }

      if (matched.length > 0 && Math.abs(runningTotal - batchTotalAmount) < 1) {
        allInstallmentIds = matched;
      }
    }

    if (allInstallmentIds.length === 0) {
      return NextResponse.json(
        { error: "No se pudieron identificar las cuotas del último pago" },
        { status: 400 }
      );
    }

    const result = await db.$transaction(async (tx) => {
      const installments = await tx.installment.findMany({
        where: {
          id: { in: allInstallmentIds },
          debtId: debt.id,
        },
      });

      let totalReversed = 0;
      const categoryReversals: Record<string, number> = {};
      // Capital a devolver al saldo de la deuda, por cuota.
      let totalCapitalToRestore = 0;
      const reversedInstallments: Array<{ id: string; capitalPaid: number }> = [];

      for (const installment of installments) {
        const paidAmount = toNumber(installment.paidAmount || installment.installmentAmount);
        const interestPaid = toNumber(installment.interestAmount || 0);
        const otherPaid = toNumber(installment.otherChargesAmount || 0);
        const capitalPaid = Math.max(0, paidAmount - interestPaid - otherPaid);

        totalReversed += paidAmount;
        totalCapitalToRestore += capitalPaid;
        reversedInstallments.push({ id: installment.id, capitalPaid });

        const catKey = installment.category || "Deudas";
        const subCatKey = installment.subCategory || "";
        const budgetKey = subCatKey ? `${catKey}::${subCatKey}` : catKey;
        categoryReversals[budgetKey] = (categoryReversals[budgetKey] || 0) + paidAmount;

        // F-64 · Al reversar, la cuota debe recuperar el capital pendiente de
        // TODA la compra (esta cuota + las siguientes), no solo el de esta cuota.
        // Antes quedaba en `capitalPaid` y, al volver a pagar, `balanceAfter`
        // daba 0: no se creaba la siguiente cuota y el resto de la compra
        // desaparecía del resumen de cuotas a pagar.
        let restoredRemaining = capitalPaid;

        if (installment.currentInstallment < installment.totalInstallments) {
          const nextInstallment = await tx.installment.findFirst({
            where: {
              debtId: installment.debtId,
              description: installment.description,
              currentInstallment: installment.currentInstallment + 1,
              isPaid: false,
            },
          });
          if (nextInstallment) {
            restoredRemaining =
              capitalPaid + Math.max(0, toNumber(nextInstallment.remainingBalance ?? 0));

            await applyCreditInstallmentBudgetImpact({
              userId: session.user.id,
              debtType: debt.type,
              category: nextInstallment.category,
              subCategory: nextInstallment.subCategory,
              installmentAmount: Number(nextInstallment.installmentAmount),
              nextPaymentDate: nextInstallment.nextPaymentDate,
              direction: -1,
              client: tx,
            });

            await tx.installment.delete({ where: { id: nextInstallment.id } });
          } else {
            // La cuota siguiente ya no existe (dato heredado): se reconstruye
            // desde el plan de la compra.
            restoredRemaining = Math.max(
              capitalPaid,
              getPurchaseRemainingCapital({ ...installment, remainingBalance: 0 })
            );
          }
        }

        await tx.installment.update({
          where: { id: installment.id },
          data: {
            isPaid: false,
            paidAmount: 0,
            interestRate: null,
            interestAmount: null,
            otherChargesAmount: null,
            // FALTABA: el pago deja `remainingBalance` en 0, y el tablero mide
            // el pendiente con ese campo. Sin restaurarlo, la cuota volvía como
            // "pagada" (pendiente $0) y no se podía cobrar otra vez.
            remainingBalance: restoredRemaining,
          },
        });
      }

      if (totalCapitalToRestore > 0) {
        await tx.debt.update({
          where: { id: debt.id },
          data: { currentBalance: { increment: totalCapitalToRestore } },
        });
      }

      await syncDebtState(tx, debt.id);

      // En un préstamo el capital pendiente de la cuota es el saldo de la deuda:
      // así lo calcula también la pantalla de deudas.
      if (debt.type === "loan") {
        const restored = await tx.debt.findUnique({
          where: { id: debt.id },
          select: { currentBalance: true },
        });
        const balance = toNumber(restored?.currentBalance ?? 0);
        for (const entry of reversedInstallments) {
          await tx.installment.update({
            where: { id: entry.id },
            data: { remainingBalance: balance },
          });
        }
      }

      for (const transaction of batchTransactions) {
        await applyBalanceDelta(tx, {
          accountId: transaction.accountId,
          subAccountId: transaction.subAccountId,
          amount: toNumber(transaction.amount),
        });

        await tx.transaction.delete({ where: { id: transaction.id } });
      }

      if (debt.type === "loan") {
        for (const [budgetKey, amount] of Object.entries(categoryReversals)) {
          let categoryToMatch: string;
          let subCatToMatch: string | null = null;

          if (budgetKey.includes("::")) {
            const [cat, sub] = budgetKey.split("::");
            categoryToMatch = cat;
            subCatToMatch = sub;
          } else {
            categoryToMatch = budgetKey;
          }

          await adjustBudgetSpent({
            userId: session.user.id,
            category: categoryToMatch,
            subCategory: subCatToMatch,
            type: "expense",
            amount: -amount,
            client: tx,
          });
        }
      }

      return {
        totalReversed,
        reversedInstallments: installments.length,
      };
    });

    return NextResponse.json({
      success: true,
      ...result,
    });
  } catch (error) {
    console.error("Reverse debt payment error:", error);
    return NextResponse.json(
      { error: "Error al reversar el pago" },
      { status: 500 }
    );
  }
}
