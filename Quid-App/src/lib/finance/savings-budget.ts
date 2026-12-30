/**
 * Aporte del período para el presupuesto de Ahorros.
 *
 * El presupuesto "Ahorros" debe mostrar lo que se aportó en el período, no el
 * saldo acumulado de la meta (`currentAmount`). Antes `spent` guardaba el
 * saldo completo y eso inflaba Inicio, Cuentas, Planear y la cascada.
 *
 * Los aportes "Saldo cuenta vinculada" son una foto del saldo al vincular una
 * cuenta, no un gasto del mes: se excluyen.
 */

type NumericLike = number | string | { toString(): string } | null | undefined;
type DateLike = Date | string;

export interface SavingsContributionLike {
  amount: NumericLike;
  date: DateLike;
  description?: string | null;
}

/**
 * ¿Este registro es un aporte real del período o una foto/ajuste interno?
 *
 * Al vincular cuentas o finalizar un CDT se crean filas en el historial que no
 * son aportes nuevos. Si se contaran como gasto del mes, el presupuesto
 * volvería a inflarse (solo que con otro nombre).
 */
export function isSavingsFlowContribution(description?: string | null): boolean {
  const text = (description ?? "").trim();
  if (!text) return true;
  if (text === "Saldo cuenta vinculada") return false;
  if (text.startsWith("Saldo de ") && text.endsWith(" al vincular")) return false;
  if (text.startsWith("Desvinculación de ")) return false;
  // Los asientos de finalización de CDT son traslados internos, no aportes.
  if (text.startsWith("CDT ")) return false;
  return true;
}

function amountOf(value: NumericLike): number {
  if (value === null || value === undefined) return 0;
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  const parsed = Number(value.toString());
  return Number.isFinite(parsed) ? parsed : 0;
}

function timeOf(value: DateLike): number {
  const date = value instanceof Date ? value : new Date(value);
  const time = date.getTime();
  return Number.isFinite(time) ? time : NaN;
}

/**
 * Suma los aportes cuya fecha cae en `[start, endExclusive)`.
 * Se usa rango exclusivo al final para no contar dos veces el cambio de día.
 */
export function savingsContributionsInPeriod(
  contributions: SavingsContributionLike[],
  start: Date,
  endExclusive: Date
): number {
  const from = start.getTime();
  const to = endExclusive.getTime();
  let total = 0;

  for (const contribution of contributions) {
    if (!isSavingsFlowContribution(contribution.description)) continue;
    const amount = amountOf(contribution.amount);
    // Las reversas/desvinculaciones negativas no son un gasto del mes.
    if (amount <= 0) continue;
    const time = timeOf(contribution.date);
    if (!Number.isFinite(time)) continue;
    if (time >= from && time < to) total += amount;
  }

  return Math.round(total * 100) / 100;
}
