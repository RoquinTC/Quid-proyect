import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { db } from "@/lib/db";
import { toNumber } from "@/lib/decimal-serializer";
import { createAndPushNotification } from "@/lib/push";
import { recalculateBudgetsForUser } from "@/lib/finance/budget-recalculate";

/**
 * POST /api/budgets/recalculate
 *
 * Recalcula el gasto de todos los presupuestos desde las fuentes reales del
 * período vigente (transacciones del período + cuotas de tarjeta con
 * vencimiento en el período; Ahorros se sincroniza desde metas/CDT).
 * La lógica vive en `lib/finance/budget-recalculate.ts` porque también se usa
 * automáticamente al cambiar de período en GET /api/budgets.
 */
export async function POST() {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ error: "No autorizado" }, { status: 401 });
    }

    const userId = session.user.id;
    const updatedBudgets = await recalculateBudgetsForUser(userId);

    // ── Push Notifications: Budget at 90%+ ──
    try {
      const nearLimitBudgets = updatedBudgets.filter(
        (b) =>
          b.type === "expense" &&
          toNumber(b.amount) > 0 &&
          toNumber(b.spent) / toNumber(b.amount) >= 0.9
      );

      if (nearLimitBudgets.length > 0) {
        const existingNotifs = await db.appNotification.findMany({
          where: {
            userId,
            type: "budget_limit",
            read: false,
            createdAt: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) },
          },
        });

        if (existingNotifs.length === 0) {
          const names = nearLimitBudgets
            .slice(0, 2)
            .map((b) => b.category)
            .join(", ");
          await createAndPushNotification({
            userId,
            type: "budget_limit",
            title: "Presupuesto al límite",
            message: `Presupuesto al 90%+: ${names}${nearLimitBudgets.length > 2 ? ` +${nearLimitBudgets.length - 2} más` : ""}`,
            pushBody: `Presupuesto al límite: ${names}`,
            url: "/?tab=finance&sub=budgets",
          });
        }
      }
    } catch (notifError) {
      console.error("[Recalculate] Failed to send budget notification:", notifError);
    }

    return NextResponse.json(updatedBudgets);
  } catch (error) {
    console.error("Recalculate budgets error:", error);
    return NextResponse.json({ error: "Error al recalcular presupuestos" }, { status: 500 });
  }
}
