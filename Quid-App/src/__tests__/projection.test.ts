import { describe, it, expect } from "vitest";
import {
  buildProjection,
  toDateKey,
  fromDateKey,
  toBusinessDateKey,
  installmentEvents,
  installmentTotal,
  dedupeRecurringOccurrences,
  recurringOccurrenceKey,
} from "@/lib/finance/projection";

describe("fechas sin corrimiento", () => {
  it("toDateKey no corre el día por zona horaria", () => {
    expect(toDateKey(new Date(2026, 10, 15))).toBe("2026-11-15");
  });

  it("fromDateKey devuelve el mismo día", () => {
    expect(toDateKey(fromDateKey("2026-11-15"))).toBe("2026-11-15");
  });

  it("F-67 · una fecha guardada a medianoche UTC no se corre al día anterior", () => {
    // `new Date("2027-01-05")` queda en 00:00Z, que en Bogotá es el 4 a las 19:00.
    expect(toBusinessDateKey("2027-01-05T00:00:00.000Z")).toBe("2027-01-05");
    expect(toBusinessDateKey(new Date("2027-01-05T00:00:00.000Z"))).toBe("2027-01-05");
  });

  it("F-67 · medianoche de Colombia (05:00Z) también es el mismo día", () => {
    expect(toBusinessDateKey("2027-01-05T05:00:00.000Z")).toBe("2027-01-05");
  });

  it("F-67 · una fecha con hora real se lee en hora de Colombia", () => {
    expect(toBusinessDateKey("2027-01-05T17:00:00.000Z")).toBe("2027-01-05");
    expect(toBusinessDateKey("2027-01-06T02:00:00.000Z")).toBe("2027-01-05");
  });
});

describe("buildProjection", () => {
  const today = new Date(2026, 10, 10); // 10 nov 2026

  it("sin movimientos el saldo no cambia", () => {
    const r = buildProjection(1000000, [], today, 5);
    expect(r.days).toHaveLength(5);
    expect(r.days.every((d) => d.balance === 1000000)).toBe(true);
    expect(r.daysInRed).toBe(0);
  });

  it("resta los gastos programados en su día", () => {
    const r = buildProjection(
      1000000,
      [{ date: "2026-11-12", amount: 300000, type: "expense", description: "Arriendo" }],
      today,
      5
    );
    expect(r.days[1].balance).toBe(1000000); // 11 nov
    expect(r.days[2].balance).toBe(700000);  // 12 nov
    expect(r.days[4].balance).toBe(700000);  // 14 nov
    expect(r.totalOut).toBe(300000);
  });

  it("suma los ingresos", () => {
    const r = buildProjection(
      100000,
      [{ date: "2026-11-11", amount: 900000, type: "income", description: "Sueldo" }],
      today,
      3
    );
    expect(r.days[1].balance).toBe(1000000);
    expect(r.totalIn).toBe(900000);
  });

  it("encuentra el punto más bajo, que no es el del final", () => {
    const r = buildProjection(
      500000,
      [
        { date: "2026-11-12", amount: 600000, type: "expense", description: "Tarjeta" },
        { date: "2026-11-20", amount: 900000, type: "income", description: "Sueldo" },
      ],
      today,
      15
    );
    expect(r.lowest?.date).toBe("2026-11-12");
    expect(r.lowest?.balance).toBe(-100000);
    expect(r.endBalance).toBe(800000);
    expect(r.daysInRed).toBe(8); // del 12 al 19
  });

  it("las transferencias restan como un gasto", () => {
    const r = buildProjection(
      100000,
      [{ date: "2026-11-10", amount: 40000, type: "transfer", description: "Retiro" }],
      today,
      2
    );
    expect(r.days[0].balance).toBe(60000);
  });

  it("ignora movimientos anteriores a hoy", () => {
    const r = buildProjection(
      100000,
      [{ date: "2026-11-01", amount: 50000, type: "expense", description: "Viejo" }],
      today,
      2
    );
    expect(r.days[0].balance).toBe(100000);
  });

  it("agrupa varios movimientos del mismo día", () => {
    const r = buildProjection(
      1000000,
      [
        { date: "2026-11-11", amount: 200000, type: "expense", description: "A" },
        { date: "2026-11-11", amount: 300000, type: "expense", description: "B" },
      ],
      today,
      3
    );
    expect(r.days[1].balance).toBe(500000);
    expect(r.days[1].events).toHaveLength(2);
  });

  it("redondea a centavos", () => {
    const r = buildProjection(0.1, [{ date: "2026-11-10", amount: 0.2, type: "income", description: "x" }], today, 1);
    expect(r.days[0].balance).toBe(0.3);
  });

  it("no lanza con cero días ni cifras raras", () => {
    expect(() => buildProjection(0, [], today, 0)).not.toThrow();
    expect(buildProjection(0, [], today, 0).days.length).toBe(1);
  });
});
describe("cuotas de deuda en la proyección (F-59)", () => {
  const from = new Date(2026, 11, 1);
  const to = new Date(2026, 11, 31);

  const base = {
    id: "i1",
    description: "Crédito",
    debtName: "Crédito libre inversión",
    installmentAmount: 170_368.94,
    interestAmount: null,
    otherChargesAmount: 29_765,
    currentInstallment: 1,
    totalInstallments: 3,
    nextPaymentDate: new Date(2026, 11, 16),
    isPaid: false,
  };

  it("la cuota total suma capital, interés y otros cargos", () => {
    expect(installmentTotal(base)).toBeCloseTo(200_133.94, 2);
  });

  it("una cuota guardada en 0 usa el capital programado de la compra (F-66)", () => {
    // Caso real: compra de 600.000 en 6 cuotas con installmentAmount = 0.
    const legacy = {
      ...base,
      id: "legacy",
      description: "Televisor",
      debtName: "Tarjeta Visa",
      totalAmount: 600_000,
      installmentAmount: 0,
      interestAmount: null,
      otherChargesAmount: null,
      totalInstallments: 6,
      nextPaymentDate: new Date(2026, 11, 7),
    };
    expect(installmentTotal(legacy)).toBe(100_000);
    const events = installmentEvents([legacy], from, to);
    expect(events.length).toBeGreaterThan(0);
    expect(events[0].amount).toBe(100_000);
  });

  it("una cuota del mes entra como gasto en su fecha", () => {
    const events = installmentEvents([{ ...base, totalInstallments: 1 }], from, to);
    expect(events).toHaveLength(1);
    expect(events[0].date).toBe("2026-12-16");
    expect(events[0].type).toBe("expense");
    expect(events[0].description).toContain("1/1");
  });

  it("repite la cuota cada mes dentro de la ventana", () => {
    const wide = new Date(2027, 2, 31);
    const events = installmentEvents([base], from, wide);
    expect(events).toHaveLength(3);
    expect(events[1].date).toBe("2027-01-16");
    expect(events[2].date).toBe("2027-02-16");
  });

  it("no incluye cuotas pagadas", () => {
    expect(installmentEvents([{ ...base, isPaid: true }], from, to)).toHaveLength(0);
  });

  it("ignora cuotas fuera de la ventana", () => {
    const events = installmentEvents([base], new Date(2026, 10, 1), new Date(2026, 10, 30));
    expect(events).toHaveLength(0);
  });

  it("agrupa las cuotas de la misma deuda y día en un solo monto (F-60)", () => {
    const second = {
      id: "i3",
      description: "Compra 2",
      debtName: "Crédito libre inversión",
      installmentAmount: 50_000,
      interestAmount: null,
      otherChargesAmount: null,
      currentInstallment: 2,
      totalInstallments: 2,
      nextPaymentDate: new Date(2026, 11, 16),
      isPaid: false,
    };
    const events = installmentEvents([base, second], from, to);
    const sameDay = events.filter((event) => event.date === "2026-12-16");
    expect(sameDay).toHaveLength(1);
    expect(sameDay[0].amount).toBeCloseTo(installmentTotal(base) + 50_000, 2);
    expect(sameDay[0].description).toContain("Crédito libre inversión");
  });

  it("una cuota vencida se corre al calendario actual, no se pierde", () => {
    const overdue = {
      id: "i2",
      description: "Crédito vencido",
      debtName: "Crédito",
      installmentAmount: 100_000,
      interestAmount: null,
      otherChargesAmount: null,
      currentInstallment: 1,
      totalInstallments: 2,
      nextPaymentDate: new Date(2026, 8, 16),
      isPaid: false,
    };
    const events = installmentEvents([overdue], new Date(2026, 11, 1), new Date(2026, 11, 31));
    expect(events.length).toBeGreaterThan(0);
    expect(events[0].date >= "2026-12-01").toBe(true);
  });
});

describe("F-69 · una sola ocurrencia recurrente por fecha", () => {
  const base = {
    description: "Servicios destino",
    amount: 800_000,
    type: "expense",
    scheduledDate: new Date("2027-01-10T05:00:00.000Z"),
    frequency: "monthly",
    accountId: "acc-main",
    subAccountId: null,
    destinationAccountId: null,
    destinationSubAccountId: null,
    debtId: null,
    savingsGoalId: null,
    payrollGroupId: null,
  };

  it("dos filas del mismo gasto con distinta categoría o serie son una", () => {
    const first = { ...base, id: "a", seriesId: "serie-a", category: null };
    const second = {
      ...base,
      id: "b",
      seriesId: "serie-b",
      category: "Otros",
      scheduledDate: new Date("2027-01-10T00:00:00.000Z"),
    };
    const unique = dedupeRecurringOccurrences([first, second]);
    expect(unique).toHaveLength(1);
    expect(unique[0].id).toBe("a");
    expect(recurringOccurrenceKey(first)).toBe(recurringOccurrenceKey(second));
  });

  it("un pago único del mismo día no se come la ocurrencia mensual", () => {
    const monthly = { ...base, id: "mensual" };
    const oneTime = {
      ...base,
      id: "unico",
      frequency: "one_time",
      amount: 400_000,
    };
    expect(dedupeRecurringOccurrences([monthly, oneTime])).toHaveLength(2);
  });

  it("dos pagos únicos idénticos siguen siendo dos gastos reales", () => {
    const oneTimeA = { ...base, id: "unico-a", frequency: "one_time" };
    const oneTimeB = { ...base, id: "unico-b", frequency: "one_time" };
    expect(dedupeRecurringOccurrences([oneTimeA, oneTimeB])).toHaveLength(2);
  });

  it("fechas, montos o cuentas distintas siguen siendo movimientos distintos", () => {
    const rows = [
      { ...base, id: "enero" },
      { ...base, id: "febrero", scheduledDate: new Date("2027-02-10T05:00:00.000Z") },
      { ...base, id: "otro-monto", amount: 900_000 },
      { ...base, id: "otra-cuenta", accountId: "acc-other" },
    ];
    expect(dedupeRecurringOccurrences(rows)).toHaveLength(4);
  });
});
