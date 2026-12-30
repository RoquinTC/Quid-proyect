import { describe, expect, it } from "vitest";
import {
  buildAccountProjection,
  buildProjectionBuckets,
  installmentEvents,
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

describe("F-65 · frascos de la proyección", () => {
  it("incluye bolsillos y excluye la tarjeta de crédito", () => {
    const buckets = buildProjectionBuckets(accountsFixture());
    expect(buckets.map((b) => b.id)).toEqual([
      "acc:acc-main",
      "sub:sub-bills",
      "sub:sub-fun",
      "acc:acc-save",
    ]);
    const viaje = buckets.find((b) => b.id === "sub:sub-fun")!;
    expect(viaje.available).toBe(true);
    expect(viaje.parentName).toBe("Banco Principal");
    expect(buckets.find((b) => b.id === "sub:sub-bills")!.available).toBe(false);
  });
});

describe("F-65 · proyección por cuenta y bolsillo", () => {
  it("el disponible incluye cuentas y bolsillos disponibles, no lo apartado", () => {
    const buckets = buildProjectionBuckets(accountsFixture());
    const result = buildAccountProjection(buckets, [], today, 30);
    // 1.000.000 (principal) + 200.000 (bolsillo Viaje disponible)
    expect(result.available.startBalance).toBe(1_200_000);
    // 300.000 (bolsillo Facturas) + 2.000.000 (Ahorros)
    expect(result.apartado.startBalance).toBe(2_300_000);
  });

  it("un pago desde un bolsillo apartado no toca el disponible", () => {
    const buckets = buildProjectionBuckets(accountsFixture());
    const events = [
      {
        date: "2026-12-05",
        amount: 100_000,
        type: "expense",
        description: "Cuota tarjeta",
        accountId: "acc-main",
        subAccountId: "sub-bills",
      },
    ];
    const result = buildAccountProjection(buckets, events, today, 30);
    expect(result.available.endBalance).toBe(1_200_000);
    expect(result.available.lowest?.balance).toBe(1_200_000);
    expect(result.apartado.endBalance).toBe(2_200_000);
    const bills = result.buckets.find((b) => b.id === "sub:sub-bills")!;
    expect(bills.lowest?.balance).toBe(200_000);
  });

  it("un pago desde una cuenta disponible baja esa cuenta", () => {
    const buckets = buildProjectionBuckets(accountsFixture());
    const events = [
      {
        date: "2026-12-05",
        amount: 250_000,
        type: "expense",
        description: "Cuota préstamo",
        accountId: "acc-main",
      },
    ];
    const result = buildAccountProjection(buckets, events, today, 30);
    expect(result.available.endBalance).toBe(950_000);
    const main = result.buckets.find((b) => b.id === "acc:acc-main")!;
    expect(main.lowest?.balance).toBe(750_000);
  });

  it("una transferencia entre cuentas propias no cambia el disponible total", () => {
    const buckets = buildProjectionBuckets(accountsFixture());
    const events = [
      {
        date: "2026-12-10",
        amount: 400_000,
        type: "transfer",
        description: "Mover a ahorros",
        accountId: "acc-main",
        destinationAccountId: "acc-save",
      },
    ];
    const result = buildAccountProjection(buckets, events, today, 30);
    // Sale de la principal (disponible) y entra a Ahorros (apartado): el
    // disponible baja 400.000; lo apartado sube 400.000.
    expect(result.available.endBalance).toBe(800_000);
    expect(result.apartado.endBalance).toBe(2_700_000);
    expect(result.total.endBalance).toBe(3_500_000);
  });

  it("un pago sin cuenta asignada se descuenta del disponible (conservador)", () => {
    const buckets = buildProjectionBuckets(accountsFixture());
    const events = [
      { date: "2026-12-03", amount: 150_000, type: "expense", description: "Pago suelto" },
    ];
    const result = buildAccountProjection(buckets, events, today, 30);
    expect(result.available.endBalance).toBe(1_050_000);
    const unassigned = result.buckets.find((b) => b.kind === "unassigned")!;
    expect(unassigned.startBalance).toBe(0);
    expect(unassigned.lowest?.balance).toBe(-150_000);
    expect(result.available.lowest?.balance).toBe(1_050_000);
  });

  it("sobrevivir con el bolsillo: el día queda con el saldo del frasco correcto", () => {
    const accounts = [
      {
        id: "a1",
        name: "Cuenta",
        type: "checking",
        balance: 50_000,
        excludeFromAvailable: false,
        subAccounts: [
          { id: "p1", name: "Base Rappi", balance: 500_000, excludeFromAvailable: true },
        ],
      },
    ];
    const buckets = buildProjectionBuckets(accounts);
    const events = [
      {
        date: "2026-12-03",
        amount: 480_000,
        type: "expense",
        description: "Cuotas RappiCard",
        accountId: "a1",
        subAccountId: "p1",
      },
    ];
    const result = buildAccountProjection(buckets, events, today, 30);
    expect(result.available.days[2].balance).toBe(50_000);
    expect(result.apartado.days[2].balance).toBe(20_000);
    const pocket = result.buckets.find((b) => b.id === "sub:p1")!;
    expect(pocket.lowest?.balance).toBe(20_000);
    // El evento lleva el nombre del bolsillo que paga.
    expect(result.available.days[2].events).toHaveLength(0);
    expect(result.total.days[2].events[0].bucketName).toBe("Base Rappi");
  });
});

describe("F-65 · cuotas con cuenta/bolsillo", () => {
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

  it("no agrupa cuotas de la misma tarjeta que salen de bolsillos distintos", () => {
    const events = installmentEvents(
      [
        { ...base, id: "a", accountId: "bold", subAccountId: "facturas" },
        { ...base, id: "b", accountId: "bold", subAccountId: "mercado" },
        { ...base, id: "c", accountId: "bold", subAccountId: "facturas" },
      ],
      from,
      to
    );
    expect(events).toHaveLength(2);
    const facturas = events.find((e) => e.subAccountId === "facturas")!;
    expect(facturas.amount).toBe(200_000);
  });
});
