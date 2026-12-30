import type { ProjectionDay, ProjectionEvent } from "./projection";

/**
 * F-67 · Línea de tiempo de la proyección disponible.
 *
 * El motor ya agrupa los movimientos por día. Este módulo arma lo que muestra
 * la vista: un renglón por fecha con movimiento, el neto del día y el saldo
 * acumulado al cierre. Sin cuentas ni mínimos por cuenta: la plata se mira
 * como un solo total disponible.
 */

export interface ProjectionTimelineEntry {
  date: string;
  net: number;
  /** Saldo disponible acumulado al cierre del día. */
  balance: number;
  events: ProjectionEvent[];
  negative: boolean;
}

const round2 = (value: number) => Math.round(value * 100) / 100;

/** Lo que suma un movimiento al disponible: ingreso +, gasto/transferencia −. */
export function eventDelta(event: Pick<ProjectionEvent, "type" | "amount">): number {
  return event.type === "income" ? event.amount : -event.amount;
}

export function buildProjectionTimeline(
  days: ProjectionDay[]
): ProjectionTimelineEntry[] {
  return days
    .filter((day) => day.events.length > 0)
    .map((day) => {
      const net = round2(
        day.events.reduce((sum, event) => sum + eventDelta(event), 0)
      );
      return {
        date: day.date,
        net,
        balance: day.balance,
        events: day.events,
        negative: day.balance < 0,
      };
    });
}

/** Primer día en que el acumulado del período queda por debajo de cero. */
export function firstNegativeDay(days: ProjectionDay[]): ProjectionDay | null {
  return days.find((day) => day.balance < 0) ?? null;
}

/** Formatea una clave YYYY-MM-DD como día y mes ("4 ene"), sin corrimiento. */
export function formatProjectionDay(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return iso;
  return new Date(y, m - 1, d, 12).toLocaleDateString("es-CO", {
    day: "numeric",
    month: "short",
  });
}
