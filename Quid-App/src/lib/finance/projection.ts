/**
 * F-41 · Proyección del saldo día a día.
 *
 * Responde la pregunta que de verdad importa: "¿me alcanza para el 15?".
 *
 * Toma el saldo disponible de hoy y le aplica los pagos e ingresos ya
 * programados (recurrentes, nómina, cuotas) en orden de fecha, día por día.
 * El dato clave no es el saldo final sino el **punto más bajo**: si el saldo
 * se hunde el día 12 y se recupera el 20, lo que importa es el 12.
 *
 * Es puro y sin dependencias para poder probarlo con casos concretos.
 */

import { getScheduledCapital } from "@/lib/installment-payment";

export type ProjectionEvent = {
  /** Fecha en formato YYYY-MM-DD. */
  date: string;
  amount: number;
  /** expense | transfer | income */
  type: string;
  description: string;
  /** F-65 · Cuenta/bolsillo de donde sale (o donde entra, si es ingreso). */
  accountId?: string | null;
  subAccountId?: string | null;
  /** F-65 · Destino cuando es una transferencia entre cuentas propias. */
  destinationAccountId?: string | null;
  destinationSubAccountId?: string | null;
  /** F-68 · Efecto real en el saldo global. Lo calcula el motor. */
  delta?: number;
  /** F-68 · Metadatos para reconocer aportes a metas/CDT y transferencias internas. */
  savingsGoalId?: string | null;
  category?: string | null;
  /** F-65 · Nombre visible de la cuenta/bolsillo que paga. Lo pone el motor. */
  bucketName?: string;
};

export type ProjectionDay = {
  date: string;
  /** Saldo al terminar el día. */
  balance: number;
  /** Movimientos de ese día (puede estar vacío). */
  events: ProjectionEvent[];
};

export type ProjectionResult = {
  days: ProjectionDay[];
  /** Saldo desde el que se proyecta. */
  startBalance: number;
  /** Saldo al final del periodo. */
  endBalance: number;
  /** El día más ajustado: el de menor saldo. */
  lowest: ProjectionDay | null;
  /** Días en que el saldo queda por debajo de cero. */
  daysInRed: number;
  /** Total que entra y sale en el periodo. */
  totalIn: number;
  totalOut: number;
};

/** Lo que suma un movimiento al saldo global: usa `delta` si el motor ya lo calculó. */
export function eventDelta(
  event: Pick<ProjectionEvent, "type" | "amount" | "delta">
): number {
  if (typeof event.delta === "number" && Number.isFinite(event.delta)) {
    return event.delta;
  }
  return event.type === "income" ? event.amount : -event.amount;
}

/** Suma los días: la fecha de entrada no se modifica. */
function addDays(date: Date, days: number): Date {
  const copy = new Date(date.getTime());
  copy.setDate(copy.getDate() + days);
  return copy;
}

/** Clave YYYY-MM-DD en hora local (no UTC, para no correr el día). */
export function toDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * F-67 · Clave de negocio de una fecha guardada en base.
 *
 * Las fechas de un pago son un DÍA, no un instante. Históricamente algunas
 * filas se guardaron con `new Date("YYYY-MM-DD")` (medianoche UTC) y otras con
 * medianoche de Colombia (05:00Z). Leerlas con los getters locales convertía
 * la medianoche UTC en el día anterior en Bogotá: un gasto del 5 de enero se
 * pintaba el 4. Para ambos formatos la fecha UTC es el día correcto; para
 * fechas con hora real (p. ej. cuotas al mediodía) se usa la fecha de Colombia.
 */
export function toBusinessDateKey(value: Date | string): string {
  const date = typeof value === "string" ? new Date(value) : value;
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return "";
  const iso = date.toISOString();
  if (
    iso.endsWith("T00:00:00.000Z") ||
    iso.endsWith("T05:00:00.000Z")
  ) {
    return iso.slice(0, 10);
  }
  return date.toLocaleDateString("sv-SE", { timeZone: "America/Bogota" });
}

/** Convierte "YYYY-MM-DD" a fecha local (evita el corrimiento de UTC). */
export function fromDateKey(key: string): Date {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

/**
 * Construye la proyección.
 *
 * @param startBalance saldo disponible hoy (sin tarjetas de crédito)
 * @param events       movimientos programados; se ignoran los que no caen en el rango
 * @param today        fecha de arranque
 * @param days         cuántos días proyectar
 */
export function buildProjection(
  startBalance: number,
  events: ProjectionEvent[],
  today: Date,
  days: number
): ProjectionResult {
  const safeDays = Math.max(1, Math.min(Math.floor(days), 366));
  const startKey = toDateKey(today);

  // Se agrupan por fecha para no recorrer el arreglo en cada día.
  const byDate = new Map<string, ProjectionEvent[]>();
  for (const event of events) {
    // Los movimientos de hoy sí cuentan: todavía no han salido del saldo si
    // están programados para hoy.
    if (event.date < startKey) continue;
    const list = byDate.get(event.date);
    if (list) list.push(event);
    else byDate.set(event.date, [event]);
  }

  const result: ProjectionDay[] = [];
  let balance = startBalance;
  let totalIn = 0;
  let totalOut = 0;

  for (let i = 0; i < safeDays; i += 1) {
    const date = addDays(today, i);
    const key = toDateKey(date);
    const dayEvents = byDate.get(key) ?? [];

    for (const event of dayEvents) {
      const delta = eventDelta(event);
      balance += delta;
      if (delta >= 0) totalIn += delta;
      else totalOut += -delta;
    }

    result.push({ date: key, balance: Math.round(balance * 100) / 100, events: dayEvents });
  }

  let lowest = result[0] ?? null;
  let daysInRed = 0;
  for (const day of result) {
    if (lowest === null || day.balance < lowest.balance) lowest = day;
    if (day.balance < 0) daysInRed += 1;
  }

  return {
    days: result,
    startBalance: Math.round(startBalance * 100) / 100,
    endBalance: result.length ? result[result.length - 1].balance : startBalance,
    lowest,
    daysInRed,
    totalIn: Math.round(totalIn * 100) / 100,
    totalOut: Math.round(totalOut * 100) / 100,
  };
}

/**
 * F-59 · Cuotas de deuda como eventos de la proyección.
 *
 * La proyección solo miraba pagos recurrentes, así que la cuota del crédito o
 * de la tarjeta no bajaba el saldo y el resultado salía inflado. Esta función
 * convierte las cuotas pendientes en eventos, incluyendo las que se repiten
 * cada mes dentro de la ventana.
 */
export type InstallmentLike = {
  id: string;
  description: string;
  debtName: string;
  installmentAmount: number;
  /** F-66 · monto total de la compra; respaldo si una fila quedó con cuota 0. */
  totalAmount?: number | null;
  interestAmount?: number | null;
  otherChargesAmount?: number | null;
  currentInstallment: number;
  totalInstallments: number;
  /** Día de la próxima cuota. */
  nextPaymentDate: Date;
  isPaid: boolean;
  /** F-65 · Cuenta/bolsillo desde donde se paga la cuota. */
  accountId?: string | null;
  subAccountId?: string | null;
  /** F-65 · Cuenta/bolsillo de la deuda (respaldo si la cuota no tiene). */
  debtAccountId?: string | null;
  debtSubAccountId?: string | null;
};

/** Cuota total = capital + interés + otros cargos. */
export function installmentTotal(row: InstallmentLike): number {
  // F-66 · Algunas filas heredadas quedaron con `installmentAmount = 0` tras
  // reversar un pago, aunque la compra sí tiene cuota programada. El pago usa
  // `getScheduledCapital` (total / número de cuotas) como respaldo; la
  // proyección debe hacer lo mismo o ignora la cuota por completo.
  const scheduledCapital = getScheduledCapital({
    totalAmount: row.totalAmount ?? 0,
    totalInstallments: row.totalInstallments,
    installmentAmount: row.installmentAmount,
  });
  const total =
    Math.max(0, scheduledCapital) +
    Math.max(0, row.interestAmount ?? 0) +
    Math.max(0, row.otherChargesAmount ?? 0);
  return Math.round(total * 100) / 100;
}

export function installmentEvents(
  rows: InstallmentLike[],
  from: Date,
  to: Date
): ProjectionEvent[] {
  const events: ProjectionEvent[] = [];
  const fromKey = toDateKey(from);
  const toKey = toDateKey(to);

  // F-60 · una sola línea por deuda y día: si una tarjeta tiene tres compras
  // que vencen el mismo día, se muestra la suma, no tres renglones.
  // F-68 · la proyección es global: no importa desde qué cuenta o bolsillo se
  // pague cada cuota; lo que cuenta es el monto que sale ese día.
  const grouped = new Map<string, ProjectionEvent & { count: number }>();

  for (const row of rows) {
    if (row.isPaid) continue;
    const amount = installmentTotal(row);
    if (amount <= 0) continue;

    const accountId = row.accountId ?? row.debtAccountId ?? null;
    const subAccountId = row.subAccountId ?? row.debtSubAccountId ?? null;

    const remaining = Math.max(0, row.totalInstallments - row.currentInstallment + 1);
    if (remaining === 0) continue;

    // Si la cuota está vencida, el calendario se corre en meses completos hasta
    // caer dentro de la ventana: no se duplica ni se inventa una cuota extra.
    const start = new Date(row.nextPaymentDate.getTime());
    let guard = 0;
    while (toDateKey(start) < fromKey && guard < 60) {
      start.setMonth(start.getMonth() + 1);
      guard += 1;
    }
    if (toDateKey(start) < fromKey) continue;

    for (let index = 0; index < remaining; index += 1) {
      const due = new Date(start.getTime());
      due.setMonth(due.getMonth() + index);
      const key = toDateKey(due);
      if (key > toKey) break;
      const groupKey = `${key}|${row.debtName}`;
      const existing = grouped.get(groupKey);
      if (existing) {
        existing.amount = Math.round((existing.amount + amount) * 100) / 100;
        existing.count += 1;
        existing.description = `Cuotas de ${row.debtName} (${existing.count})`;
      } else {
        grouped.set(groupKey, {
          date: key,
          amount,
          type: "expense",
          description: `Cuota ${row.currentInstallment + index}/${row.totalInstallments} · ${row.debtName}`,
          accountId,
          subAccountId,
          count: 1,
        });
      }
    }
  }

  return [...grouped.values()].map(({ count: _count, ...event }) => event);
}

/**
 * F-65 · Registro de cuentas y bolsillos.
 *
 * F-68 · Ya no se proyecta cada frasco por separado. Este registro solo sirve
 * para dos cosas: sumar el disponible de hoy y saber si una cuenta/bolsillo
 * está marcado como "excluir de disponible" al clasificar transferencias.
 */
export type ProjectionBucket = {
  id: string;
  name: string;
  kind: "account" | "pocket";
  parentName?: string;
  /** ¿Es dinero disponible o está apartado? (mismo criterio que `available.ts`). */
  available: boolean;
  balance: number;
};

type NumericLike = number | string | { toString(): string } | null | undefined;

export type BucketAccountLike = {
  id: string;
  name: string;
  type: string;
  balance: NumericLike;
  excludeFromAvailable?: boolean;
  subAccounts?: Array<{
    id: string;
    name: string;
    balance: NumericLike;
    excludeFromAvailable?: boolean;
  }>;
};

function toAmount(value: NumericLike): number {
  if (value === null || value === undefined) return 0;
  const numeric = Number(value.toString());
  return Number.isFinite(numeric) ? numeric : 0;
}

/** F-65 · Arma los frascos a partir de las cuentas con sus bolsillos. */
export function buildProjectionBuckets(accounts: BucketAccountLike[]): ProjectionBucket[] {
  const buckets: ProjectionBucket[] = [];
  for (const account of accounts) {
    // La tarjeta de crédito es deuda, no dinero (mismo criterio que la ruta).
    if (account.type === "credit_card") continue;
    buckets.push({
      id: `acc:${account.id}`,
      name: account.name,
      kind: "account",
      available: !account.excludeFromAvailable,
      balance: toAmount(account.balance),
    });
    for (const sub of account.subAccounts ?? []) {
      buckets.push({
        id: `sub:${sub.id}`,
        name: sub.name,
        kind: "pocket",
        parentName: account.name,
        // Mismo criterio que `balanceBreakdown`: cada bolsillo tiene su marca.
        available: !sub.excludeFromAvailable,
        balance: toAmount(sub.balance),
      });
    }
  }
  return buckets;
}

const UNASSIGNED_BUCKET_NAME = "Sin cuenta asignada";

function bucketIdFor(
  accountId?: string | null,
  subAccountId?: string | null
): string | null {
  if (subAccountId) return `sub:${subAccountId}`;
  if (accountId) return `acc:${accountId}`;
  return null;
}

/**
 * F-68 · ¿Es una transferencia interna que no debe mover el saldo global?
 *
 * - Aporte a un bolsillo propio (destino es una subcuenta).
 * - Aporte a una meta de ahorro (`savingsGoalId`).
 * - Traslado a un CDT propio (categoría/descripción lo identifica).
 *
 * El bolsillo puede estar marcado como "excluir de disponible": aun así es
 * plata propia moviéndose dentro del mismo patrimonio, por eso se ignora.
 */
export function isInternalTransfer(
  event: Pick<
    ProjectionEvent,
    "type" | "description" | "destinationSubAccountId" | "savingsGoalId" | "category"
  >
): boolean {
  if (event.type !== "transfer") return false;
  if (event.savingsGoalId) return true;
  if (event.destinationSubAccountId) return true;
  const category = (event.category ?? "").toLowerCase();
  if (
    category.includes("ahorro") ||
    category.includes("cdt") ||
    category.includes("inversi")
  ) {
    return true;
  }
  const description = (event.description ?? "").toLowerCase();
  return description.includes("aporte meta") || description.includes("cdt");
}

/**
 * F-68 · Proyección GLOBAL del dinero disponible.
 *
 * Hay un solo saldo: la suma de las cuentas y bolsillos disponibles hoy. No se
 * proyecta cuenta por cuenta ni se muestra un bloque "apartado".
 *
 * Regla de movimiento:
 * - Ingreso real: suma (entra plata de afuera).
 * - Gasto real: resta (sale plata hacia afuera), se pague de la cuenta que sea.
 * - Transferencia interna (cuentas propias, bolsillos propios, CDT propio): no
 *   cambia el total y no se muestra.
 * - Excepción: una transferencia que termina en una cuenta/bolsillo marcado
 *   como "excluir de disponible" saca esa plata del disponible y se trata como
 *   gasto. Si una transferencia sale de una cuenta excluida hacia una
 *   disponible, ocurre lo contrario: entra al disponible.
 *
 * Los movimientos con efecto cero se excluyen de la línea de tiempo.
 */
export function buildGlobalProjection(
  buckets: ProjectionBucket[],
  events: ProjectionEvent[],
  today: Date,
  days: number
): ProjectionResult {
  const byId = new Map(buckets.map((bucket) => [bucket.id, bucket]));
  const startBalance = buckets.reduce(
    (sum, bucket) => sum + (bucket.available ? bucket.balance : 0),
    0
  );

  const effective: ProjectionEvent[] = [];

  for (const event of events) {
    const sourceKey = bucketIdFor(event.accountId, event.subAccountId);
    const destinationKey = bucketIdFor(
      event.destinationAccountId,
      event.destinationSubAccountId
    );
    const source = sourceKey ? byId.get(sourceKey) : undefined;
    const destination = destinationKey ? byId.get(destinationKey) : undefined;

    let delta = 0;

    if (event.type === "income") {
      // Ingreso real: entra plata de afuera.
      delta = event.amount;
    } else if (event.type === "transfer") {
      if (isInternalTransfer(event)) continue;

      // Una cuenta sin identificar se trata como disponible (conservador);
      // un destino desconocido se trata como fuera del disponible.
      const sourceAvailable = source ? source.available : true;
      const destinationAvailable = destination ? destination.available : false;

      if (sourceAvailable && !destinationAvailable) {
        delta = -event.amount; // sale del disponible → gasto
      } else if (!sourceAvailable && destinationAvailable) {
        delta = event.amount; // entra al disponible → ingreso
      } else {
        continue; // ambos disponibles o ambos excluidos: no cambia el total
      }
    } else {
      // Gasto real (incluye cuotas y pagos de tarjeta), aunque se pague desde
      // una cuenta o bolsillo marcado como excluido del disponible.
      delta = -event.amount;
    }

    if (!delta) continue;

    effective.push({
      ...event,
      delta,
      bucketName: source?.name ?? UNASSIGNED_BUCKET_NAME,
    });
  }

  return buildProjection(startBalance, effective, today, days);
}

/**
 * F-69 · Identidad de una ocurrencia recurrente para no contarla dos veces.
 *
 * Un mismo gasto pudo quedar como dos series distintas si el usuario reintentó
 * la creación (por ejemplo, porque la primera ocurrencia no era visible en la
 * lista del mes). Para el saldo global es el mismo movimiento: mismo día de
 * negocio, tipo, monto, descripción, frecuencia y cuentas. La categoría y el
 * `seriesId` NO forman parte de la clave: justamente esas dos filas pueden
 * diferir en categoría/serie y seguir siendo el mismo gasto.
 *
 * Los gastos únicos (`one_time`) y las frecuencias distintas sí se mantienen
 * separados: un pago único del mismo día no se come una ocurrencia mensual.
 */
export type RecurringOccurrenceLike = {
  description: string;
  amount: number;
  type: string;
  scheduledDate: Date | string;
  frequency?: string | null;
  accountId?: string | null;
  subAccountId?: string | null;
  destinationAccountId?: string | null;
  destinationSubAccountId?: string | null;
  debtId?: string | null;
  savingsGoalId?: string | null;
  payrollGroupId?: string | null;
};

function normalizeOccurrenceText(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLocaleLowerCase("es-CO");
}

export function recurringOccurrenceKey(row: RecurringOccurrenceLike): string {
  const amount = Number.isFinite(row.amount) ? row.amount.toFixed(2) : "0.00";
  return [
    toBusinessDateKey(row.scheduledDate),
    row.type,
    amount,
    normalizeOccurrenceText(row.description),
    row.frequency ?? "",
    row.accountId ?? "",
    row.subAccountId ?? "",
    row.destinationAccountId ?? "",
    row.destinationSubAccountId ?? "",
    row.debtId ?? "",
    row.savingsGoalId ?? "",
    row.payrollGroupId ?? "",
  ].join("|");
}

/**
 * Deja exactamente una ocurrencia por identidad. Conserva la primera fila
 * (la de menor `scheduledDate`/orden de consulta) para que la UI y la
 * proyección muestren lo mismo.
 */
export function dedupeRecurringOccurrences<T extends RecurringOccurrenceLike>(
  rows: T[]
): T[] {
  const seen = new Set<string>();
  const unique: T[] = [];
  for (const row of rows) {
    // Un pago único no es una ocurrencia recurrente: dos compras idénticas el
    // mismo día pueden ser reales y no se deben fusionar.
    if (row.frequency === "one_time") {
      unique.push(row);
      continue;
    }
    const key = recurringOccurrenceKey(row);
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(row);
  }
  return unique;
}
