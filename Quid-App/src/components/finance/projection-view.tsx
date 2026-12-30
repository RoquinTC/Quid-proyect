"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { apiFetch, formatCurrency } from "@/lib/api";
import { toast } from "sonner";
import {
  LineChart,
  AlertTriangle,
  CalendarDays,
} from "lucide-react";
import {
  buildProjectionTimeline,
  eventDelta,
  firstNegativeDay,
  formatProjectionDay,
} from "@/lib/finance/projection-timeline";
import type { ProjectionDay } from "@/lib/finance/projection";

/**
 * F-41 · Proyección del saldo disponible.
 *
 * F-67 · Un solo número (disponible hoy) y una línea de tiempo con un renglón
 * por día con movimiento. Se acabaron los KPIs repetidos, el desglose por
 * cuenta y los mínimos por cuenta: la plata se mira como un total disponible.
 * El acumulado de cada renglón es el mismo número del titular, así que el
 * titular y la línea de tiempo no pueden contradecirse.
 */

type ProjectionResponse = {
  startBalance: number;
  days: ProjectionDay[];
  horizonDays?: number;
};

const RANGES = [
  { days: 30, label: "30 días" },
  { days: 60, label: "60 días" },
  { days: 90, label: "90 días" },
];

function signed(amount: number): string {
  return `${amount >= 0 ? "+" : "−"}${formatCurrency(Math.abs(amount))}`;
}

export function ProjectionView() {
  const [range, setRange] = useState(60);
  const [data, setData] = useState<ProjectionResponse | null>(null);
  const [loading, setLoading] = useState(true);
  // F-67 · si el usuario cambia el horizonte mientras una consulta anterior
  // sigue en vuelo, la respuesta vieja no puede pisar la nueva.
  const requestIdRef = useRef(0);

  const load = useCallback(async (days: number) => {
    const requestId = ++requestIdRef.current;
    setLoading(true);
    try {
      const res = await apiFetch<ProjectionResponse>(
        `/api/finance/projection?days=${days}`,
        { cache: "no-store" }
      );
      if (requestId !== requestIdRef.current) return;
      setData(res);
    } catch {
      if (requestId === requestIdRef.current) {
        toast.error("No se pudo calcular la proyección");
      }
    } finally {
      if (requestId === requestIdRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    load(range);
  }, [range, load]);

  const timeline = useMemo(
    () => buildProjectionTimeline(data?.days ?? []),
    [data]
  );
  const firstNegative = useMemo(
    () => firstNegativeDay(data?.days ?? []),
    [data]
  );

  return (
    <div className="p-4 space-y-4 pb-safe">
      <div className="flex items-center gap-2">
        <LineChart className="size-5 text-emerald-500" />
        <h2 className="text-lg font-bold text-gray-900 dark:text-white">Proyección</h2>
      </div>

      {/* Horizonte */}
      <div className="flex gap-1.5">
        {RANGES.map((option) => (
          <button
            key={option.days}
            type="button"
            onClick={() => setRange(option.days)}
            className={`flex-1 h-8 rounded-lg text-[11px] font-medium transition-colors ${
              range === option.days
                ? "bg-emerald-600 text-white"
                : "bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-300"
            }`}
          >
            {option.label}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="space-y-2">
          <div className="h-32 animate-pulse rounded-2xl bg-gray-100 dark:bg-gray-800" />
          <div className="h-16 animate-pulse rounded-xl bg-gray-100 dark:bg-gray-800" />
          <div className="h-16 animate-pulse rounded-xl bg-gray-100 dark:bg-gray-800" />
        </div>
      ) : !data ? null : (
        <>
          {/* Un solo número: el dinero disponible hoy */}
          <Card
            className={`border-0 rounded-2xl ${
              firstNegative
                ? "bg-red-50 dark:bg-red-950/30"
                : "bg-emerald-50 dark:bg-emerald-950/20"
            }`}
          >
            <CardContent className="p-4">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">
                Disponible hoy
              </p>
              <p
                className={`mt-1 text-3xl font-bold tracking-tight ${
                  firstNegative
                    ? "text-red-600 dark:text-red-400"
                    : "text-emerald-700 dark:text-emerald-300"
                }`}
              >
                {formatCurrency(data.startBalance)}
              </p>

              {firstNegative ? (
                <p className="mt-2 flex items-start gap-1.5 text-xs font-medium text-red-600 dark:text-red-400">
                  <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                  <span>
                    Primer día en negativo: {formatProjectionDay(firstNegative.date)}
                  </span>
                </p>
              ) : (
                <p className="mt-2 text-xs font-medium text-emerald-700 dark:text-emerald-300">
                  No queda en negativo en los próximos {range} días.
                </p>
              )}

              <p className="mt-2 text-[10px] leading-snug text-gray-400 dark:text-gray-500">
                Suma cuentas y bolsillos disponibles. Lo marcado como «excluir de
                disponible» no suma.
              </p>
            </CardContent>
          </Card>

          {/* Un renglón por fecha con movimiento */}
          {timeline.length === 0 ? (
            <div className="rounded-2xl border border-gray-100 dark:border-gray-700/50 p-6 text-center">
              <CalendarDays className="size-8 mx-auto text-gray-300 dark:text-gray-600 mb-2" />
              <p className="text-sm font-medium text-gray-600 dark:text-gray-300">
                Sin movimientos en los próximos {range} días
              </p>
              <p className="mt-1 text-[11px] text-gray-400">
                Cuando registres pagos recurrentes, cuotas o ingresos programados
                aparecerán aquí.
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              <p className="px-1 text-[11px] font-semibold uppercase tracking-wider text-gray-400">
                Movimientos programados
              </p>
              {timeline.map((entry) => {
                const single = entry.events.length === 1;
                return (
                  <div
                    key={entry.date}
                    className={`rounded-xl border p-3 ${
                      entry.negative
                        ? "border-red-200 bg-red-50 dark:border-red-900/50 dark:bg-red-950/20"
                        : "border-gray-100 bg-white dark:border-gray-700/50 dark:bg-gray-900/40"
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <span className="w-12 shrink-0 pt-0.5 text-xs font-semibold text-gray-500 dark:text-gray-400">
                        {formatProjectionDay(entry.date)}
                      </span>
                      <div className="min-w-0 flex-1">
                        {single ? (
                          <div className="flex items-baseline justify-between gap-2">
                            <p className="min-w-0 truncate text-sm font-medium text-gray-900 dark:text-white">
                              {entry.events[0].description}
                            </p>
                            <span
                              className={`shrink-0 text-sm font-bold ${
                                eventDelta(entry.events[0]) >= 0
                                  ? "text-emerald-600 dark:text-emerald-400"
                                  : "text-rose-600 dark:text-rose-400"
                              }`}
                            >
                              {signed(eventDelta(entry.events[0]))}
                            </span>
                          </div>
                        ) : (
                          <>
                            <div className="flex items-baseline justify-between gap-2">
                              <p className="text-sm font-medium text-gray-900 dark:text-white">
                                {entry.events.length} movimientos
                              </p>
                              <span
                                className={`shrink-0 text-sm font-bold ${
                                  entry.net >= 0
                                    ? "text-emerald-600 dark:text-emerald-400"
                                    : "text-rose-600 dark:text-rose-400"
                                }`}
                              >
                                {signed(entry.net)}
                              </span>
                            </div>
                            <div className="mt-1 space-y-0.5 border-l-2 border-gray-200 pl-2 dark:border-gray-700">
                              {entry.events.map((event, index) => (
                                <div
                                  key={`${entry.date}-${index}`}
                                  className="flex items-baseline justify-between gap-2 text-xs text-gray-500 dark:text-gray-400"
                                >
                                  <span className="min-w-0 truncate">
                                    {event.description}
                                  </span>
                                  <span
                                    className={`shrink-0 ${
                                      eventDelta(event) >= 0
                                        ? "text-emerald-600 dark:text-emerald-400"
                                        : "text-rose-600 dark:text-rose-400"
                                    }`}
                                  >
                                    {signed(eventDelta(event))}
                                  </span>
                                </div>
                              ))}
                            </div>
                          </>
                        )}

                        <p
                          className={`mt-1 text-[11px] ${
                            entry.negative
                              ? "font-medium text-red-600 dark:text-red-400"
                              : "text-gray-500 dark:text-gray-400"
                          }`}
                        >
                          {entry.negative ? "Quedas en negativo: " : "Quedas en "}
                          <span
                            className={`font-semibold ${
                              entry.negative
                                ? "text-red-700 dark:text-red-300"
                                : "text-gray-900 dark:text-white"
                            }`}
                          >
                            {formatCurrency(entry.balance)}
                          </span>
                        </p>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <p className="px-1 text-[10px] leading-snug text-gray-400 dark:text-gray-500">
            Solo se mueven ingresos y gastos reales. Las transferencias entre
            cuentas propias, aportes a bolsillos y traslados a CDT no cambian el
            total; si van a una cuenta marcada como «excluir de disponible», sí
            se restan.
          </p>
        </>
      )}
    </div>
  );
}
