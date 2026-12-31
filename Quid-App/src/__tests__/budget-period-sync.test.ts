import { afterAll, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { getColombiaNow, toColombiaDateString } from "@/lib/api";
import { getBudgetPeriod } from "@/lib/holidays";

const authState = vi.hoisted(() => ({ userId: "" }));

vi.mock("next-auth", () => ({
  getServerSession: vi.fn(async () =>
    authState.userId ? { user: { id: authState.userId } } : null
  ),
}));

import { GET as getBudgets } from "@/app/api/budgets/route";
import { GET as getSpendingIncome } from "@/app/api/budgets/spending-income/route";
import { POST as createTransaction } from "@/app/api/transactions/route";

const TEST_EMAIL = "bugfix-budget-period@quid.local";

async function cleanupEmail(email: string) {
  const user = await db.user.findUnique({ where: { email }, select: { id: true } });
  if (!user) return;
  await db.transaction.deleteMany({ where: { userId: user.id } });
  await db.budget.deleteMany({ where: { userId: user.id } });
  await db.subAccount.deleteMany({ where: { account: { userId: user.id } } });
  await db.account.deleteMany({ where: { userId: user.id } });
  await db.userSettings.deleteMany({ where: { userId: user.id } });
  await db.user.delete({ where: { id: user.id } });
}

async function postTransaction(body: Record<string, unknown>) {
  const response = await createTransaction(
    new NextRequest("http://localhost/api/transactions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })
  );
  return { response, data: await response.json() };
}

describe("F-70b · presupuestos y KPI usan el mismo período", () => {
  it("recalcula al cambiar el período y no deja que un gasto de otro período ensucie el spent", async () => {
    await cleanupEmail(TEST_EMAIL);
    const user = await db.user.create({
      data: { email: TEST_EMAIL, name: "Budget Period Test", password: "no-usar-en-produccion" },
    });
    authState.userId = user.id;
    try {
      const settings = {
        budgetCutoffDay: 1,
        budgetCutoffDay2: 16,
        budgetCycleMode: "monthly",
        respectHolidays: true,
      };
      await db.userSettings.create({ data: { userId: user.id, ...settings } });
      const account = await db.account.create({
        data: { userId: user.id, name: "Cuenta", type: "checking", balance: 500_000 },
      });

      const now = getColombiaNow();
      const { start: periodStart } = getBudgetPeriod(settings, now);
      const previousDay = new Date(periodStart.getTime() - 24 * 60 * 60 * 1000);
      const currentDay = new Date(periodStart.getTime());
      const previousDateStr = toColombiaDateString(previousDay);
      const currentDateStr = toColombiaDateString(currentDay);

      // Presupuesto con `spent` viejo (incluía el período anterior) y
      // lastResetDate anterior al inicio del período vigente.
      await db.budget.create({
        data: {
          userId: user.id,
          type: "expense",
          category: "Ocio",
          amount: 100_000,
          spent: 50_000,
          lastResetDate: new Date(periodStart.getTime() - 10 * 24 * 60 * 60 * 1000),
        },
      });

      // Movimiento del período anterior (no debe contar en el período actual).
      await db.transaction.create({
        data: {
          userId: user.id,
          accountId: account.id,
          type: "expense",
          amount: 30_000,
          description: "Gasto período anterior",
          category: "Ocio",
          date: new Date(previousDay.getTime() + 12 * 60 * 60 * 1000),
        },
      });
      // Movimiento del período actual.
      await db.transaction.create({
        data: {
          userId: user.id,
          accountId: account.id,
          type: "expense",
          amount: 20_000,
          description: "Gasto período actual",
          category: "Ocio",
          date: new Date(currentDay.getTime() + 12 * 60 * 60 * 1000),
        },
      });

      const budgetsResponse = await getBudgets();
      expect(budgetsResponse.status).toBe(200);
      let budgets = await budgetsResponse.json();
      let ocio = budgets.find((b: { category: string }) => b.category === "Ocio");
      expect(Number(ocio.spent)).toBe(20_000);
      expect(new Date(ocio.lastResetDate).getTime()).toBeGreaterThanOrEqual(periodStart.getTime());

      // Un gasto con fecha del período anterior, creado ahora, no debe sumar al spent.
      const oldPost = await postTransaction({
        type: "expense",
        amount: 7_000,
        description: "Backdated período anterior",
        accountId: account.id,
        category: "Ocio",
        date: previousDateStr,
      });
      expect(oldPost.response.status).toBe(201);
      budgets = await (await getBudgets()).json();
      ocio = budgets.find((b: { category: string }) => b.category === "Ocio");
      expect(Number(ocio.spent)).toBe(20_000);

      // Un gasto del período actual sí suma, y ambos endpoints coinciden.
      const currentPost = await postTransaction({
        type: "expense",
        amount: 5_000,
        description: "Gasto de hoy",
        accountId: account.id,
        category: "Ocio",
        date: currentDateStr,
      });
      expect(currentPost.response.status).toBe(201);

      budgets = await (await getBudgets()).json();
      ocio = budgets.find((b: { category: string }) => b.category === "Ocio");
      expect(Number(ocio.spent)).toBe(25_000);

      const flowsResponse = await getSpendingIncome(
        new NextRequest("http://localhost/api/budgets/spending-income?periodOffset=0")
      );
      expect(flowsResponse.status).toBe(200);
      const flows = await flowsResponse.json();
      expect(flows.totalExpense).toBe(25_000);
    } finally {
      await cleanupEmail(TEST_EMAIL);
    }
  });
});

afterAll(async () => {
  await cleanupEmail(TEST_EMAIL);
  await db.$disconnect();
});
