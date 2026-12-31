import { db } from "@/lib/db";
import { getColombiaNow } from "@/lib/api";
import { getBudgetPeriod } from "@/lib/holidays";
import { syncSavingsBudget } from "@/lib/savings-budget-sync";
import { toNumber } from "@/lib/decimal-serializer";

/**
 * F-70b · Los presupuestos guardan `spent` de forma incremental, pero el
 * período presupuestal (día de corte, modo quincenal, festivos) cambia con el
 * calendario. Antes `spent` se quedaba con lo gastado en el período anterior
 * hasta que alguien pulsaba "Recalcular" a mano: Inicio mostraba $0 para el
 * período nuevo y Presupuestos seguía contando movimientos viejos.
 *
 * `recalculateBudgetsForUser` recalcula el gasto del período vigente desde las
 * fuentes reales (mismas que usaba el botón Recalcular) y marca
 * `lastResetDate`. `syncBudgetsForCurrentPeriod` lo ejecuta automáticamente
 * cuando el período cambió, para que todas las vistas usen el mismo rango.
 */
export async function recalculateBudgetsForUser(userId: string) {
  const settings = await db.userSettings.findUnique({
    where: { userId },
  });
  const { start: periodStart, end: periodEnd } = getBudgetPeriod(
    settings,
    getColombiaNow()
  );
  const periodEndPlus = new Date(periodEnd.getTime() + 24 * 60 * 60 * 1000);

  const budgets = await db.budget.findMany({
    where: { userId },
  });
  const regularBudgets = budgets.filter((b) => b.category !== "Ahorros");

  // Ahorros depende de los aportes del período y de los saldos vinculados.
  await syncSavingsBudget(userId);

  for (const budget of regularBudgets) {
    let totalSpent = 0;

    const txWhereClause: Record<string, unknown> = {
      userId,
      date: { gte: periodStart, lt: periodEndPlus },
      type: budget.type,
      relatedTransactionId: null,
      AND: [
        {
          OR: [{ sourceModule: null }, { sourceModule: { not: "finance_transfer" } }],
        },
        {
          OR: [
            { excludeFromBudget: false },
            { excludeFromBudget: { equals: null } },
          ],
        },
      ],
    };

    if (budget.subCategory) {
      (txWhereClause.AND as unknown[]).push({
        OR: [
          { category: budget.category, subCategory: budget.subCategory },
          { category: budget.category, subCategory: null },
        ],
      });
    } else {
      txWhereClause.category = budget.category;
    }

    const transactions = await db.transaction.findMany({
      where: txWhereClause,
      select: { amount: true, type: true },
    });
    for (const tx of transactions) {
      if (tx.type !== "transfer") totalSpent += toNumber(tx.amount);
    }

    // Compras de tarjeta del período: las cuotas con vencimiento en el período
    // (tarjeta no es préstamo; los préstamos ya dejan transacción de gasto).
    if (budget.type === "expense") {
      const installmentWhereClause: Record<string, unknown> = {
        nextPaymentDate: { gte: periodStart, lt: periodEndPlus },
        debt: { type: { not: "loan" }, userId },
      };
      if (budget.subCategory) {
        installmentWhereClause.OR = [
          { category: budget.category, subCategory: budget.subCategory },
          { category: budget.category, subCategory: null },
        ];
      } else {
        installmentWhereClause.OR = [
          { category: budget.category },
          { category: budget.category, subCategory: null },
        ];
      }

      const installments = await db.installment.findMany({
        where: installmentWhereClause,
        select: { installmentAmount: true },
      });
      for (const inst of installments) {
        totalSpent += toNumber(inst.installmentAmount);
      }
    }

    await db.budget.update({
      where: { id: budget.id },
      data: { spent: totalSpent },
    });
  }

  // Marcar todos los presupuestos (incluido Ahorros) como sincronizados con el
  // período vigente para no recalcular en cada carga.
  await db.budget.updateMany({
    where: { userId },
    data: { lastResetDate: new Date() },
  });

  return db.budget.findMany({
    where: { userId },
    orderBy: [{ type: "asc" }, { category: "asc" }],
  });
}

/**
 * Si el período cambió desde el último corte, recalcula los presupuestos.
 * Si no cambió, solo refresca el presupuesto de Ahorros (depende del saldo
 * vivo de cuentas/CDTs) como se hacía antes en GET /api/budgets.
 */
export async function syncBudgetsForCurrentPeriod(userId: string) {
  const settings = await db.userSettings.findUnique({
    where: { userId },
    select: {
      budgetCutoffDay: true,
      budgetCutoffDay2: true,
      budgetCycleMode: true,
      respectHolidays: true,
    },
  });
  const { start: periodStart } = getBudgetPeriod(settings, getColombiaNow());

  const budgets = await db.budget.findMany({
    where: { userId },
    select: { lastResetDate: true },
  });
  const needsReset = budgets.some(
    (b) => !b.lastResetDate || b.lastResetDate.getTime() < periodStart.getTime()
  );

  if (needsReset) {
    await recalculateBudgetsForUser(userId);
  } else {
    await syncSavingsBudget(userId);
  }
}
