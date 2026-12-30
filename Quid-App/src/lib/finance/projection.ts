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
      // Solo los ingresos suman; gastos y transferencias restan.
      if (event.type === "income") {
        balance += event.amount;
        totalIn += event.amount;
      } else {
        balance -= event.amount;
        totalOut += event.amount;
      }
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
  // F-65 · ...pero solo si se pagan desde el mismo lugar: si una compra se paga
  // desde un bolsillo y otra desde otro, cada una va a su bolsillo.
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
      const groupKey = `${key}|${row.debtName}|${accountId ?? ""}|${subAccountId ?? ""}`;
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
 * F-65 · Proyección por cuenta y bolsillo.
 *
 * Antes la proyección partía del dinero de las cuentas principales (sin
 * bolsillos) y restaba TODOS los pagos de ese total, como si todo se pagara
 * desde la cuenta principal. Si una compra de la tarjeta se paga desde un
 * bolsillo, el disponible no debería moverse: la plata sale del bolsillo.
 *
 * El motor arma un "frasco" por cuenta y por bolsillo, le asigna sus eventos
 * según la cuenta/bolsillo que paga, y proyecta cada uno por separado. Luego
 * suma: `available` (lo que se puede usar), `apartado` y `total`.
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

export type BucketProjectionSummary = {
  id: string;
  name: string;
  kind: "account" | "pocket" | "unassigned";
  parentName?: string;
  available: boolean;
  startBalance: number;
  endBalance: number;
  lowest: { date: string; balance: number } | null;
  daysInRed: number;
  eventCount: number;
};

export type AccountProjection = {
  /** Lo que se puede usar: cuentas y bolsillos disponibles + pagos sin cuenta. */
  available: ProjectionResult;
  /** Lo que está apartado: sus cuentas y bolsillos, con sus propios pagos. */
  apartado: ProjectionResult;
  /** Todo el dinero junto. */
  total: ProjectionResult;
  buckets: BucketProjectionSummary[];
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

const UNASSIGNED_BUCKET_ID = "unassigned";
const UNASSIGNED_BUCKET_NAME = "Sin cuenta asignada";

function bucketIdFor(
  accountId?: string | null,
  subAccountId?: string | null
): string | null {
  if (subAccountId) return `sub:${subAccountId}`;
  if (accountId) return `acc:${accountId}`;
  return null;
}

function mergeProjections(
  parts: ProjectionResult[],
  today: Date,
  days: number
): ProjectionResult {
  if (parts.length === 0) return buildProjection(0, [], today, days);

  const mergedDays: ProjectionDay[] = parts[0].days.map((_, index) => ({
    date: parts[0].days[index].date,
    balance: 0,
    events: [],
  }));

  let totalIn = 0;
  let totalOut = 0;
  let startBalance = 0;

  for (const part of parts) {
    startBalance += part.startBalance;
    totalIn += part.totalIn;
    totalOut += part.totalOut;
    part.days.forEach((day, index) => {
      mergedDays[index].balance += day.balance;
      mergedDays[index].events.push(...day.events);
    });
  }

  let lowest: ProjectionDay | null = mergedDays[0] ?? null;
  let daysInRed = 0;
  for (const day of mergedDays) {
    day.balance = Math.round(day.balance * 100) / 100;
    if (lowest === null || day.balance < lowest.balance) lowest = day;
    if (day.balance < 0) daysInRed += 1;
  }

  const round2 = (value: number) => Math.round(value * 100) / 100;

  return {
    days: mergedDays,
    startBalance: round2(startBalance),
    endBalance: mergedDays.length ? mergedDays[mergedDays.length - 1].balance : round2(startBalance),
    lowest,
    daysInRed,
    totalIn: round2(totalIn),
    totalOut: round2(totalOut),
  };
}

export function buildAccountProjection(
  buckets: ProjectionBucket[],
  events: ProjectionEvent[],
  today: Date,
  days: number
): AccountProjection {
  const known = new Set(buckets.map((bucket) => bucket.id));
  const nameById = new Map(buckets.map((bucket) => [bucket.id, bucket.name]));
  const perBucket = new Map<string, ProjectionEvent[]>();

  const push = (bucketId: string, event: ProjectionEvent) => {
    const list = perBucket.get(bucketId);
    if (list) list.push(event);
    else perBucket.set(bucketId, [event]);
  };

  for (const event of events) {
    const source = bucketIdFor(event.accountId, event.subAccountId);
    const sourceBucket = source && known.has(source) ? source : null;

    if (event.type === "income") {
      // El ingreso entra a su cuenta/bolsillo; si no está identificado, al pozo
      // general de lo disponible (es dinero que va a llegar).
      const target = sourceBucket ?? UNASSIGNED_BUCKET_ID;
      push(target, {
        ...event,
        bucketName: nameById.get(target) ?? UNASSIGNED_BUCKET_NAME,
      });
    } else if (event.type === "transfer") {
      // Transferencia entre cuentas propias: sale del origen y entra al destino.
      const target = sourceBucket ?? UNASSIGNED_BUCKET_ID;
      push(target, {
        ...event,
        bucketName: nameById.get(target) ?? UNASSIGNED_BUCKET_NAME,
      });
      const destination = bucketIdFor(
        event.destinationAccountId,
        event.destinationSubAccountId
      );
      if (destination && known.has(destination)) {
        push(destination, {
          ...event,
          type: "income",
          bucketName: nameById.get(destination) ?? destination,
        });
      }
    } else {
      // Gasto / pago de deuda: sale de la cuenta o bolsillo que lo paga. Si no
      // se sabe cuál, se descuenta de lo disponible (conservador).
      const target = sourceBucket ?? UNASSIGNED_BUCKET_ID;
      push(target, {
        ...event,
        bucketName: nameById.get(target) ?? UNASSIGNED_BUCKET_NAME,
      });
    }
  }

  const summaries: BucketProjectionSummary[] = [];
  const availableParts: ProjectionResult[] = [];
  const apartadoParts: ProjectionResult[] = [];
  const totalParts: ProjectionResult[] = [];

  for (const bucket of buckets) {
    const bucketEvents = perBucket.get(bucket.id) ?? [];
    const projection = buildProjection(bucket.balance, bucketEvents, today, days);
    summaries.push({
      id: bucket.id,
      name: bucket.name,
      kind: bucket.kind,
      parentName: bucket.parentName,
      available: bucket.available,
      startBalance: projection.startBalance,
      endBalance: projection.endBalance,
      lowest: projection.lowest
        ? { date: projection.lowest.date, balance: projection.lowest.balance }
        : null,
      daysInRed: projection.daysInRed,
      eventCount: bucketEvents.length,
    });
    totalParts.push(projection);
    if (bucket.available) availableParts.push(projection);
    else apartadoParts.push(projection);
  }

  const unassignedEvents = perBucket.get(UNASSIGNED_BUCKET_ID) ?? [];
  if (unassignedEvents.length > 0) {
    const projection = buildProjection(0, unassignedEvents, today, days);
    summaries.push({
      id: UNASSIGNED_BUCKET_ID,
      name: UNASSIGNED_BUCKET_NAME,
      kind: "unassigned",
      available: true,
      startBalance: projection.startBalance,
      endBalance: projection.endBalance,
      lowest: projection.lowest
        ? { date: projection.lowest.date, balance: projection.lowest.balance }
        : null,
      daysInRed: projection.daysInRed,
      eventCount: unassignedEvents.length,
    });
    totalParts.push(projection);
    availableParts.push(projection);
  }

  return {
    available: mergeProjections(availableParts, today, days),
    apartado: mergeProjections(apartadoParts, today, days),
    total: mergeProjections(totalParts, today, days),
    buckets: summaries,
  };
}
