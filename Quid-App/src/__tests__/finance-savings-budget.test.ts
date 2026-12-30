import { describe, expect, it } from "vitest";
import {
  isSavingsFlowContribution,
  savingsContributionsInPeriod,
} from "@/lib/finance/savings-budget";

describe("presupuesto de Ahorros: aporte del período, no saldo de la meta", () => {
  const start = new Date(2026, 11, 1);
  const endExclusive = new Date(2027, 0, 1);

  it("solo suma aportes dentro del período", () => {
    const total = savingsContributionsInPeriod(
      [
        { amount: 1_100_000, date: new Date(2026, 8, 15) }, // viejo, fuera
        { amount: 100_000, date: new Date(2026, 11, 2) }, // del período
        { amount: "50.5", date: new Date(2026, 11, 31) }, // Decimal-like
        { amount: 25_000, date: new Date(2027, 0, 1) }, // límite exclusivo
      ],
      start,
      endExclusive
    );
    expect(total).toBe(100_050.5);
  });

  it("excluye la foto 'Saldo cuenta vinculada'", () => {
    const total = savingsContributionsInPeriod(
      [
        { amount: 800_000, date: new Date(2026, 11, 1), description: "Saldo cuenta vinculada" },
        { amount: 20_000, date: new Date(2026, 11, 5), description: "Ahorro quincenal" },
      ],
      start,
      endExclusive
    );
    expect(total).toBe(20_000);
  });

  it("excluye fotos de vinculación, desvinculaciones, traslados de CDT y reversas", () => {
    for (const description of [
      "Saldo cuenta vinculada",
      "Saldo de Cuenta Principal al vincular",
      "Desvinculación de Cuenta Principal — reversa de saldo",
      "CDT Banco — reversa valor provisional (finalización)",
      "CDT Banco — abono real por vencimiento",
    ]) {
      expect(isSavingsFlowContribution(description)).toBe(false);
    }
    expect(isSavingsFlowContribution("Aporte prueba diciembre")).toBe(true);
    expect(isSavingsFlowContribution("Aporte registrado desde Aura")).toBe(true);

    const total = savingsContributionsInPeriod(
      [
        {
          amount: 900_000,
          date: new Date(2026, 11, 10),
          description: "Saldo de Cuenta Principal al vincular",
        },
        {
          amount: -900_000,
          date: new Date(2026, 11, 11),
          description: "Desvinculación de Cuenta Principal — reversa de saldo",
        },
        {
          amount: 30_000,
          date: new Date(2026, 11, 12),
          description: "Aporte quincenal",
        },
      ],
      start,
      endExclusive
    );
    expect(total).toBe(30_000);
  });

  it("sin aportes del período el presupuesto queda en cero", () => {
    const total = savingsContributionsInPeriod(
      [{ amount: 1_100_000, date: new Date(2026, 9, 10) }],
      start,
      endExclusive
    );
    expect(total).toBe(0);
  });
});
