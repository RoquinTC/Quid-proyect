/**
 * F-69 · Resumen de costo del formulario de pagos recurrentes.
 *
 * Recibe el monto ya normalizado a su base mensual (para quincenal/semanal) y
 * decide qué etiqueta y valor mostrar. Un pago único no tiene "costo anual":
 * solo cuesta su monto. Un pago anual tampoco se multiplica por 12.
 */
export type RecurringPreviewCost = {
  label: string;
  value: number;
};

export function recurringPreviewCost(
  frequency: string,
  baseAmount: number
): RecurringPreviewCost {
  const amount = Number.isFinite(baseAmount) ? baseAmount : 0;
  switch (frequency) {
    case "biweekly":
      return { label: "Total mensual", value: amount };
    case "weekly":
      return { label: "Total mensual estimado", value: amount };
    case "yearly":
      return { label: "Costo anual", value: amount };
    case "one_time":
      return { label: "Costo de la operación", value: amount };
    case "monthly":
    default:
      return { label: "Costo anual estimado", value: amount * 12 };
  }
}
