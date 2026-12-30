/**
 * Flujos reales del período (ingresos y gastos).
 *
 * Inicio, Cuentas, Planear y la cascada de Análisis deben contar lo mismo.
 * Antes Inicio/Cuentas sumaban `budget.spent` y Análisis mezclaba ingresos
 * reales con `budget.spent`; "Ahorros" guardaba ahí el saldo completo de cada
 * meta, así que el gasto y el resultado quedaban inflados.
 *
 * La fuente es el desglose real del período que ya arma
 * `/api/budgets/spending-income` (transacciones del período + compras de
 * tarjeta). Este módulo solo clasifica esos gastos para la cascada.
 */

export type PeriodCategoryRow = {
  category: string | null;
  amount: number;
  type: string;
};

export interface PeriodFlowSummary {
  income: number;
  expenses: number;
  /** Ingresos menos gastos del período. */
  balance: number;
  fixedExpenses: number;
  variableExpenses: number;
  debtPayments: number;
}

/** Categorías fijas de la cascada; el resto (incluido Ahorros) es variable. */
export const FIXED_EXPENSE_CATEGORIES = new Set([
  "Vivienda",
  "Servicios",
  "Suscripciones",
]);

function amountOf(value: unknown): number {
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  if (typeof value === "string") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  if (value && typeof (value as { toString(): string }).toString === "function") {
    const parsed = Number((value as { toString(): string }).toString());
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

const round2 = (value: number) => Math.round(value * 100) / 100;

/**
 * Resume el desglose real del período.
 *
 * - Ingresos: filas `income`.
 * - Gastos: filas `expense`; "Deudas" va a pagos de deuda, las categorías
 *   fijas a gastos fijos y todo lo demás a variables.
 * - `balance` es exactamente ingresos − gastos (lo que muestra Planear).
 */
export function summarizePeriodFlows(rows: PeriodCategoryRow[]): PeriodFlowSummary {
  let income = 0;
  let expenses = 0;
  let fixedExpenses = 0;
  let variableExpenses = 0;
  let debtPayments = 0;

  for (const row of rows) {
    const amount = amountOf(row.amount);
    if (row.type === "income") {
      income += amount;
      continue;
    }
    if (row.type !== "expense") continue;

    expenses += amount;
    const category = row.category || "Sin categoría";
    if (category === "Deudas") {
      debtPayments += amount;
    } else if (FIXED_EXPENSE_CATEGORIES.has(category)) {
      fixedExpenses += amount;
    } else {
      variableExpenses += amount;
    }
  }

  income = round2(income);
  expenses = round2(expenses);

  return {
    income,
    expenses,
    balance: round2(income - expenses),
    fixedExpenses: round2(fixedExpenses),
    variableExpenses: round2(variableExpenses),
    debtPayments: round2(debtPayments),
  };
}

/**
 * Saldo inicial implícito del período: el saldo actual de las cuentas menos
 * lo que entró y salió en el período. Así el saldo final de la cascada es el
 * saldo real de hoy, no una suma corrida de meses anteriores.
 */
export function periodInitialBalance(currentTotal: number, periodResult: number): number {
  return round2(amountOf(currentTotal) - amountOf(periodResult));
}

/**
 * ¿La fecha seleccionada corresponde al mes calendario en curso?
 * El resumen de Planear siempre es el período actual; solo en ese caso se
 * puede usar el mismo dato para la vista de Análisis.
 */
export function isCurrentCalendarMonth(
  selected: { year: number; month: number },
  now: { getFullYear(): number; getMonth(): number }
): boolean {
  return (
    selected.year === now.getFullYear() &&
    selected.month === now.getMonth() + 1
  );
}
