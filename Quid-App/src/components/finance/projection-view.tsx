"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { apiFetch, formatCurrency } from "@/lib/api";
import { toast } from "sonner";
import {
  LineChart,
  TrendingDown,
  TrendingUp,
  AlertTriangle,
  Loader2,
  CalendarDays,
  Wallet,
  PiggyBank,
  Lock,
} from "lucide-react";

/**
 * F-41 · Proyección del saldo.
 *
 * No muestra un número solo: muestra **cuándo** el saldo se pone más
 * ajustado, que es la pregunta real ("¿me alcanza para el 15?").
 *
 * F-65 · La proyección es por cuenta y bolsillo. El número principal es el
 * dinero DISPONIBLE (cuentas y bolsillos disponibles), y cada pago sale de la
 * cuenta o bolsillo que tiene asignado. Lo apartado se proyecta aparte, con
 * sus propios pagos.
 */

type ProjectionEvent = {
  date: string;
  amount: number;
  type: string;
  description: string;
  bucketName?: string;
};

type ProjectionDay = {
  date: string;
  balance: number;
  events: ProjectionEvent[];
};

type BucketSummary = {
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

type BucketSeries = {
  startBalance: number;
  endBalance: number;
  lowest: ProjectionDay | null;
  daysInRed: number;
  days: ProjectionDay[];
};

type ProjectionResponse = {
  startBalance: number;
  endBalance: number;
  lowest: ProjectionDay | null;
  daysInRed: number;
  totalIn: number;
  totalOut: number;
  days: ProjectionDay[];
  apartado: BucketSeries;
  total: BucketSeries;
  buckets: BucketSummary[];
  accountsConsidered: number;
  apartadoBuckets: number;
  paymentsInWindow: number;
};

const RANGES = [
  { days: 30, label: "30 días" },
  { days: 60, label: "60 días" },
  { days: 90, label: "90 días" },
];

function formatDay(iso: string): string {
  return new Date(`${iso}T12:00:00`).toLocaleDateString("es-CO", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "America/Bogota",
  });
}

function bucketTitle(bucket: BucketSummary): string {
  if (bucket.kind === "pocket" && bucket.parentName) {
    return `${bucket.name} · ${bucket.parentName}`;
  }
  return bucket.name;
}

export function ProjectionView() {
  const [range, setRange] = useState(60);
  const [data, setData] = useState<ProjectionResponse | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async (days: number) => {
    setLoading(true);
    try {
      const res = await apiFetch<ProjectionResponse>(`/api/finance/projection?days=${days}`);
      setData(res);
    } catch {
      toast.error("No se pudo calcular la proyección");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load(range);
  }, [range, load]);

  // F-65 · Días con movimiento: se listan TODOS los movimientos (disponibles y
  // apartados), mostrando aparte el saldo disponible y el apartado de cada día.
  const movementDays = useMemo(() => {
    if (!data) return [];
    const availableByDate = new Map(data.days.map((day) => [day.date, day]));
    const apartadoByDate = new Map((data.apartado?.days ?? []).map((day) => [day.date, day]));
    const totalDays = data.total?.days ?? data.days;
    return totalDays
      .filter((day) => day.events.length > 0)
      .map((day) => ({
        date: day.date,
        events: day.events,
        availableBalance: availableByDate.get(day.date)?.balance ?? 0,
        apartadoBalance: apartadoByDate.get(day.date)?.balance ?? 0,
      }));
  }, [data]);

  const hasApartado = (data?.apartadoBuckets ?? 0) > 0;
  const lowestIsLow = data?.lowest ? data.lowest.balance < 0 : false;
  const apartadoLowestIsLow = data?.apartado?.lowest ? data.apartado.lowest.balance < 0 : false;

  const availableBuckets = (data?.buckets ?? []).filter((bucket) => bucket.available);
  const apartadoBuckets = (data?.buckets ?? []).filter((bucket) => !bucket.available);

  return (
    <div className="p-4 space-y-4 pb-safe">
      <div className="flex items-center gap-2">
        <LineChart className="size-5 text-emerald-500" />
        <h2 className="text-lg font-bold text-gray-900 dark:text-white">Proyección</h2>
      </div>

      {/* Rango */}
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
          <div className="h-28 animate-pulse rounded-2xl bg-gray-100 dark:bg-gray-800" />
          <div className="h-20 animate-pulse rounded-2xl bg-gray-100 dark:bg-gray-800" />
        </div>
      ) : !data ? null : (
        <>
          {/* El punto más ajustado — dinero DISPONIBLE */}
          <Card
            className={`border-0 rounded-2xl ${
              lowestIsLow ? "bg-red-50 dark:bg-red-950/30" : "bg-emerald-50 dark:bg-emerald-950/20"
            }`}
          >
            <CardContent className="p-4">
              <div className="flex items-center gap-1.5 mb-1">
                {lowestIsLow ? (
                  <AlertTriangle className="size-3.5 text-red-600 dark:text-red-400" />
                ) : (
                  <TrendingDown className="size-3.5 text-emerald-600 dark:text-emerald-400" />
                )}
                <p className="text-[11px] font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">
                  Tu punto más ajustado · disponible
                </p>
              </div>
              <p
                className={`text-2xl font-bold ${
                  lowestIsLow ? "text-red-600 dark:text-red-400" : "text-emerald-700 dark:text-emerald-300"
                }`}
              >
                {data.lowest ? formatCurrency(data.lowest.balance) : "—"}
              </p>
              <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-0.5">
                {data.lowest ? formatDay(data.lowest.date) : ""}
                {lowestIsLow
                  ? ` · ${data.daysInRed} día${data.daysInRed === 1 ? "" : "s"} en negativo`
                  : " · nunca queda en negativo"}
              </p>
              <p className="text-[10px] text-gray-400 dark:text-gray-500 mt-1">
                Cuentas y bolsillos disponibles. Cada pago sale de la cuenta o bolsillo que lo paga.
              </p>
            </CardContent>
          </Card>

          {/* Resumen — disponible */}
          <div className="grid grid-cols-3 gap-2">
            <div className="rounded-xl border border-gray-100 dark:border-gray-700/50 p-2 text-center">
              <p className="text-[10px] uppercase tracking-wider text-gray-400">Disponible hoy</p>
              <p className="text-xs font-bold text-gray-900 dark:text-white mt-0.5">
                {formatCurrency(data.startBalance)}
              </p>
            </div>
            <div className="rounded-xl border border-gray-100 dark:border-gray-700/50 p-2 text-center">
              <p className="text-[10px] uppercase tracking-wider text-gray-400 flex items-center justify-center gap-0.5">
                <TrendingUp className="size-2.5" /> Entra
              </p>
              <p className="text-xs font-bold text-emerald-600 dark:text-emerald-400 mt-0.5">
                {formatCurrency(data.totalIn)}
              </p>
            </div>
            <div className="rounded-xl border border-gray-100 dark:border-gray-700/50 p-2 text-center">
              <p className="text-[10px] uppercase tracking-wider text-gray-400 flex items-center justify-center gap-0.5">
                <TrendingDown className="size-2.5" /> Sale
              </p>
              <p className="text-xs font-bold text-red-600 dark:text-red-400 mt-0.5">
                {formatCurrency(data.totalOut)}
              </p>
            </div>
          </div>

          {/* Apartado — se proyecta aparte, con sus propios pagos */}
          {hasApartado && (
            <div
              className={`rounded-xl border p-2.5 text-[11px] ${
                apartadoLowestIsLow
                  ? "border-red-200 bg-red-50 dark:border-red-900/50 dark:bg-red-950/20"
                  : "border-gray-100 dark:border-gray-700/50"
              }`}
            >
              <div className="flex items-center gap-1.5 text-gray-500 dark:text-gray-400">
                <Lock className="size-3" />
                <span className="font-semibold uppercase tracking-wider text-[10px]">Apartado</span>
              </div>
              <p className="mt-1 text-gray-700 dark:text-gray-200">
                Hoy {formatCurrency(data.apartado.startBalance)} → al final{" "}
                {formatCurrency(data.apartado.endBalance)}
              </p>
              {data.apartado.lowest && (
                <p className={apartadoLowestIsLow ? "text-red-600 dark:text-red-400" : "text-gray-500"}>
                  Mínimo {formatCurrency(data.apartado.lowest.balance)} · {formatDay(data.apartado.lowest.date)}
                </p>
              )}
              <p className="text-[10px] text-gray-400 mt-0.5">
                Pagado desde cuentas y bolsillos apartados. No toca lo disponible.
              </p>
            </div>
          )}

          {/* Cuentas y bolsillos */}
          {data.buckets.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-gray-400 px-1">
                Cuentas y bolsillos
              </p>
              <div className="space-y-1.5">
                {[...availableBuckets, ...apartadoBuckets].map((bucket) => {
                  const low = bucket.lowest;
                  const goesNegative = low !== null && low.balance < 0;
                  return (
                    <div
                      key={bucket.id}
                      className={`rounded-xl border p-2.5 ${
                        goesNegative
                          ? "border-red-200 bg-red-50 dark:border-red-900/50 dark:bg-red-950/20"
                          : "border-gray-100 dark:border-gray-700/50"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          {bucket.kind === "pocket" ? (
                            <PiggyBank className="size-3.5 text-gray-400 shrink-0" />
                          ) : bucket.kind === "unassigned" ? (
                            <AlertTriangle className="size-3.5 text-amber-500 shrink-0" />
                          ) : (
                            <Wallet className="size-3.5 text-gray-400 shrink-0" />
                          )}
                          <span className="text-xs font-medium text-gray-800 dark:text-gray-100 truncate">
                            {bucketTitle(bucket)}
                          </span>
                          {!bucket.available && (
                            <span className="text-[9px] uppercase tracking-wide text-gray-400 bg-gray-100 dark:bg-gray-800 rounded px-1 py-0.5 shrink-0">
                              apartado
                            </span>
                          )}
                        </div>
                        <span className="text-xs font-semibold text-gray-900 dark:text-white shrink-0">
                          {formatCurrency(bucket.startBalance)}
                        </span>
                      </div>
                      {low !== null && (
                        <div className="flex items-center justify-between text-[10px] text-gray-500 dark:text-gray-400 mt-0.5 pl-5">
                          <span>
                            {bucket.eventCount > 0
                              ? `${bucket.eventCount} movimiento${bucket.eventCount === 1 ? "" : "s"}`
                              : "Sin movimientos"}
                          </span>
                          <span className={goesNegative ? "text-red-600 dark:text-red-400 font-medium" : ""}>
                            mín {formatCurrency(low.balance)} · {formatDay(low.date)}
                          </span>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Días con movimiento */}
          {movementDays.length === 0 ? (
            <div className="rounded-2xl border border-gray-100 dark:border-gray-700/50 p-6 text-center">
              <CalendarDays className="size-8 mx-auto text-gray-300 dark:text-gray-600 mb-2" />
              <p className="text-sm font-medium text-gray-600 dark:text-gray-300">
                Sin pagos programados
              </p>
              <p className="text-[11px] text-gray-400 mt-1">
                Cuando registres pagos recurrentes o nómina, aparecerán aquí con el saldo de cada día.
              </p>
            </div>
          ) : (
            <div className="space-y-1.5">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-gray-400 px-1">
                Días con movimiento
              </p>
              {movementDays.map((day) => (
                <div
                  key={day.date}
                  className={`rounded-xl border p-2.5 ${
                    day.availableBalance < 0
                      ? "border-red-200 bg-red-50 dark:border-red-900/50 dark:bg-red-950/20"
                      : "border-gray-100 dark:border-gray-700/50"
                  }`}
                >
                  <div className="flex items-center justify-between mb-1 gap-2">
                    <p className="text-[11px] font-medium text-gray-700 dark:text-gray-200">
                      {formatDay(day.date)}
                    </p>
                    <div className="text-right">
                      <p
                        className={`text-[11px] font-bold ${
                          day.availableBalance < 0
                            ? "text-red-600 dark:text-red-400"
                            : "text-gray-900 dark:text-white"
                        }`}
                      >
                        {formatCurrency(day.availableBalance)}
                      </p>
                      {hasApartado && (
                        <p className="text-[9px] text-gray-400">
                          apartado {formatCurrency(day.apartadoBalance)}
                        </p>
                      )}
                    </div>
                  </div>
                  {day.events.map((event, index) => (
                    <div
                      key={`${day.date}-${index}`}
                      className="flex items-center justify-between gap-2 text-[10px] text-gray-500 dark:text-gray-400"
                    >
                      <span className="truncate">
                        {event.description}
                        {event.bucketName && (
                          <span className="text-gray-400"> · {event.bucketName}</span>
                        )}
                      </span>
                      <span
                        className={`shrink-0 ${
                          event.type === "income" ? "text-emerald-600" : ""
                        }`}
                      >
                        {event.type === "income" ? "+" : "−"}
                        {formatCurrency(event.amount)}
                      </span>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
