import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { syncSavingsBudget } from "@/lib/savings-budget-sync";

const authState = vi.hoisted(() => ({ userId: "" }));

vi.mock("next-auth", () => ({
  getServerSession: vi.fn(async () =>
    authState.userId ? { user: { id: authState.userId } } : null
  ),
}));

import { POST as createCdt } from "@/app/api/cdts/route";
import { GET as listBudgets } from "@/app/api/budgets/route";
import { GET as getSpendingIncome } from "@/app/api/budgets/spending-income/route";
import { GET as listSavings } from "@/app/api/savings/route";

const TEST_EMAIL = "bugfix-cdt-goal-test@quid.local";
let userId = "";
let goalId = "";
let accountId = "";

async function cleanup() {
  const user = await db.user.findUnique({
    where: { email: TEST_EMAIL },
    select: { id: true },
  });
  if (!user) return;
  await db.cDT.deleteMany({ where: { userId: user.id } });
  await db.transaction.deleteMany({ where: { userId: user.id } });
  await db.savingsGoal.deleteMany({ where: { userId: user.id } });
  await db.budget.deleteMany({ where: { userId: user.id } });
  await db.account.deleteMany({ where: { userId: user.id } });
  await db.user.delete({ where: { id: user.id } });
}

function isoDaysFromNow(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return date.toISOString().slice(0, 10);
}

beforeAll(async () => {
  await cleanup();
  const user = await db.user.create({
    data: {
      email: TEST_EMAIL,
      name: "CDT Goal Test",
      password: "no-usar-en-produccion",
    },
  });
  userId = user.id;
  authState.userId = userId;

  const goal = await db.savingsGoal.create({
    data: {
      userId,
      name: "Meta con CDT",
      targetAmount: 1_200_000,
      currentAmount: 0,
    },
  });
  goalId = goal.id;

  const account = await db.account.create({
    data: { userId, name: "Cuenta Prueba", type: "bank", balance: 1_500_000 },
  });
  accountId = account.id;
});

afterAll(async () => {
  await cleanup();
  await db.$disconnect();
});

describe("CDT vinculado a una meta", () => {
  it("al crear el CDT sincroniza la meta aunque no haya aportes manuales", async () => {
    const response = await createCdt(
      new Request("http://localhost/api/cdts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          bank: "Banco Prueba",
          amount: 1_000_000,
          effectiveRate: 10,
          startDate: isoDaysFromNow(0),
          endDate: isoDaysFromNow(180),
          termDays: 180,
          goalId,
        }),
      })
    );

    expect(response.status).toBe(201);
    const body = await response.json();
    expect(body.goalId).toBe(goalId);
    expect(Number(body.goal.currentAmount)).toBe(1_000_000);

    const goal = await db.savingsGoal.findUnique({ where: { id: goalId } });
    expect(Number(goal!.currentAmount)).toBe(1_000_000);

    const budget = await db.budget.findFirst({
      where: { userId, category: "Ahorros", subCategory: "Meta con CDT" },
    });
    expect(budget).toBeTruthy();
    expect(Number(budget!.spent)).toBe(0);
  });

  it("el presupuesto Ahorros del período solo cuenta aportes del período", async () => {
    const oldDate = new Date();
    oldDate.setMonth(oldDate.getMonth() - 2);
    const today = new Date();

    await db.savingsContribution.createMany({
      data: [
        { goalId, amount: 500_000, date: oldDate, description: "Aporte viejo" },
        { goalId, amount: 100_000, date: today, description: "Aporte del mes" },
        {
          goalId,
          amount: 200_000,
          date: today,
          description: "Saldo cuenta vinculada",
        },
      ],
    });

    await syncSavingsBudget(userId);

    // Saldo de la meta: CDT activo + aportes manuales reales (sin la foto).
    const goal = await db.savingsGoal.findUnique({ where: { id: goalId } });
    expect(Number(goal!.currentAmount)).toBe(1_600_000);

    // Gasto del presupuesto: solo el aporte de este período.
    const budget = await db.budget.findFirst({
      where: { userId, category: "Ahorros", subCategory: "Meta con CDT" },
    });
    expect(Number(budget!.amount)).toBe(1_200_000);
    expect(Number(budget!.spent)).toBe(100_000);
  });

  it("Inicio y Cuentas leen ingresos/gastos reales y Ahorros refresca al listar presupuestos", async () => {
    const today = new Date();
    await db.transaction.createMany({
      data: [
        {
          userId,
          accountId,
          type: "income",
          amount: 1_500_000,
          description: "Ingreso manual",
          category: "Salario",
          date: today,
        },
        {
          userId,
          accountId,
          type: "expense",
          amount: 200_000,
          description: "Mercado",
          category: "Alimentación",
          date: today,
        },
      ],
    });

    const flowsResponse = await getSpendingIncome(
      new NextRequest("http://localhost/api/budgets/spending-income?periodOffset=0")
    );
    expect(flowsResponse.status).toBe(200);
    const flows = await flowsResponse.json();
    expect(flows.totalIncome).toBe(1_500_000);
    // Gasto real: 200.000 de mercado + 100.000 del aporte del período sin
    // cuenta de origen (antes el gráfico lo ignoraba y solo veía 200.000).
    expect(flows.totalExpense).toBe(300_000);
    const savingsRow = flows.categoryBreakdown.find(
      (row: { type: string; category: string }) =>
        row.type === "expense" && row.category === "Ahorros"
    );
    expect(savingsRow).toBeTruthy();
    expect(Number(savingsRow.amount)).toBe(100_000);

    // /api/budgets refresca el presupuesto de Ahorros antes de responder: el
    // gasto no queda con el saldo completo de la meta.
    const budgetsResponse = await listBudgets();
    expect(budgetsResponse.status).toBe(200);
    const budgets = await budgetsResponse.json();
    const savingsBudget = budgets.find(
      (b: { category: string; subCategory: string | null }) =>
        b.category === "Ahorros" && b.subCategory === "Meta con CDT"
    );
    expect(Number(savingsBudget.spent)).toBe(100_000);
  });

  it("listar metas refresca el saldo aunque haya quedado en 0", async () => {
    await db.savingsGoal.update({
      where: { id: goalId },
      data: { currentAmount: 0 },
    });
    const response = await listSavings();
    expect(response.status).toBe(200);
    const goals = await response.json();
    const goal = goals.find((g: { id: string }) => g.id === goalId);
    expect(Number(goal.currentAmount)).toBe(1_600_000);
  });
});
