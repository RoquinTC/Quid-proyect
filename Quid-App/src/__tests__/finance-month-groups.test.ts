import { describe, expect, it } from "vitest";
import {
  formatMonthYear,
  groupByMonth,
  groupTransactionsByMonth,
  monthKeyForDate,
} from "@/lib/finance/month-groups";

describe("F-70 · historiales agrupados por mes", () => {
  it("ordena los meses del más reciente al más viejo y conserva el orden interno", () => {
    const groups = groupByMonth(
      [
        { id: "ene-1", date: "2027-01-05T05:00:00.000Z" },
        { id: "dic-1", date: "2026-12-20T05:00:00.000Z" },
        { id: "ene-2", date: "2027-01-20T05:00:00.000Z" },
      ],
      (item) => item.date
    );
    expect(groups.map((group) => group.key)).toEqual(["2027-01", "2026-12"]);
    expect(groups[0].items.map((item) => item.id)).toEqual(["ene-1", "ene-2"]);
    expect(groups[0].label).toBe("Enero 2027");
  });

  it("una fecha guardada a medianoche UTC se agrupa en su día de negocio", () => {
    expect(monthKeyForDate("2027-01-01T00:00:00.000Z")).toBe("2027-01");
    expect(monthKeyForDate("2027-01-01T05:00:00.000Z")).toBe("2027-01");
    expect(formatMonthYear("2027-01")).toBe("Enero 2027");
  });

  it("suma ingresos, salidas y neto por mes", () => {
    const groups = groupTransactionsByMonth([
      { id: "a", date: "2027-01-02T12:00:00.000Z", amount: 100_000, type: "income" },
      { id: "b", date: "2027-01-03T12:00:00.000Z", amount: 80_000, type: "expense" },
      { id: "c", date: "2027-01-04T12:00:00.000Z", amount: 40_000, type: "transfer" },
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({
      totalIn: 100_000,
      totalOut: 120_000,
      net: -20_000,
    });
  });

  it("los elementos sin fecha van al final", () => {
    const groups = groupByMonth(
      [
        { id: "sin", date: "" },
        { id: "con", date: "2027-01-10T12:00:00.000Z" },
      ],
      (item) => item.date
    );
    expect(groups.map((group) => group.key)).toEqual(["2027-01", "sin-fecha"]);
  });
});
