import { describe, expect, it } from "vitest";
import {
  buildGlobalProjection,
  buildProjectionBuckets,
  installmentEvents,
  type ProjectionEvent,
} from "@/lib/finance/projection";

const today = new Date(2026, 11, 1); // 1 dic 2026

function accountsFixture() {
  return [
    {
      id: "acc-main",
      name: "Banco Principal",
      type: "checking",
      balance: 1_000_000,
      excludeFromAvailable: false,
      subAccounts: [
        { id: "sub-bills", name: "Facturas", balance: 300_000, excludeFromAvailable: true },
        { id: "sub-fun", name: "Viaje", balance: 200_000, excludeFromAvailable: false },
      ],
    },
    {
      id: "acc-other",
      name: "Otra cuenta disponible",
      type: "checking",
      balance: 0,
      excludeFromAvailable: false,
      subAccounts: [],
    },
    {
      id: "acc-save",
      name: "Ahorros",
      type: "savings",
      balance: 2_000_000,
      excludeFromAvailable: true,
      subAccounts: [],
    },
    {
      id: "acc-card",
      name: "Tarjeta",
      type: "credit_card",
      balance: -500_000,
      excludeFromAvailable: false,
      subAccounts: [],
    },
  ];
}

function event(overrides: Partial<ProjectionEvent>): ProjectionEvent {
  return {
    date: "2026-12-05",
    amount: 100_000,
    type: "expense",
    description: "Movimiento",
    ...overrides,
  };
}

describe("F-68 · frascos como registro de disponibilidad", () => {
  it("incluye bolsillos y excluye la tarjeta de crédito", () => {
    const buckets = buildProjectionBuckets(accountsFixture());
    expect(buckets.map((b) => b.id)).toEqual([
      "acc:acc-main",
      "sub:sub-bills",
      "sub:sub-fun",
      "acc:acc-other",
      "acc:acc-save",
    ]);
    const viaje = buckets.find((b) => b.id === "sub:sub-fun")!;
    expect(viaje.available).toBe(true);
    expect(viaje.parentName).toBe("Banco Principal");
    expect(buckets.find((b) => b.id === "sub:sub-bills")!.available).toBe(false);
  });

  it("el saldo global inicial es la suma del disponible, no el de una cuenta", () => {
    const buckets = buildProjectionBuckets(accountsFixture());
    const result = buildGlobalProjection(buckets, [], today, 30);
    // 1.000.000 (principal) + 200.000 (bolsillo Viaje disponible) + 0 (otra)
    expect(result.startBalance).toBe(1_200_000);
    expect(result.endBalance).toBe(1_200_000);
  });
});

describe("F-68 · regla global: un solo saldo", () => {
  it("un gasto desde una cuenta disponible baja el saldo global", () => {
    const buckets = buildProjectionBuckets(accountsFixture());
    const result = buildGlobalProjection(
      buckets,
      [event({ amount: 250_000, accountId: "acc-main" })],
      today,
      30
    );
    expect(result.endBalance).toBe(950_000);
    expect(result.totalOut).toBe(250_000);
  });

  it("un gasto real desde una cuenta excluida TAMBIÉN baja el saldo global y se ve", () => {
    // Caso del arriendo que se paga desde Ualá (cuenta marcada como excluida
    // del disponible): es un gasto real y no puede desaparecer de la proyección.
    const buckets = buildProjectionBuckets(accountsFixture());
    const result = buildGlobalProjection(
      buckets,
      [event({ amount: 300_000, description: "Arriendo", accountId: "acc-save" })],
      today,
      30
    );
    expect(result.endBalance).toBe(900_000);
    const day = result.days.find((d) => d.date === "2026-12-05")!;
    expect(day.events).toHaveLength(1);
    expect(day.events[0].description).toBe("Arriendo");
    expect(day.events[0].delta).toBe(-300_000);
    expect(day.events[0].bucketName).toBe("Ahorros");
  });

  it("un gasto real desde un bolsillo excluido también baja el saldo global", () => {
    const buckets = buildProjectionBuckets(accountsFixture());
    const result = buildGlobalProjection(
      buckets,
      [event({ amount: 100_000, accountId: "acc-main", subAccountId: "sub-bills" })],
      today,
      30
    );
    expect(result.endBalance).toBe(1_100_000);
    expect(result.days[4].events).toHaveLength(1);
  });

  it("un ingreso real sube el saldo global", () => {
    const buckets = buildProjectionBuckets(accountsFixture());
    const result = buildGlobalProjection(
      buckets,
      [event({ type: "income", amount: 500_000, accountId: "acc-main" })],
      today,
      30
    );
    expect(result.endBalance).toBe(1_700_000);
    expect(result.totalIn).toBe(500_000);
  });

  it("un pago sin cuenta asignada se descuenta del disponible (conservador)", () => {
    const buckets = buildProjectionBuckets(accountsFixture());
    const result = buildGlobalProjection(
      buckets,
      [event({ amount: 150_000, description: "Pago suelto" })],
      today,
      30
    );
    expect(result.endBalance).toBe(1_050_000);
  });

  it("una transferencia entre dos cuentas disponibles NO cambia el total y no se muestra", () => {
    const buckets = buildProjectionBuckets(accountsFixture());
    const result = buildGlobalProjection(
      buckets,
      [
        event({
          type: "transfer",
          amount: 400_000,
          description: "Mover a otra cuenta",
          accountId: "acc-main",
          destinationAccountId: "acc-other",
        }),
      ],
      today,
      30
    );
    expect(result.endBalance).toBe(1_200_000);
    expect(result.days.every((day) => day.events.length === 0)).toBe(true);
  });

  it("una transferencia a una cuenta excluida del disponible se considera gasto", () => {
    // Caso Banco de Bogotá → Ualá (Ualá marcada como excluida): la plata sale
    // del disponible y se resta.
    const buckets = buildProjectionBuckets(accountsFixture());
    const result = buildGlobalProjection(
      buckets,
      [
        event({
          type: "transfer",
          amount: 400_000,
          description: "Transferencia a Ahorros",
          accountId: "acc-main",
          destinationAccountId: "acc-save",
        }),
      ],
      today,
      30
    );
    expect(result.endBalance).toBe(800_000);
    const day = result.days.find((d) => d.date === "2026-12-05")!;
    expect(day.events).toHaveLength(1);
    expect(day.events[0].type).toBe("transfer");
    expect(day.events[0].delta).toBe(-400_000);
  });

  it("una transferencia desde una cuenta excluida hacia una disponible suma al total", () => {
    const buckets = buildProjectionBuckets(accountsFixture());
    const result = buildGlobalProjection(
      buckets,
      [
        event({
          type: "transfer",
          amount: 200_000,
          description: "Traer de ahorros",
          accountId: "acc-save",
          destinationAccountId: "acc-main",
        }),
      ],
      today,
      30
    );
    expect(result.endBalance).toBe(1_400_000);
    const day = result.days.find((d) => d.date === "2026-12-05")!;
    expect(day.events[0].delta).toBe(200_000);
  });

  it("un aporte a un bolsillo propio se ignora aunque el bolsillo esté excluido", () => {
    const buckets = buildProjectionBuckets(accountsFixture());
    const result = buildGlobalProjection(
      buckets,
      [
        event({
          type: "transfer",
          amount: 100_000,
          description: "Moto",
          accountId: "acc-main",
          destinationAccountId: "acc-main",
          destinationSubAccountId: "sub-bills",
        }),
      ],
      today,
      30
    );
    expect(result.endBalance).toBe(1_200_000);
    expect(result.days.every((day) => day.events.length === 0)).toBe(true);
  });

  it("un aporte a un bolsillo disponible también se ignora", () => {
    const buckets = buildProjectionBuckets(accountsFixture());
    const result = buildGlobalProjection(
      buckets,
      [
        event({
          type: "transfer",
          amount: 100_000,
          description: "Viaje",
          accountId: "acc-main",
          destinationAccountId: "acc-main",
          destinationSubAccountId: "sub-fun",
        }),
      ],
      today,
      30
    );
    expect(result.endBalance).toBe(1_200_000);
    expect(result.days.every((day) => day.events.length === 0)).toBe(true);
  });

  it("un aporte a una meta de ahorro se ignora aunque el destino esté excluido", () => {
    const buckets = buildProjectionBuckets(accountsFixture());
    const result = buildGlobalProjection(
      buckets,
      [
        event({
          type: "transfer",
          amount: 50_000,
          description: "Aporte meta: LLANTAS Moto",
          accountId: "acc-main",
          destinationAccountId: "acc-save",
          savingsGoalId: "goal-1",
          category: "Ahorros",
        }),
      ],
      today,
      30
    );
    expect(result.endBalance).toBe(1_200_000);
    expect(result.days.every((day) => day.events.length === 0)).toBe(true);
  });

  it("un traslado a CDT propio se ignora", () => {
    const buckets = buildProjectionBuckets(accountsFixture());
    const result = buildGlobalProjection(
      buckets,
      [
        event({
          type: "transfer",
          amount: 500_000,
          description: "Traslado a CDT",
          accountId: "acc-main",
          destinationAccountId: "acc-save",
          category: "CDT",
        }),
      ],
      today,
      30
    );
    expect(result.endBalance).toBe(1_200_000);
    expect(result.days.every((day) => day.events.length === 0)).toBe(true);
  });

  it("una transferencia a un destino desconocido se trata como salida del disponible", () => {
    const buckets = buildProjectionBuckets(accountsFixture());
    const result = buildGlobalProjection(
      buckets,
      [
        event({
          type: "transfer",
          amount: 100_000,
          description: "Transferencia rara",
          accountId: "acc-main",
          destinationAccountId: "no-existe",
        }),
      ],
      today,
      30
    );
    expect(result.endBalance).toBe(1_100_000);
  });
});

describe("F-68 · cuotas agrupadas por deuda y día", () => {
  const from = new Date(2026, 11, 1);
  const to = new Date(2026, 11, 31);
  const base = {
    id: "i1",
    description: "Compra",
    debtName: "RappiCard",
    installmentAmount: 100_000,
    interestAmount: null,
    otherChargesAmount: null,
    currentInstallment: 1,
    totalInstallments: 1,
    nextPaymentDate: new Date(2026, 11, 5),
    isPaid: false,
  };

  it("propaga la cuenta y el bolsillo a los eventos", () => {
    const events = installmentEvents(
      [{ ...base, accountId: "bold", subAccountId: "facturas" }],
      from,
      to
    );
    expect(events).toHaveLength(1);
    expect(events[0].accountId).toBe("bold");
    expect(events[0].subAccountId).toBe("facturas");
  });

  it("usa la cuenta de la deuda como respaldo", () => {
    const events = installmentEvents(
      [{ ...base, accountId: null, subAccountId: null, debtAccountId: "main", debtSubAccountId: null }],
      from,
      to
    );
    expect(events[0].accountId).toBe("main");
  });

  it("agrupa cuotas de la misma tarjeta y día aunque salgan de bolsillos distintos", () => {
    // La proyección es global: no se separa por cuenta/bolsillo.
    const events = installmentEvents(
      [
        { ...base, id: "a", accountId: "bold", subAccountId: "facturas" },
        { ...base, id: "b", accountId: "bold", subAccountId: "mercado" },
        { ...base, id: "c", accountId: "bold", subAccountId: "facturas" },
      ],
      from,
      to
    );
    expect(events).toHaveLength(1);
    expect(events[0].amount).toBe(300_000);
    expect(events[0].description).toContain("RappiCard");
  });
});
