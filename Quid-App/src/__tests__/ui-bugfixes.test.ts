import { describe, expect, it } from "vitest";
import { savingsContributeSchema } from "@/lib/validations";
import { describeDebtRate, formatDebtRate } from "@/lib/debts/debt-types";
import {
  missingFieldsMessage,
  missingRequiredFields,
} from "@/lib/forms/required-fields";

describe("aporte a meta: descripción vacía", () => {
  it("acepta description null enviada por el formulario", () => {
    const result = savingsContributeSchema.safeParse({
      amount: 20_000,
      description: null,
    });
    expect(result.success).toBe(true);
  });

  it("sigue aceptando descripción y monto válidos", () => {
    const result = savingsContributeSchema.safeParse({
      amount: 30_000,
      description: "Ahorro quincenal",
      accountId: "acc-1",
      subAccountId: null,
    });
    expect(result.success).toBe(true);
  });

  it("rechaza un monto no positivo", () => {
    expect(
      savingsContributeSchema.safeParse({ amount: 0, description: null }).success
    ).toBe(false);
  });
});

describe("etiqueta de la tasa de deuda", () => {
  it("un préstamo usa NMV anual, no EA", () => {
    expect(formatDebtRate("personal_loan", 24.5)).toBe("24.5% NMV anual");
    expect(formatDebtRate("loan", 24.5)).toBe("24.5% NMV anual");
    expect(describeDebtRate("personal_loan", 24.5)).toBe(
      "24.5% NMV anual (2.0417% mensual)"
    );
  });

  it("una tarjeta usa mensual", () => {
    expect(formatDebtRate("credit_card", 24.5)).toBe("24.5% mensual");
    expect(describeDebtRate("credit_card", 24.5)).toBe("24.5% mensual");
  });

  it("sin tasa no inventa etiqueta", () => {
    expect(formatDebtRate("credit_card", null)).toBe("");
    expect(describeDebtRate("personal_loan", undefined)).toBe("");
  });
});

describe("campos obligatorios visibles", () => {
  it("arma el mensaje con lo que falta", () => {
    const missing = missingRequiredFields([
      { label: "Fecha y hora", missing: true },
      { label: "Banco", missing: false },
      { label: "Monto invertido", missing: true },
    ]);
    expect(missing).toEqual(["Fecha y hora", "Monto invertido"]);
    expect(missingFieldsMessage(missing)).toBe(
      "Falta completar: Fecha y hora y Monto invertido."
    );
  });

  it("un solo campo se lista sin 'y'", () => {
    expect(missingFieldsMessage(["Fecha y hora"])).toBe(
      "Falta completar: Fecha y hora."
    );
  });

  it("sin faltantes no muestra mensaje", () => {
    expect(missingRequiredFields([{ label: "Banco", missing: false }])).toEqual([]);
    expect(missingFieldsMessage([])).toBeNull();
  });
});
