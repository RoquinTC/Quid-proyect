import { describe, expect, it } from "vitest";
import {
  isCurrentCalendarMonth,
  periodInitialBalance,
  summarizePeriodFlows,
  type PeriodCategoryRow,
} from "@/lib/finance/period-actuals";

describe("flujos reales del período (Inicio, Cuentas, Planear y Análisis)", () => {
  it("cuenta ingresos manuales aunque no exista presupuesto de ingreso", () => {
    const rows: PeriodCategoryRow[] = [
      { category: "Salario", amount: 1_500_000, type: "income" },
      { category: "Alimentación", amount: 200_000, type: "expense" },
    ];
    const summary = summarizePeriodFlows(rows);
    expect(summary.income).toBe(1_500_000);
    expect(summary.expenses).toBe(200_000);
    expect(summary.balance).toBe(1_300_000);
  });

  it("Ahorros cuenta como gasto variable, nunca como categoría fija", () => {
    const summary = summarizePeriodFlows([
      { category: "Salario", amount: 1_500_000, type: "income" },
      { category: "Alimentación", amount: 200_000, type: "expense" },
      { category: "Ahorros", amount: 100_000, type: "expense" },
    ]);
    expect(summary.variableExpenses).toBe(300_000);
    expect(summary.fixedExpenses).toBe(0);
    expect(summary.balance).toBe(1_200_000);
  });

  it("separa fijos, variables y pagos de deuda sin perder ningún gasto", () => {
    const summary = summarizePeriodFlows([
      { category: "Arriendo", amount: 500_000, type: "expense" },
      { category: "Vivienda", amount: 800_000, type: "expense" },
      { category: "Servicios", amount: 150_000, type: "expense" },
      { category: "Suscripciones", amount: 50_000, type: "expense" },
      { category: "Mercado", amount: 200_000, type: "expense" },
      { category: "Deudas", amount: 300_000, type: "expense" },
      { category: null, amount: 25_000, type: "expense" },
    ]);
    expect(summary.fixedExpenses).toBe(1_000_000);
    expect(summary.debtPayments).toBe(300_000);
    expect(summary.variableExpenses).toBe(725_000);
    expect(summary.expenses).toBe(2_025_000);
    expect(
      summary.fixedExpenses + summary.variableExpenses + summary.debtPayments
    ).toBe(summary.expenses);
  });

  it("ignora filas que no son ingreso ni gasto", () => {
    const summary = summarizePeriodFlows([
      { category: "Transferencia", amount: 1_000_000, type: "transfer" },
      { category: "Salario", amount: 1_500_000, type: "income" },
    ]);
    expect(summary.income).toBe(1_500_000);
    expect(summary.expenses).toBe(0);
    expect(summary.balance).toBe(1_500_000);
  });

  it("el saldo inicial del período deja como saldo final el saldo real de hoy", () => {
    const currentTotal = 5_342_602;
    const result = 1_300_000;
    const initial = periodInitialBalance(currentTotal, result);
    expect(initial).toBe(4_042_602);
    expect(initial + result).toBe(currentTotal);
  });

  it("solo el mes calendario en curso usa los flujos reales del período de Planear", () => {
    const now = new Date(2026, 11, 29);
    expect(isCurrentCalendarMonth({ year: 2026, month: 12 }, now)).toBe(true);
    expect(isCurrentCalendarMonth({ year: 2026, month: 11 }, now)).toBe(false);
    expect(isCurrentCalendarMonth({ year: 2027, month: 12 }, now)).toBe(false);
  });
});
