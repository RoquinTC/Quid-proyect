import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { db } from "@/lib/db";
import { getColombiaNow } from "@/lib/api";
import { getBudgetPeriod } from "@/lib/holidays";
import { toNumber } from "@/lib/decimal-serializer";
import { isSavingsFlowContribution } from "@/lib/finance/savings-budget";

/**
 * GET /api/budgets/spending-income
 *
 * Returns daily spending vs income data for the current budget period,
 * based on the user's configured cutoff day.
 *
 * Query params:
 *   - periodOffset: number (0 = current period, -1 = previous, 1 = next)
 *
 * Response:
 *   {
 *     periodStart: string,
 *     periodEnd: string,
 *     totalIncome: number,
 *     totalExpense: number,
 *     dailyData: { date: string, income: number, expense: number }[],
 *     categoryBreakdown: { category: string, subCategory: string|null, amount: number, type: string }[]
 *   }
 */
export async function GET(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ error: "No autorizado" }, { status: 401 });
    }

    const userId = session.user.id;
    const { searchParams } = new URL(req.url);
    const periodOffset = parseInt(searchParams.get("periodOffset") || "0", 10);

    // Get user's budget cutoff day setting
    const settings = await db.userSettings.findUnique({
      where: { userId },
    });
    const cutoffDay = settings?.budgetCutoffDay || 1;
    const respectHolidays = settings?.respectHolidays ?? true;

    // Calculate the budget period
    const referenceDate = getColombiaNow();
    // Apply offset by shifting the reference date
    if (periodOffset !== 0) {
      referenceDate.setMonth(referenceDate.getMonth() + periodOffset);
    }

    const { start: periodStart, end: periodEnd } = getBudgetPeriod(settings, referenceDate);

    // ── Source 1: Transactions ──
    // Get all non-transfer transactions within the period
    const transactions = await db.transaction.findMany({
      where: {
        userId,
        date: { gte: periodStart, lt: new Date(periodEnd.getTime() + 24 * 60 * 60 * 1000) },
        type: { in: ["income", "expense"] },
        relatedTransactionId: null, // Exclude transfer counterpart incomes (not real income)
      },
      select: {
        date: true,
        type: true,
        amount: true,
        category: true,
        subCategory: true,
        sourceModule: true,
      },
    });

    // ── Source 2: Cuotas de tarjeta con vencimiento en el período ──
    // F-70b · Mismo criterio que Presupuestos (`recalculate`, `unbudgeted` y
    // `movements`): la cuota cuenta en el período en que vence
    // (`nextPaymentDate`), no en el mes de la compra. Antes Inicio usaba
    // `purchaseDate` y Presupuestos `nextPaymentDate`: dos vistas del mismo
    // período daban totales distintos. Además, con `purchaseDate` la fila
    // pagada y la siguiente de una misma compra podían caer en el período y
    // sumarse dos veces.
    const ccInstallments = await db.installment.findMany({
      where: {
        nextPaymentDate: { gte: periodStart, lt: new Date(periodEnd.getTime() + 24 * 60 * 60 * 1000) },
        debt: { userId, type: { not: "loan" } }, // Only CC installments for this user
      },
      select: {
        nextPaymentDate: true,
        installmentAmount: true,
        category: true,
        subCategory: true,
        isPaid: true,
      },
    });

    // ── Source 3: Aportes a metas sin cuenta de origen ──
    // Un aporte hecho desde una cuenta ya crea una transacción de gasto
    // (categoría Ahorros) y se cuenta en Source 1. Los aportes sin cuenta no
    // dejan transacción; sin leerlos acá, el gráfico y el presupuesto de
    // Ahorros no coincidirían. Las fotos por vincular cuentas y los traslados
    // de CDT se excluyen porque no son aportes del período.
    const savingsContributions = await db.savingsContribution.findMany({
      where: {
        goal: { userId },
        date: { gte: periodStart, lt: new Date(periodEnd.getTime() + 24 * 60 * 60 * 1000) },
        accountId: null,
      },
      select: {
        amount: true,
        date: true,
        description: true,
        goal: { select: { name: true } },
      },
    });
    const periodContributions = savingsContributions.filter(
      (row) =>
        isSavingsFlowContribution(row.description) && toNumber(row.amount) > 0
    );

    // ── Build daily data ──
    // Group by date string (YYYY-MM-DD)
    const dailyMap = new Map<string, { income: number; expense: number }>();

    // Initialize all dates in the period
    const current = new Date(periodStart);
    while (current <= periodEnd) {
      const dateStr = current.toISOString().split("T")[0];
      dailyMap.set(dateStr, { income: 0, expense: 0 });
      current.setDate(current.getDate() + 1);
    }

    // Aggregate transactions
    let totalIncome = 0;
    let totalExpense = 0;

    for (const tx of transactions) {
      // Skip CC payment transfer transactions (they're not new expenses)
      // Note: relatedTransactionId filter at query level already excludes transfer counterparts
      if (tx.sourceModule === "finance_transfer") continue;

      const dateStr = new Date(tx.date).toISOString().split("T")[0];
      const existing = dailyMap.get(dateStr);
      if (!existing) continue;

      if (tx.type === "income") {
        existing.income += toNumber(tx.amount);
        totalIncome += toNumber(tx.amount);
      } else if (tx.type === "expense") {
        existing.expense += toNumber(tx.amount);
        totalExpense += toNumber(tx.amount);
      }
    }

    // Aggregate CC installments (these are expenses at purchase time)
    for (const inst of ccInstallments) {
      const dateStr = new Date(inst.nextPaymentDate).toISOString().split("T")[0];
      const existing = dailyMap.get(dateStr);
      if (!existing) continue;

      existing.expense += toNumber(inst.installmentAmount);
      totalExpense += toNumber(inst.installmentAmount);
    }

    // Aportes a metas sin cuenta de origen: gasto del período en Ahorros.
    for (const contribution of periodContributions) {
      const dateStr = new Date(contribution.date).toISOString().split("T")[0];
      const existingDay = dailyMap.get(dateStr);
      if (!existingDay) continue;
      const amount = toNumber(contribution.amount);
      existingDay.expense += amount;
      totalExpense += amount;
    }

    // Convert to array sorted by date
    const dailyData = Array.from(dailyMap.entries())
      .map(([date, data]) => ({ date, ...data }))
      .sort((a, b) => a.date.localeCompare(b.date));

    // ── Build category breakdown ──
    const categoryMap = new Map<string, { category: string; subCategory: string | null; amount: number; type: string }>();

    for (const tx of transactions) {
      // Skip CC payment transfer transactions (they're not new expenses)
      // Note: relatedTransactionId filter at query level already excludes transfer counterparts
      if (tx.sourceModule === "finance_transfer") continue;

      const cat = tx.category || "Sin categoría";
      const sub = tx.subCategory || null;
      const key = `${tx.type}::${cat}::${sub || ""}`;

      if (!categoryMap.has(key)) {
        categoryMap.set(key, { category: cat, subCategory: sub, amount: 0, type: tx.type });
      }
      categoryMap.get(key)!.amount += toNumber(tx.amount);
    }

    // Add CC installments to category breakdown
    for (const inst of ccInstallments) {
      const cat = inst.category || "Sin categoría";
      const sub = inst.subCategory || null;
      const key = `expense::${cat}::${sub || ""}`;

      if (!categoryMap.has(key)) {
        categoryMap.set(key, { category: cat, subCategory: sub, amount: 0, type: "expense" });
      }
      categoryMap.get(key)!.amount += toNumber(inst.installmentAmount);
    }

    for (const contribution of periodContributions) {
      const sub = contribution.goal.name || null;
      const key = `expense::Ahorros::${sub || ""}`;
      if (!categoryMap.has(key)) {
        categoryMap.set(key, {
          category: "Ahorros",
          subCategory: sub,
          amount: 0,
          type: "expense",
        });
      }
      categoryMap.get(key)!.amount += toNumber(contribution.amount);
    }

    const categoryBreakdown = Array.from(categoryMap.values())
      .sort((a, b) => {
        if (a.type !== b.type) return a.type === "income" ? -1 : 1;
        return b.amount - a.amount;
      });

    return NextResponse.json({
      periodStart: periodStart.toISOString(),
      periodEnd: periodEnd.toISOString(),
      totalIncome,
      totalExpense,
      dailyData,
      categoryBreakdown,
    });
  } catch (error) {
    console.error("Spending vs income error:", error);
    return NextResponse.json({ error: "Error al obtener datos de gastos e ingresos" }, { status: 500 });
  }
}
