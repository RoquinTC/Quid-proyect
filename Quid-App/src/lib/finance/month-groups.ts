import { toBusinessDateKey } from "./projection";

/**
 * Agrupación por mes calendario (hora de Colombia) para los historiales.
 *
 * Los historiales largos se apilan por mes y año; el más reciente queda
 * arriba. Así el usuario ve un encabezado por corte en vez de una lista
 * interminable de movimientos.
 */
export type MonthGroup<T> = {
  /** YYYY-MM */
  key: string;
  /** "Enero 2027" */
  label: string;
  items: T[];
};

export type MonthTransactionGroup<T> = MonthGroup<T> & {
  totalIn: number;
  totalOut: number;
  net: number;
};

/** Clave YYYY-MM de una fecha, usando el mismo día de negocio que la proyección. */
export function monthKeyForDate(value: Date | string): string {
  const day = toBusinessDateKey(value);
  return day ? day.slice(0, 7) : "sin-fecha";
}

export function formatMonthYear(key: string): string {
  if (key === "sin-fecha") return "Sin fecha";
  const [year, month] = key.split("-").map(Number);
  if (!year || !month) return key;
  const monthLabel = new Date(year, month - 1, 1, 12).toLocaleDateString("es-CO", {
    month: "long",
  });
  const label = `${monthLabel} ${year}`;
  return label.charAt(0).toUpperCase() + label.slice(1);
}

/** Agrupa preservando el orden de entrada dentro de cada mes y ordena meses desc. */
export function groupByMonth<T>(
  items: T[],
  getDate: (item: T) => Date | string
): MonthGroup<T>[] {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = monthKeyForDate(getDate(item));
    const bucket = groups.get(key);
    if (bucket) bucket.push(item);
    else groups.set(key, [item]);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => {
      if (a === "sin-fecha") return 1;
      if (b === "sin-fecha") return -1;
      return b.localeCompare(a);
    })
    .map(([key, monthItems]) => ({
      key,
      label: formatMonthYear(key),
      items: monthItems,
    }));
}

const round2 = (value: number) => Math.round(value * 100) / 100;

/**
 * Agrupa transacciones por mes y calcula cuánto entró/salió y el neto.
 * Transferencias cuentan como salida en la cuenta de origen; su contraparte de
 * ingreso aparece en la cuenta de destino.
 */
export function groupTransactionsByMonth<
  T extends { date: string; amount: number; type: string },
>(items: T[]): MonthTransactionGroup<T>[] {
  return groupByMonth(items, (item) => item.date).map((group) => {
    let totalIn = 0;
    let totalOut = 0;
    for (const item of group.items) {
      if (item.type === "income") totalIn += item.amount;
      else totalOut += item.amount;
    }
    return {
      ...group,
      totalIn: round2(totalIn),
      totalOut: round2(totalOut),
      net: round2(totalIn - totalOut),
    };
  });
}
