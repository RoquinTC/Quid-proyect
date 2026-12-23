import { describe, expect, it } from "vitest";
import {
  getEffectiveInstallmentCapital,
  getNextInstallmentCapital,
  getPurchaseRemainingCapital,
  getRemainingCapital,
} from "@/lib/installment-payment";

describe("installment payment calculations", () => {
  it("charges only the remaining capital after a partial abono", () => {
    const installment = { totalAmount: 100_000, totalInstallments: 1, installmentAmount: 60_000, remainingBalance: 60_000 };
    expect(getRemainingCapital(installment)).toBe(60_000);
    expect(getEffectiveInstallmentCapital(installment)).toBe(60_000);
  });

  it("keeps the normal installment while a multi-installment purchase still has capital", () => {
    const installment = { totalAmount: 600_000, totalInstallments: 6, installmentAmount: 100_000, remainingBalance: 350_000 };
    expect(getEffectiveInstallmentCapital(installment)).toBe(100_000);
    expect(getNextInstallmentCapital(installment, 250_000)).toBe(100_000);
  });

  it("limits the final multi-installment payment to the capital actually remaining", () => {
    const installment = { totalAmount: 600_000, totalInstallments: 6, installmentAmount: 100_000, remainingBalance: 50_000 };
    expect(getEffectiveInstallmentCapital(installment)).toBe(50_000);
    expect(getNextInstallmentCapital(installment, 50_000)).toBe(50_000);
  });

  it("restores the standard installment after reversing a final partial abono", () => {
    const adjustedInstallment = { totalAmount: 600_000, totalInstallments: 6, installmentAmount: 50_000, remainingBalance: 600_000 };
    expect(getNextInstallmentCapital(adjustedInstallment, 600_000)).toBe(100_000);
  });
});
describe("pendiente de una compra con cuotas (F-64)", () => {
  const compra = {
    totalAmount: 154_000,
    totalInstallments: 3,
    installmentAmount: 154_000 / 3,
  };

  it("usa el remainingBalance guardado mientras exista", () => {
    expect(
      getPurchaseRemainingCapital({ ...compra, currentInstallment: 1, remainingBalance: 154_000 })
    ).toBe(154_000);
  });

  it("reconstruye el pendiente desde el plan si la fila lo perdió en 0", () => {
    expect(
      getPurchaseRemainingCapital({ ...compra, currentInstallment: 1, remainingBalance: 0 })
    ).toBe(154_000);
    expect(
      getPurchaseRemainingCapital({ ...compra, currentInstallment: 2, remainingBalance: 0 })
    ).toBeCloseTo(102_666.67, 2);
  });

  it("una compra de una sola cuota sin pendiente no revive", () => {
    expect(
      getPurchaseRemainingCapital({
        totalAmount: 50_000,
        totalInstallments: 1,
        installmentAmount: 50_000,
        currentInstallment: 1,
        remainingBalance: 0,
      })
    ).toBe(0);
  });

  it("en la última cuota sin pendiente no inventa capital", () => {
    expect(
      getPurchaseRemainingCapital({ ...compra, currentInstallment: 3, remainingBalance: 0 })
    ).toBe(0);
  });
});
