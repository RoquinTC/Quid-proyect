export type NumericValue = number | string | { toString(): string } | null | undefined;

export interface InstallmentPaymentValues {
  totalAmount: NumericValue;
  totalInstallments: number;
  installmentAmount: NumericValue;
  remainingBalance?: NumericValue;
}

function amount(value: NumericValue) {
  const numeric = Number(value == null ? 0 : value.toString());
  return Number.isFinite(numeric) ? numeric : 0;
}

export function getRemainingCapital({ totalAmount, remainingBalance }: Pick<InstallmentPaymentValues, "totalAmount" | "remainingBalance">) {
  return Math.max(0, amount(remainingBalance ?? totalAmount));
}

export function getScheduledCapital({ totalAmount, totalInstallments, installmentAmount }: Pick<InstallmentPaymentValues, "totalAmount" | "totalInstallments" | "installmentAmount">) {
  const storedAmount = amount(installmentAmount);
  if (storedAmount > 0) return storedAmount;
  return totalInstallments > 0 ? Math.round((amount(totalAmount) / totalInstallments) * 100) / 100 : 0;
}

export function getStandardInstallmentCapital({ totalAmount, totalInstallments }: Pick<InstallmentPaymentValues, "totalAmount" | "totalInstallments">) {
  return totalInstallments > 0 ? Math.round((amount(totalAmount) / totalInstallments) * 100) / 100 : 0;
}

/** Capital actually payable in this cycle. It can never exceed the purchase's remaining capital. */
export function getEffectiveInstallmentCapital(values: InstallmentPaymentValues) {
  const scheduled = getScheduledCapital(values);
  const remaining = getRemainingCapital(values);
  // Filas heredadas con el pendiente en 0 (p. ej. pagadas y luego reversadas)
  // quedaban con capital efectivo 0: el botón de pagar no hacía nada.
  if (remaining <= 0 && scheduled > 0) return scheduled;
  return Math.min(scheduled, remaining);
}

export function getNextInstallmentCapital(values: InstallmentPaymentValues, remainingCapital: number) {
  return Math.min(getStandardInstallmentCapital(values), Math.max(0, remainingCapital));
}

/**
 * F-70b · ¿La compra ya tiene pagos registrados?
 *
 * Al pagar una cuota se marca la fila como pagada y se crea la siguiente con
 * `currentInstallment + 1`. Por eso una compra tiene pagos si:
 *  - esta fila ya tiene `paidAmount > 0` o `isPaid`, o
 *  - esta fila es la cuota 2 o posterior (`currentInstallment > 1`), aunque
 *    esta fila concreta todavía no tenga pagos.
 *
 * En una compra con pagos, el monto total y el número de cuotas no se pueden
 * cambiar: moverlos dejaría la deuda, las cuotas ya pagadas y el saldo de la
 * compra descuadrados. Solo se corrigen datos descriptivos y la cuenta.
 */
export function purchaseHasRecordedPayments(values: {
  paidAmount?: NumericValue;
  isPaid?: boolean | null;
  currentInstallment?: number | null;
}): boolean {
  return (
    amount(values.paidAmount ?? 0) > 0 ||
    Boolean(values.isPaid) ||
    (values.currentInstallment ?? 1) > 1
  );
}

/**
 * F-64 · Capital pendiente de una compra con cuotas (esta cuota + las que faltan).
 *
 * `remainingBalance` es la fuente de verdad mientras exista. Si la fila lo perdió
 * (quedó en 0 tras reversar un pago, ver `reverse-pay`), se reconstruye desde el
 * plan: total de la compra − capital de las cuotas anteriores. Sin esto, la
 * siguiente cuota no se crea al pagar y el resto de la compra desaparece del
 * resumen de cuotas a pagar.
 */
export function getPurchaseRemainingCapital(
  values: InstallmentPaymentValues & { currentInstallment?: number }
) {
  const stored = getRemainingCapital(values);
  if (stored > 0) return stored;
  const current = values.currentInstallment ?? 1;
  if (current >= values.totalInstallments) return 0;
  const paidBefore = Math.max(0, current - 1);
  return Math.max(0, amount(values.totalAmount) - paidBefore * getScheduledCapital(values));
}
