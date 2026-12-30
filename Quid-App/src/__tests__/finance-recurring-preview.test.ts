import { describe, expect, it } from "vitest";
import { recurringPreviewCost } from "@/lib/finance/recurring-preview";

describe("F-69 · costo del formulario de pagos", () => {
  it("un pago único muestra el costo de esa sola operación, no un anual", () => {
    expect(recurringPreviewCost("one_time", 800_000)).toEqual({
      label: "Costo de la operación",
      value: 800_000,
    });
  });

  it("un pago anual no se multiplica por 12", () => {
    expect(recurringPreviewCost("yearly", 1_200_000)).toEqual({
      label: "Costo anual",
      value: 1_200_000,
    });
  });

  it("un pago mensual sí estima 12 veces su monto", () => {
    expect(recurringPreviewCost("monthly", 100_000)).toEqual({
      label: "Costo anual estimado",
      value: 1_200_000,
    });
  });

  it("quincenal y semanal usan su base mensual ya calculada", () => {
    expect(recurringPreviewCost("biweekly", 1_200_000).label).toBe("Total mensual");
    expect(recurringPreviewCost("weekly", 400_000).value).toBe(400_000);
  });
});
