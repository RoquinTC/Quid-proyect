import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { db } from "@/lib/db";
import { isInstallmentDebt } from "@/lib/debts/debt-types";
import { syncDebtState } from "@/lib/debts/sync-debt-state";
import { interestForPeriod } from "@/lib/debts/interest";
import { getColombiaNow, getColombiaTodayString, createColombiaDate } from "@/lib/api";
import { toNumber } from "@/lib/decimal-serializer";
import { validateBody, debtPaySchema } from "@/lib/validations";
import { adjustBudgetSpent, applyCreditInstallmentBudgetImpact } from "@/lib/budget-impact";
import { verifyEntityMutationAccess } from "@/lib/auth-guards";
import { applyBalanceDelta } from "@/lib/finance-ledger";
import { serializePaymentMeta } from "@/lib/finance/payment-metadata";
import {
  getEffectiveInstallmentCapital,
  getNextInstallmentCapital,
  getPurchaseRemainingCapital,
  getRemainingCapital,
} from "@/lib/installment-payment";

function normalizeOptionalId(value: string | null | undefined) {
  return value && value !== "none" && value !== "__none__" ? value : null;
}

/**
 * Determine which billing cycle an installment CURRENTLY belongs to,
 * based on its nextPaymentDate (not purchaseDate).
 *
 * For multi-installment purchases, after paying an installment the
 * nextPaymentDate advances to the next cycle, so the installment
 * correctly moves to the next billing cycle.
 *
 * Logic: work backwards from the payment date to find the cycle month.
 *   If paymentDay > cutoffDay → payment is SAME month as cycle
 *     e.g. cutoff=3, payment=23 → payment May 23 → cycle May
 *   If paymentDay <= cutoffDay → payment is NEXT month after cycle
 *     e.g. cutoff=20, payment=4  → payment May 4  → cycle April
 */
function getCycleFromPaymentDate(
  nextPaymentDate: Date,
  cutoffDay: number,
  paymentDay: number
): { year: number; month: number } {
  if (paymentDay > cutoffDay) {
    // Payment same month as cycle
    return { year: nextPaymentDate.getFullYear(), month: nextPaymentDate.getMonth() };
  } else {
    // Payment next month after cycle
    let month = nextPaymentDate.getMonth() - 1;
    let year = nextPaymentDate.getFullYear();
    if (month < 0) { month = 11; year -= 1; }
    return { year, month };
  }
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ error: "No autorizado" }, { status: 401 });
    }

    const { id } = await params;

    // ── Parse and validate request body ──
    let body;
    try {
      body = await validateBody(req, debtPaySchema);
    } catch (err) {
      if (err instanceof Response) return err;
      return NextResponse.json({ error: "Error interno" }, { status: 500 });
    }
    const interestRates = body.interestRates || {}; // { installmentId: ratePercent }
    const selectedInstallmentIds = body.selectedInstallmentIds; // If provided, only pay these
    const confirmedCapital = body.confirmedCapital || {};
    const confirmedInterest = body.confirmedInterest || {};
    const confirmedOtherCharges = body.confirmedOtherCharges || {};
    // F-60 · total real pagado por cuota (lo que salió de la cuenta).
    const confirmedTotals = (body.confirmedTotals || {}) as Record<string, number>;
    const payAccountId = normalizeOptionalId(body.payAccountId);
    const paySubAccountId = normalizeOptionalId(body.paySubAccountId);

    // ── Idempotency check: prevent double-pay if a payment was just made ──
    const recentPayment = await db.transaction.findFirst({
      where: {
        userId: session.user.id,
        sourceModule: "finance",
        sourceId: id,
        type: "expense",
        createdAt: { gte: new Date(Date.now() - 10000) }, // within last 10 seconds
      },
    });
    if (recentPayment) {
      return NextResponse.json({ error: "Pago reciente en proceso, espera un momento" }, { status: 429 });
    }

    const debt = await db.debt.findFirst({
      where: { id, userId: session.user.id },
      include: { installments: { where: { isPaid: false }, orderBy: { nextPaymentDate: "asc" } } },
    });

    if (!debt) {
      return NextResponse.json({ error: "Deuda no encontrada" }, { status: 404 });
    }

    const today = getColombiaNow();

    // ── Determine which installments are due for payment ──
    type InstallmentToPay = typeof debt.installments[number];
    const activeInstallments = debt.installments.filter(
      // F-64 · si una fila perdió su pendiente pero aún tiene cuotas por delante, sigue viva.
      (inst) => !inst.isPaid && getPurchaseRemainingCapital(inst) > 0
    );
    let dueInstallments: InstallmentToPay[];

    if (selectedInstallmentIds && selectedInstallmentIds.length > 0) {
      // User selected specific installments to pay (partial payment)
      dueInstallments = activeInstallments.filter(
        (inst) => selectedInstallmentIds.includes(inst.id)
      );
      if (dueInstallments.length === 0) {
        return NextResponse.json({ error: "Las cuotas seleccionadas no existen o ya están pagadas" }, { status: 400 });
      }
    } else if (debt.cutoffDate && debt.paymentDate) {
      // Credit card with billing cycle: only pay installments from the cycle
      // whose cutoff date has passed (the bank has already generated the statement)
      const cycleMap = new Map<string, { installments: typeof debt.installments; cutoffDate: Date; paymentDueDate: Date }>();

      for (const inst of activeInstallments) {
        const nextPayDate = new Date(inst.nextPaymentDate);
        const { year, month } = getCycleFromPaymentDate(nextPayDate, debt.cutoffDate!, debt.paymentDate!);
        const cycleKey = `${year}-${String(month + 1).padStart(2, "0")}`;

        if (!cycleMap.has(cycleKey)) {
          // Cutoff date of this cycle: cutoffDate day of the cycle month
          const cutoff = new Date(year, month, debt.cutoffDate, 23, 59, 59);

          // Calculate payment due date based on the relationship between paymentDate and cutoffDate
          // If paymentDate > cutoffDate → payment is in the SAME month as the cycle
          //   e.g. cutoff=3, payment=23 → cycle May, payment May 23
          // If paymentDate <= cutoffDate → payment is in the NEXT month after the cycle
          //   e.g. cutoff=20, payment=4 → cycle April, payment May 4
          let payMonth: number;
          let payYear: number;
          if (debt.paymentDate > debt.cutoffDate) {
            // Payment same month as cycle
            payMonth = month;
            payYear = year;
          } else {
            // Payment next month after cycle
            payMonth = month + 1;
            payYear = year;
            if (payMonth > 11) { payMonth = 0; payYear += 1; }
          }
          const maxDays = new Date(payYear, payMonth + 1, 0).getDate();
          const payDay = Math.min(debt.paymentDate, maxDays);
          const paymentDueDate = new Date(payYear, payMonth, payDay, 23, 59, 59);

          cycleMap.set(cycleKey, { installments: [], cutoffDate: cutoff, paymentDueDate });
        }
        cycleMap.get(cycleKey)!.installments.push(inst);
      }

      // Find cycles where the cutoff has passed (bank has generated the statement)
      // This allows paying as soon as the statement is available, not just on the payment deadline
      const dueCycles = Array.from(cycleMap.entries())
        .filter(([, cycle]) => cycle.cutoffDate <= today)
        .sort(([, a], [, b]) => a.cutoffDate.getTime() - b.cutoffDate.getTime());

      if (dueCycles.length === 0) {
        return NextResponse.json({ error: "No hay cuotas vencidas para pagar en el ciclo actual" }, { status: 400 });
      }

      // Pay only the oldest due cycle
      const [dueCycleKey, dueCycle] = dueCycles[0];
      dueInstallments = dueCycle.installments;
    } else {
      // Non-credit-card debt: pay installments with nextPaymentDate <= today
      dueInstallments = activeInstallments.filter(
        (inst) => new Date(inst.nextPaymentDate) <= today
      );

      // For loans: if no due installments, allow paying the next upcoming one
      // (user may want to pay early or the payment date just hasn't arrived yet)
      if (dueInstallments.length === 0 && debt.type === "loan") {
        const nextUnpaid = activeInstallments
          .sort((a, b) => new Date(a.nextPaymentDate).getTime() - new Date(b.nextPaymentDate).getTime());
        if (nextUnpaid.length > 0) {
          // If the user explicitly selected specific installments, respect that
          if (selectedInstallmentIds && selectedInstallmentIds.length > 0) {
            dueInstallments = nextUnpaid.filter(inst => selectedInstallmentIds.includes(inst.id));
          } else {
            dueInstallments = [nextUnpaid[0]];
          }
        }
      }
    }

    if (dueInstallments.length === 0) {
      return NextResponse.json({ error: "No hay cuotas vencidas para pagar" }, { status: 400 });
    }

    // Calculate total payment amount per category for budget updates
    const categoryPayments: Record<string, number> = {};
    let totalPayment = 0;

    // Track which installments were paid (so we can auto-create the next ones after)
    const paidInstallmentsForNext: Array<{ installment: InstallmentToPay; capital: number; balanceAfterPayment: number }> = [];
    const paymentResults = new Map<string, { capital: number; interest: number; other: number; total: number; balanceBeforePayment: number }>();

    // Determine if this is a loan with fixed cuota
    const isLoan = isInstallmentDebt(debt.type);
    const isLoanFixed = isLoan && debt.paymentType === "fixed";
    const getLoanPaymentSource = (inst: InstallmentToPay) => ({
      accountId: payAccountId || inst.accountId || debt.accountId || null,
      subAccountId: paySubAccountId || inst.subAccountId || debt.subAccountId || null,
    });

    if (isLoan) {
      const missingSource = dueInstallments.find((inst) => !getLoanPaymentSource(inst).accountId);
      if (missingSource) {
        return NextResponse.json(
          { error: "Selecciona la cuenta desde donde se pagará el préstamo" },
          { status: 400 }
        );
      }

      const entities = new Map<string, { type: "account" | "subAccount"; id: string }>();
      for (const inst of dueInstallments) {
        const source = getLoanPaymentSource(inst);
        if (source.accountId) entities.set(`account:${source.accountId}`, { type: "account", id: source.accountId });
        if (source.subAccountId) entities.set(`subAccount:${source.subAccountId}`, { type: "subAccount", id: source.subAccountId });
      }
      const accessError = await verifyEntityMutationAccess(session.user.id, [...entities.values()]);
      if (accessError) return accessError;

      const subAccountIds = [...new Set(dueInstallments.map((inst) => getLoanPaymentSource(inst).subAccountId).filter(Boolean))] as string[];
      if (subAccountIds.length > 0) {
        const subAccounts = await db.subAccount.findMany({
          where: { id: { in: subAccountIds } },
          select: { id: true, accountId: true },
        });
        const accountBySub = new Map(subAccounts.map((sub) => [sub.id, sub.accountId]));
        for (const inst of dueInstallments) {
          const source = getLoanPaymentSource(inst);
          if (source.subAccountId && accountBySub.get(source.subAccountId) !== source.accountId) {
            return NextResponse.json(
              { error: "La subcuenta seleccionada no pertenece a la cuenta de pago" },
              { status: 400 }
            );
          }
        }
      }
    }

    await db.$transaction(async (tx) => {
    // Update each installment — mark as paid
    for (const installment of dueInstallments) {
      let capital: number;
      let interestAmount: number;
      let interestRate: number;
      let otherChargesAmount: number;

      // F-64 · pendiente real de la compra (se reconstruye desde el plan si la fila lo perdió).
      const balanceBeforePayment = getPurchaseRemainingCapital(installment);

      if (isLoanFixed) {
        // ── Préstamo con cuota fija: usar valores confirmados por el usuario ──
        // Capital = lo que va a saldo (confirmado por el usuario vs el extracto del banco)
        const storedInterest = toNumber(installment.interestAmount ?? 0);
        const storedOther = toNumber(installment.otherChargesAmount ?? 0);

        capital = confirmedCapital[installment.id] ?? 0;
        // F-60 · Si el usuario no escribió el interés, se usa el que ya tenía la
        // cuota (o el de la deuda). Antes se tomaba 0 y el movimiento quedaba
        // solo con el capital: registraba $210.000 cuando se pagaron $286.166.
        interestAmount = confirmedInterest[installment.id] ?? storedInterest;
        interestRate = interestRates[installment.id] ?? (debt.interestRate ?? 0);
        otherChargesAmount =
          confirmedOtherCharges[installment.id] ?? storedOther ?? (debt.otherCharges ?? 0);

        if (capital === 0 && interestAmount === 0) {
          // Fallback: calcular automáticamente si el usuario no confirmó
          // interestRate for loans is NMV (annual nominal), monthly rate = NMV / 12
          const balance = balanceBeforePayment || toNumber(debt.currentBalance);
          const annualRate = toNumber(debt.interestRate ?? 0);
          const monthlyRate = annualRate > 0 ? annualRate / 12 : 0;
          interestRate = monthlyRate;
          interestAmount = balance * (monthlyRate / 100);
          const fixedCuota = toNumber(debt.monthlyPayment ?? 0);
          capital = Math.max(fixedCuota - interestAmount - otherChargesAmount, 0);
        }

        // F-60 · Si llega el total real pagado, manda: el capital se ajusta y la
        // diferencia queda en otros cargos, para que el gasto registrado sea
        // exactamente lo que salió de la cuenta.
        const confirmedTotal = confirmedTotals[installment.id];
        if (confirmedTotal !== undefined && confirmedTotal > 0) {
          const safeCapital = Math.min(capital, confirmedTotal);
          const rest = Math.max(confirmedTotal - safeCapital - interestAmount, 0);
          capital = safeCapital;
          otherChargesAmount = rest;
        }
      } else {
        // ── Tarjeta de crédito o cuota variable: lógica original ──
        // Capital is limited by the actual remaining balance (which may have been reduced by abonos)
        const effectiveBalance = balanceBeforePayment;
        capital = getEffectiveInstallmentCapital(installment);

        // Calculate interest for multi-installment purchases
        interestAmount = toNumber(installment.interestAmount ?? 0);
        interestRate = 0;
        otherChargesAmount = toNumber(installment.otherChargesAmount ?? 0);

        if (installment.totalInstallments > 1 && interestRates[installment.id] !== undefined) {
          // Interest = remainingBalance × (rate / 100)
          interestRate = interestRates[installment.id];
          // La tasa viene como efectiva anual: se convierte al período antes de
          // multiplicar. Antes se usaba 17,98 como 17,98% del mes.
          interestAmount = interestForPeriod(effectiveBalance, interestRate);
        }

        // F-60 · En un préstamo de cuota variable el usuario también escribe los
        // valores del extracto (capital, interés, otros). Antes se descartaban y el
        // gasto quedaba solo con el capital.
        if (isLoan) {
          capital = confirmedCapital[installment.id] ?? capital;
          interestAmount = confirmedInterest[installment.id] ?? interestAmount;
          otherChargesAmount = confirmedOtherCharges[installment.id] ?? otherChargesAmount;
        }

        const confirmedTotal = confirmedTotals[installment.id];
        if (confirmedTotal !== undefined && confirmedTotal > 0) {
          const safeCapital = Math.min(capital, confirmedTotal);
          capital = safeCapital;
          interestAmount = Math.min(interestAmount, Math.max(confirmedTotal - safeCapital, 0));
          otherChargesAmount = Math.max(confirmedTotal - safeCapital - interestAmount, 0);
        }
      }

      // A payment can never reduce capital below zero, including fixed-rate loans
      // whose quoted monthly capital is greater than the balance left after abonos.
      capital = Math.min(capital, balanceBeforePayment);

      const totalPaymentForThis = capital + interestAmount + otherChargesAmount;
      const balanceAfterPayment = Math.max(balanceBeforePayment - capital, 0);
      totalPayment += totalPaymentForThis;
      paymentResults.set(installment.id, {
        capital,
        interest: interestAmount,
        other: otherChargesAmount,
        total: totalPaymentForThis,
        balanceBeforePayment,
      });

      // Track category spending for budget updates
      const catKey = installment.category || debt.category || "Deudas";
      const subCatKey = installment.subCategory || debt.subCategory || "";
      const budgetKey = subCatKey ? `${catKey}::${subCatKey}` : catKey;
      categoryPayments[budgetKey] = (categoryPayments[budgetKey] || 0) + totalPaymentForThis;

      // Mark this installment as paid
      await tx.installment.update({
        where: { id: installment.id },
        data: {
          isPaid: true,
          paidAmount: toNumber(installment.paidAmount ?? 0) + totalPaymentForThis,
          interestRate: interestRate || null,
          interestAmount: interestAmount || null,
          otherChargesAmount: otherChargesAmount || null,
          remainingBalance: 0,
        },
      });

      // If NOT the last installment, we'll auto-create the next one below
      // but only if there is still remaining balance to pay
      if (installment.currentInstallment < installment.totalInstallments) {
        if (balanceAfterPayment > 0) {
          paidInstallmentsForNext.push({ installment, capital, balanceAfterPayment });
        }
      }
    }

    // Auto-create the next installment for each multi-installment purchase that was just paid
    // (similar to how recurring payments work: confirm one → create the next)
    for (const { installment: paidInst, capital: capitalUsed, balanceAfterPayment: newRemainingBalance } of paidInstallmentsForNext) {

      // Calculate next payment date: one month after the paid installment's nextPaymentDate
      const nextDate = new Date(paidInst.nextPaymentDate.getTime());
      nextDate.setUTCMonth(nextDate.getUTCMonth() + 1);

      const nextInstallmentAmount = isLoanFixed
        ? Math.min(capitalUsed, newRemainingBalance)
        : getNextInstallmentCapital(paidInst, newRemainingBalance);

      const nextInstallment = await tx.installment.create({
        data: {
          debtId: paidInst.debtId,
          description: paidInst.description,
          totalAmount: toNumber(paidInst.totalAmount),
          totalInstallments: paidInst.totalInstallments,
          currentInstallment: paidInst.currentInstallment + 1,
          installmentAmount: nextInstallmentAmount,
          paidAmount: 0,
          remainingBalance: newRemainingBalance,
          purchaseDate: paidInst.purchaseDate,
          nextPaymentDate: nextDate,
          isPaid: false,
          accountId: paidInst.accountId,
          subAccountId: paidInst.subAccountId,
          category: paidInst.category,
          subCategory: paidInst.subCategory,
          recurringPaymentId: paidInst.recurringPaymentId,
          sourceModule: paidInst.sourceModule,
          sourceId: paidInst.sourceId,
        },
      });

      await applyCreditInstallmentBudgetImpact({
        userId: session.user.id,
        debtType: debt.type,
        category: nextInstallment.category,
        subCategory: nextInstallment.subCategory,
        installmentAmount: Number(nextInstallment.installmentAmount),
        nextPaymentDate: nextInstallment.nextPaymentDate,
        client: tx,
      });
    }

    // Update debt balance — only capital reduces the balance, not interest or other charges
    const totalCapital = dueInstallments.reduce(
      (sum, installment) => sum + (paymentResults.get(installment.id)?.capital ?? getEffectiveInstallmentCapital(installment)),
      0
    );
    await tx.debt.update({
      where: { id },
      data: { currentBalance: { increment: -totalCapital } },
    });

    // La tarjeta de deuda lee estos contadores: se recalculan desde las cuotas.
    await syncDebtState(tx, id);

    // ── Create transactions and handle budget updates ──
    // For CREDIT CARDS: create ONE "transfer" transaction per account group
    //   (this is just a payment/transfer, not a new expense — budget was already
    //   updated at purchase time). Include installment details in notes for expandable UI.
    // For LOANS: create individual transactions per installment with correct category
    //   and update budget (loan payment IS the expense itself).

    const accountBalanceDeductions: Record<string, { accountId: string | null; subAccountId: string | null; amount: number }> = {};

    if (!isLoan) {
      // ── CREDIT CARD: one grouped "transfer" per account ──
      // Group installments by account
      const accountGroups: Record<string, {
        accountId: string | null;
        subAccountId: string | null;
        amount: number;
        installmentIds: string[];
        details: { installmentId: string; description: string; amount: number; category: string | null; subCategory: string | null; currentInstallment: number; totalInstallments: number }[];
      }> = {};

      for (const inst of dueInstallments) {
        const result = paymentResults.get(inst.id);
        const instTotal = result?.total ?? getEffectiveInstallmentCapital(inst);

        const effectiveAccountId = inst.accountId;
        const effectiveSubAccountId = inst.subAccountId;
        const groupKey = `${effectiveAccountId || "none"}-${effectiveSubAccountId || "none"}`;

        if (!accountGroups[groupKey]) {
          accountGroups[groupKey] = {
            accountId: effectiveAccountId,
            subAccountId: effectiveSubAccountId,
            amount: 0,
            installmentIds: [],
            details: [],
          };
        }
        accountGroups[groupKey].amount += instTotal;
        accountGroups[groupKey].installmentIds.push(inst.id);
        accountGroups[groupKey].details.push({
          installmentId: inst.id,
          description: inst.description,
          amount: instTotal,
          category: inst.category,
          subCategory: inst.subCategory,
          currentInstallment: inst.currentInstallment,
          totalInstallments: inst.totalInstallments,
        });
      }

      // Create one "transfer" transaction per account group
      for (const group of Object.values(accountGroups)) {
        if (!group.accountId) continue;

        // F-70b · El desglose de cuotas pagadas va en `internalMeta` (columna
        // aparte) y no en `notes`; así no aparece ni se edita en Notas.
        const internalMeta = serializePaymentMeta({
          kind: "installment_payment",
          installmentIds: group.installmentIds,
          details: group.details,
        });

        await tx.transaction.create({
          data: {
            userId: session.user.id,
            accountId: group.accountId,
            subAccountId: group.subAccountId || undefined,
            type: "transfer", // Payment to TC is a transfer, not a new expense
            amount: group.amount,
            description: `Pago tarjeta de crédito ${debt.name}`,
            category: "Pago Tarjeta de Crédito",
            subCategory: null,
            date: createColombiaDate(getColombiaTodayString()),
            sourceModule: "finance",
            sourceId: debt.id,
            notes: null,
            internalMeta,
          },
        });

        const balanceKey = `${group.accountId || "none"}-${group.subAccountId || "none"}`;
        accountBalanceDeductions[balanceKey] = {
          accountId: group.accountId,
          subAccountId: group.subAccountId,
          amount: group.amount,
        };
      }

      // NO budget update for CC payment — budget was already updated when the purchase was made
    } else {
      // ── LOAN: individual transactions per installment with correct category ──
      for (const inst of dueInstallments) {
        const result = paymentResults.get(inst.id);
        const instTotal = result?.total ?? 0;

        const txCategory = inst.category || debt.category || "Deudas";
        const txSubCategory = inst.subCategory || debt.subCategory || null;

        const { accountId: effectiveAccountId, subAccountId: effectiveSubAccountId } = getLoanPaymentSource(inst);

        if (effectiveAccountId) {
          await tx.transaction.create({
            data: {
              userId: session.user.id,
              accountId: effectiveAccountId,
              subAccountId: effectiveSubAccountId || undefined,
              type: "expense",
              amount: instTotal,
              description: `Pago préstamo ${debt.name} — cuota ${inst.currentInstallment}/${inst.totalInstallments}`,
              category: txCategory,
              subCategory: txSubCategory,
              date: createColombiaDate(getColombiaTodayString()),
              sourceModule: "finance",
              sourceId: debt.id,
              notes: null,
              internalMeta: serializePaymentMeta({
                kind: "installment_payment",
                installmentIds: [inst.id],
                details: [
                  {
                    installmentId: inst.id,
                    description: inst.description,
                    amount: instTotal,
                    category: txCategory,
                    subCategory: txSubCategory,
                    currentInstallment: inst.currentInstallment,
                    totalInstallments: inst.totalInstallments,
                  },
                ],
              }),
            },
          });

          const balanceKey = `${effectiveAccountId || "none"}-${effectiveSubAccountId || "none"}`;
          if (!accountBalanceDeductions[balanceKey]) {
            accountBalanceDeductions[balanceKey] = {
              accountId: effectiveAccountId,
              subAccountId: effectiveSubAccountId,
              amount: 0,
            };
          }
          accountBalanceDeductions[balanceKey].amount += instTotal;
        }
      }

      // Update budget for each category from installments (LOAN only)
      for (const [budgetKey, amount] of Object.entries(categoryPayments)) {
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
          amount,
          client: tx,
        });
      }
    }

    // Debit from accounts/subaccounts
    for (const deduction of Object.values(accountBalanceDeductions)) {
      await applyBalanceDelta(tx, {
        accountId: deduction.accountId,
        subAccountId: deduction.subAccountId,
        amount: -deduction.amount,
      });
    }
    });

    return NextResponse.json({
      success: true,
      totalPayment,
      paidInstallments: dueInstallments.length,
      details: dueInstallments.map(inst => {
        const result = paymentResults.get(inst.id);
        if (isLoan) {
          const capital = result?.capital ?? 0;
          const interest = result?.interest ?? 0;
          const other = result?.other ?? 0;
          const source = getLoanPaymentSource(inst);
          return {
            id: inst.id,
            description: inst.description,
            capital,
            interestRate: debt.interestRate ?? null,
            interestAmount: isLoanFixed ? (interest || null) : null,
            otherChargesAmount: isLoanFixed ? (other || null) : null,
            totalAmount: result?.total ?? capital + interest + other,
            currentInstallment: inst.currentInstallment,
            totalInstallments: inst.totalInstallments,
            remainingBalance: inst.remainingBalance ?? inst.totalAmount,
            accountId: source.accountId,
            subAccountId: source.subAccountId,
          };
        } else {
          const rate = interestRates[inst.id] ?? 0;
          const balance = result?.balanceBeforePayment ?? getRemainingCapital(inst);
          const interest = (inst.totalInstallments > 1 && rate) ? balance * (rate / 100) : 0;
          const capital = result?.capital ?? getEffectiveInstallmentCapital(inst);
          return {
            id: inst.id,
            description: inst.description,
            capital,
            interestRate: rate || null,
            interestAmount: interest || null,
            otherChargesAmount: null,
            totalAmount: result?.total ?? capital + interest,
            currentInstallment: inst.currentInstallment,
            totalInstallments: inst.totalInstallments,
            remainingBalance: inst.remainingBalance ?? inst.totalAmount,
            accountId: inst.accountId,
            subAccountId: inst.subAccountId,
          };
        }
      }),
    });
  } catch (error) {
    if (error instanceof Response) return error;
    console.error("Pay debt error:", error);
    return NextResponse.json({ error: "Error al procesar el pago" }, { status: 500 });
  }
}
