import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { db } from "@/lib/db";
import { toNumber } from "@/lib/decimal-serializer";
import {
  buildAccountProjection,
  buildProjectionBuckets,
  fromDateKey,
  installmentEvents,
  toBusinessDateKey,
  toDateKey,
  type ProjectionEvent,
} from "@/lib/finance/projection";

/**
 * F-41 · Proyección del saldo día a día.
 *
 * Parte de lo disponible HOY y aplica los pagos programados que ya existen.
 * No inventa ingresos futuros: si la nómina está registrada como recurrente,
 * entra; si no, no aparece.
 *
 * F-65 · La proyección es por cuenta y bolsillo: cada pago sale de la cuenta o
 * bolsillo que tiene asignado, y el dinero de los bolsillos disponibles entra
 * en el total. Antes se sumaban solo las cuentas principales y se restaba todo
 * de ahí, como si todo se pagara desde la cuenta principal.
 *
 * Es una proyección, no una promesa: se recalcula con cada consulta.
 */

const DEFAULT_DAYS = 60;
const MAX_DAYS = 120;

export async function GET(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ error: "No autorizado" }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const requested = Number(searchParams.get("days")) || DEFAULT_DAYS;
    const days = Math.max(1, Math.min(requested, MAX_DAYS));

    // Cuentas con sus bolsillos. Las tarjetas de crédito no entran: son deuda,
    // no dinero. La marca de "apartado" se respeta en cuenta y en bolsillo.
    const accounts = await db.account.findMany({
      where: { userId: session.user.id },
      select: {
        id: true,
        name: true,
        type: true,
        balance: true,
        excludeFromAvailable: true,
        subAccounts: {
          select: {
            id: true,
            name: true,
            balance: true,
            excludeFromAvailable: true,
          },
        },
      },
    });

    const buckets = buildProjectionBuckets(accounts);

    const today = new Date();
    const from = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    const fromKey = toDateKey(from);
    const lastDay = new Date(from.getTime());
    lastDay.setDate(lastDay.getDate() + days - 1);
    const lastKey = toDateKey(lastDay);
    // Margen de un día para incluir tanto fechas guardadas a medianoche UTC
    // (00:00Z) como a medianoche de Colombia (05:00Z). El filtro real se hace
    // por día de negocio, no por instante.
    const queryFrom = new Date(from.getTime() - 24 * 60 * 60 * 1000);
    const queryTo = new Date(lastDay.getTime() + 2 * 24 * 60 * 60 * 1000);

    // Pagos programados dentro de la ventana, con la cuenta/bolsillo que paga.
    const payments = await db.recurringPayment.findMany({
      where: {
        userId: session.user.id,
        status: "pending",
        scheduledDate: { gte: queryFrom, lte: queryTo },
      },
      select: {
        id: true,
        description: true,
        amount: true,
        type: true,
        scheduledDate: true,
        accountId: true,
        subAccountId: true,
        destinationAccountId: true,
        destinationSubAccountId: true,
      },
      orderBy: { scheduledDate: "asc" },
    });

    const events: ProjectionEvent[] = payments
      .map((payment) => ({
        date: toBusinessDateKey(payment.scheduledDate),
        amount: toNumber(payment.amount),
        type: payment.type,
        description: payment.description,
        accountId: payment.accountId,
        subAccountId: payment.subAccountId,
        destinationAccountId: payment.destinationAccountId,
        destinationSubAccountId: payment.destinationSubAccountId,
      }))
      // El día de negocio debe caer dentro de los `days` pedidos.
      .filter((event) => event.date >= fromKey && event.date <= lastKey);

    // F-59 · Cuotas de deuda: sin esto el saldo proyectado salía inflado,
    // porque la cuota del crédito o de la tarjeta no se descontaba.
    // F-65 · Con la cuenta/bolsillo que paga cada cuota.
    const installments = await db.installment.findMany({
      where: {
        debt: { userId: session.user.id },
        isPaid: false,
        nextPaymentDate: { lte: queryTo },
      },
      select: {
        id: true,
        description: true,
        totalAmount: true,
        installmentAmount: true,
        interestAmount: true,
        otherChargesAmount: true,
        currentInstallment: true,
        totalInstallments: true,
        nextPaymentDate: true,
        isPaid: true,
        accountId: true,
        subAccountId: true,
        debt: { select: { name: true, accountId: true, subAccountId: true } },
      },
    });

    const debtEvents = installmentEvents(
      installments.map((row) => ({
        id: row.id,
        description: row.description,
        debtName: row.debt.name,
        totalAmount: toNumber(row.totalAmount),
        installmentAmount: toNumber(row.installmentAmount),
        interestAmount: row.interestAmount ? toNumber(row.interestAmount) : null,
        otherChargesAmount: row.otherChargesAmount ? toNumber(row.otherChargesAmount) : null,
        currentInstallment: row.currentInstallment,
        totalInstallments: row.totalInstallments,
        // Normaliza a la fecha de negocio local antes de generar el calendario
        // de cuotas (mismo criterio que los recurrentes).
        nextPaymentDate: fromDateKey(toBusinessDateKey(row.nextPaymentDate)),
        isPaid: row.isPaid,
        accountId: row.accountId,
        subAccountId: row.subAccountId,
        debtAccountId: row.debt.accountId,
        debtSubAccountId: row.debt.subAccountId,
      })),
      from,
      lastDay
    );

    // Tarjetas de crédito sin cuotas: se usa el pago mensual declarado, si hay.
    const cardDebts = await db.debt.findMany({
      where: {
        userId: session.user.id,
        type: "credit_card",
        paymentDate: { not: null },
        monthlyPayment: { not: null },
      },
      select: {
        id: true,
        name: true,
        paymentDate: true,
        monthlyPayment: true,
        currentBalance: true,
        accountId: true,
        subAccountId: true,
      },
    });

    // Solo cuentan para suprimir el pago mensual alternativo las deudas que
    // realmente tienen alguna cuota dentro de la ventana pedida.
    const debtsWithInstallments = new Set(
      installments
        .filter((row) => toBusinessDateKey(row.nextPaymentDate) <= lastKey)
        .map((row) => row.debt.name)
    );
    const cardEvents: ProjectionEvent[] = [];
    for (const card of cardDebts) {
      const amount = toNumber(card.monthlyPayment ?? 0);
      if (amount <= 0) continue;
      if (debtsWithInstallments.has(card.name)) continue;
      const cursor = new Date(from.getTime());
      while (toDateKey(cursor) <= lastKey) {
        if (cursor.getDate() === card.paymentDate) {
          cardEvents.push({
            date: toDateKey(cursor),
            amount,
            type: "expense",
            description: `Pago tarjeta · ${card.name}`,
            accountId: card.accountId,
            subAccountId: card.subAccountId,
          });
        }
        cursor.setDate(cursor.getDate() + 1);
      }
    }

    events.push(...debtEvents, ...cardEvents);

    const projection = buildAccountProjection(buckets, events, from, days);

    return NextResponse.json({
      // Resumen principal: dinero DISPONIBLE (cuentas y bolsillos disponibles).
      startBalance: projection.available.startBalance,
      endBalance: projection.available.endBalance,
      lowest: projection.available.lowest,
      daysInRed: projection.available.daysInRed,
      totalIn: projection.available.totalIn,
      totalOut: projection.available.totalOut,
      days: projection.available.days,
      // F-65 · lo apartado y el total, cada uno con sus propios pagos.
      apartado: {
        startBalance: projection.apartado.startBalance,
        endBalance: projection.apartado.endBalance,
        lowest: projection.apartado.lowest,
        daysInRed: projection.apartado.daysInRed,
        totalIn: projection.apartado.totalIn,
        totalOut: projection.apartado.totalOut,
        days: projection.apartado.days,
      },
      total: {
        startBalance: projection.total.startBalance,
        endBalance: projection.total.endBalance,
        lowest: projection.total.lowest,
        daysInRed: projection.total.daysInRed,
        days: projection.total.days,
      },
      buckets: projection.buckets,
      accountsConsidered: buckets.filter((bucket) => bucket.available).length,
      apartadoBuckets: buckets.filter((bucket) => !bucket.available).length,
      paymentsInWindow: payments.length,
      installmentsInWindow: debtEvents.length,
      cardPaymentsInWindow: cardEvents.length,
      horizonDays: days,
    });
  } catch (error) {
    console.error("Projection error:", error);
    return NextResponse.json({ error: "Error al proyectar" }, { status: 500 });
  }
}
