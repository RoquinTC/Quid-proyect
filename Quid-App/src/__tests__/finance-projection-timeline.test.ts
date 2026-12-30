import { describe, expect, it } from "vitest";
import {
  buildProjectionTimeline,
  eventDelta,
  firstNegativeDay,
  formatProjectionDay,
} from "@/lib/finance/projection-timeline";
import type { ProjectionDay } from "@/lib/finance/projection";

const day = (
  date: string,
  balance: number,
  events: Array<{ type: string; amount: number; description: string }>
): ProjectionDay => ({
  date,
  balance,
  events: events.map((event) => ({ ...event, date })),
});

describe("F-67 · línea de tiempo de la proyección", () => {
  it("un movimiento por día: neto y acumulado al cierre", () => {
    const timeline = buildProjectionTimeline([
      day("2027-01-04", 5_592_602, [
        { type: "expense", amount: 950_000, description: "Arriendo" },
      ]),
      day("2027-01-07", 5_492_602, [
        { type: "expense", amount: 100_000, description: "Cuota Televisor" },
      ]),
      day("2027-01-15", 7_192_602, [
        { type: "income", amount: 1_700_000, description: "Quincena" },
      ]),
    ]);
    expect(timeline).toHaveLength(3);
    expect(timeline[0]).toMatchObject({
      date: "2027-01-04",
      net: -950_000,
      balance: 5_592_602,
      negative: false,
    });
    expect(timeline[2]).toMatchObject({
      date: "2027-01-15",
      net: 1_700_000,
      balance: 7_192_602,
    });
  });

  it("varios movimientos del mismo día: un renglón con el neto y el acumulado", () => {
    const timeline = buildProjectionTimeline([
      day("2027-01-10", 6_000_000, [
        { type: "expense", amount: 950_000, description: "Arriendo" },
        { type: "expense", amount: 200_000, description: "Servicios" },
        { type: "income", amount: 1_700_000, description: "Quincena" },
      ]),
    ]);
    expect(timeline).toHaveLength(1);
    expect(timeline[0].events).toHaveLength(3);
    expect(timeline[0].net).toBe(550_000);
    expect(timeline[0].balance).toBe(6_000_000);
  });

  it("ignora días sin movimiento y detecta el primer día negativo", () => {
    const days = [
      day("2027-01-04", 100_000, []),
      day("2027-01-05", -200_000, [
        { type: "expense", amount: 300_000, description: "Arriendo" },
      ]),
      day("2027-01-06", -200_000, []),
      day("2027-01-07", -50_000, [
        { type: "expense", amount: 100_000, description: "Cuota" },
      ]),
    ];
    expect(buildProjectionTimeline(days).map((entry) => entry.date)).toEqual([
      "2027-01-05",
      "2027-01-07",
    ]);
    expect(buildProjectionTimeline(days)[0].negative).toBe(true);
    expect(firstNegativeDay(days)?.date).toBe("2027-01-05");
  });

  it("sin días negativos no marca alerta", () => {
    expect(firstNegativeDay([day("2027-01-04", 0, [])])).toBeNull();
    expect(firstNegativeDay([])).toBeNull();
  });

  it("eventDelta: ingreso suma, gasto y transferencia restan", () => {
    expect(eventDelta({ type: "income", amount: 100 })).toBe(100);
    expect(eventDelta({ type: "expense", amount: 100 })).toBe(-100);
    expect(eventDelta({ type: "transfer", amount: 100 })).toBe(-100);
  });

  it("formatea la fecha sin corrimiento de zona", () => {
    expect(formatProjectionDay("2027-01-04")).toContain("4");
    expect(formatProjectionDay("2027-01-04")).toContain("ene");
    expect(formatProjectionDay("2027-01-15")).toContain("15");
  });
});
