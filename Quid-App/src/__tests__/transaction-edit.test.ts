import { afterAll, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { db } from "@/lib/db";

const authState = vi.hoisted(() => ({ userId: "" }));

vi.mock("next-auth", () => ({
  getServerSession: vi.fn(async () =>
    authState.userId ? { user: { id: authState.userId } } : null
  ),
}));

import {
  GET as getTransactions,
  POST as createTransaction,
} from "@/app/api/transactions/route";
import {
  PUT as updateTransaction,
} from "@/app/api/transactions/[id]/route";
import { PUT as updateInstallment } from "@/app/api/installments/[id]/route";

const TEST_EMAIL = "bugfix-transaction-edit@quid.local";

type Setup = Awaited<ReturnType<typeof setup>>;

async function cleanupEmail(email: string) {
  const user = await db.user.findUnique({ where: { email }, select: { id: true } });
  if (!user) return;
  await db.transaction.deleteMany({ where: { userId: user.id } });
  await db.budget.deleteMany({ where: { userId: user.id } });
  await db.installment.deleteMany({ where: { debt: { userId: user.id } } });
  await db.debt.deleteMany({ where: { userId: user.id } });
  await db.subAccount.deleteMany({ where: { account: { userId: user.id } } });
  await db.account.deleteMany({ where: { userId: user.id } });
  await db.user.delete({ where: { id: user.id } });
}

async function setup() {
  await cleanupEmail(TEST_EMAIL);
  const user = await db.user.create({
    data: { email: TEST_EMAIL, name: "Transaction Edit Test", password: "no-usar-en-produccion" },
  });
  authState.userId = user.id;

  const mainA = await db.account.create({
    data: { userId: user.id, name: "Cuenta A", type: "checking", balance: 100_000 },
  });
  const mainB = await db.account.create({
    data: { userId: user.id, name: "Cuenta B", type: "savings", balance: 200_000 },
  });
  const pocketA = await db.subAccount.create({
    data: { accountId: mainA.id, name: "Bolsillo A", type: "pocket", balance: 10_000 },
  });
  const pocketB = await db.subAccount.create({
    data: { accountId: mainB.id, name: "Bolsillo B", type: "pocket", balance: 20_000 },
  });

  const budgetFood = await db.budget.create({
    data: { userId: user.id, type: "expense", category: "Comida", amount: 100_000, spent: 0 },
  });
  const budgetLeisure = await db.budget.create({
    data: { userId: user.id, type: "expense", category: "Ocio", amount: 50_000, spent: 0 },
  });
  const budgetSalary = await db.budget.create({
    data: { userId: user.id, type: "income", category: "Salario", amount: 500_000, spent: 0 },
  });
  const budgetDebt = await db.budget.create({
    data: { userId: user.id, type: "expense", category: "Deudas", amount: 100_000, spent: 0 },
  });

  return {
    userId: user.id,
    mainA: mainA.id,
    mainB: mainB.id,
    pocketA: pocketA.id,
    pocketB: pocketB.id,
    budgetFood: budgetFood.id,
    budgetLeisure: budgetLeisure.id,
    budgetSalary: budgetSalary.id,
    budgetDebt: budgetDebt.id,
  };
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

async function putTransaction(id: string, body: Record<string, unknown>) {
  const response = await updateTransaction(
    new NextRequest(`http://localhost/api/transactions/${id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) }
  );
  return { response, data: await response.json() };
}

async function balances(s: Setup) {
  const [a, b, pa, pb] = await Promise.all([
    db.account.findUnique({ where: { id: s.mainA } }),
    db.account.findUnique({ where: { id: s.mainB } }),
    db.subAccount.findUnique({ where: { id: s.pocketA } }),
    db.subAccount.findUnique({ where: { id: s.pocketB } }),
  ]);
  return {
    a: Number(a?.balance),
    b: Number(b?.balance),
    pa: Number(pa?.balance),
    pb: Number(pb?.balance),
  };
}

async function budgetSpent(id: string) {
  const budget = await db.budget.findUnique({ where: { id } });
  return Number(budget?.spent);
}

describe("F-70 · edición completa de transacciones", () => {
  it("cambia monto, nombre, fecha, categoría, subcategoría, cuenta y bolsillo; mueve saldo y presupuestos", async () => {
    const s = await setup();
    try {
      const created = await postTransaction({
        type: "expense",
        amount: 50_000,
        description: "Almuerzo",
        accountId: s.mainA,
        category: "Comida",
        subCategory: "Almuerzo",
        date: "2027-01-05",
      });
      expect(created.response.status).toBe(201);
      expect(await balances(s)).toEqual({ a: 50_000, b: 200_000, pa: 10_000, pb: 20_000 });
      expect(await budgetSpent(s.budgetFood)).toBe(50_000);

      const edited = await putTransaction(created.data.id, {
        type: "expense",
        amount: 60_000,
        description: "Mercado semanal",
        accountId: s.mainB,
        subAccountId: s.pocketB,
        category: "Ocio",
        subCategory: "Salidas",
        date: "2027-01-12",
      });
      expect(edited.response.status).toBe(200);
      expect(edited.data).toMatchObject({
        description: "Mercado semanal",
        amount: 60_000,
        accountId: s.mainB,
        subAccountId: s.pocketB,
        category: "Ocio",
        subCategory: "Salidas",
      });
      expect(new Date(edited.data.date).toISOString()).toContain("2027-01-12");

      // Cuenta A recupera su saldo; el gasto ahora sale del bolsillo B.
      expect(await balances(s)).toEqual({ a: 100_000, b: 200_000, pa: 10_000, pb: -40_000 });
      expect(await budgetSpent(s.budgetFood)).toBe(0);
      expect(await budgetSpent(s.budgetLeisure)).toBe(60_000);
    } finally {
      await cleanupEmail(TEST_EMAIL);
    }
  });

  it("convierte gasto → transferencia → ingreso y sincroniza los dos lados de la transferencia", async () => {
    const s = await setup();
    try {
      const created = await postTransaction({
        type: "expense",
        amount: 30_000,
        description: "Gasto equivocado",
        accountId: s.mainA,
        category: "Comida",
        date: "2027-01-05",
      });
      expect(created.response.status).toBe(201);
      expect(await budgetSpent(s.budgetFood)).toBe(30_000);

      // Gasto → transferencia: sale de A, entra a B, sin presupuesto.
      const asTransfer = await putTransaction(created.data.id, {
        type: "transfer",
        amount: 40_000,
        description: "Envío a B",
        accountId: s.mainA,
        subAccountId: null,
        transferToAccountId: s.mainB,
        transferToSubAccountId: null,
        date: "2027-01-08",
      });
      expect(asTransfer.response.status).toBe(200);
      expect(asTransfer.data.type).toBe("transfer");
      expect(asTransfer.data.relatedTransactionId).toBeTruthy();
      expect(asTransfer.data.category).toBeNull();
      expect(await budgetSpent(s.budgetFood)).toBe(0);
      expect(await balances(s)).toEqual({ a: 60_000, b: 240_000, pa: 10_000, pb: 20_000 });

      const counterpart = await db.transaction.findFirst({
        where: { relatedTransactionId: created.data.id },
      });
      expect(counterpart?.type).toBe("income");
      expect(counterpart?.accountId).toBe(s.mainB);
      expect(Number(counterpart?.amount)).toBe(40_000);

      // Editar la transferencia mantiene un solo par y actualiza ambos lados.
      const transferEdit = await putTransaction(created.data.id, {
        amount: 50_000,
        description: "Envío corregido",
        accountId: s.mainA,
        transferToAccountId: s.mainB,
        date: "2027-01-09",
      });
      expect(transferEdit.response.status).toBe(200);
      expect(await balances(s)).toEqual({ a: 50_000, b: 250_000, pa: 10_000, pb: 20_000 });
      const pair = await db.transaction.findMany({
        where: {
          OR: [
            { id: created.data.id },
            { relatedTransactionId: created.data.id },
          ],
        },
      });
      expect(pair).toHaveLength(2);
      expect(pair.find((tx) => tx.type === "income")?.description).toBe(
        "Transferencia recibida: Envío corregido"
      );
      expect(Number(pair.find((tx) => tx.type === "income")?.amount)).toBe(50_000);

      // Transferencia → ingreso: desaparece la contraparte y se revierte B.
      const asIncome = await putTransaction(created.data.id, {
        type: "income",
        amount: 50_000,
        description: "Ingreso corregido",
        accountId: s.mainA,
        subAccountId: null,
        category: "Salario",
        subCategory: null,
        date: "2027-01-10",
      });
      expect(asIncome.response.status).toBe(200);
      expect(asIncome.data.type).toBe("income");
      expect(asIncome.data.relatedTransactionId).toBeNull();
      expect(await balances(s)).toEqual({ a: 150_000, b: 200_000, pa: 10_000, pb: 20_000 });
      expect(await budgetSpent(s.budgetSalary)).toBe(50_000);
      const leftovers = await db.transaction.count({
        where: { relatedTransactionId: created.data.id },
      });
      expect(leftovers).toBe(0);
    } finally {
      await cleanupEmail(TEST_EMAIL);
    }
  });

  it("editar la pata de ingreso de una transferencia no rompe el par y sincroniza monto y fecha", async () => {
    const s = await setup();
    try {
      const created = await postTransaction({
        type: "transfer",
        amount: 25_000,
        description: "Ahorro",
        accountId: s.mainA,
        category: null,
        date: "2027-01-05",
        transferToAccountId: s.mainB,
        excludeFromBudget: false,
      });
      expect(created.response.status).toBe(201);
      const listResponse = await getTransactions(
        new NextRequest("http://localhost/api/transactions?pageSize=50")
      );
      const list = await listResponse.json();
      const incomeLeg = list.transactions.find(
        (tx: { type: string; relatedTransactionId?: string }) =>
          tx.type === "income" && tx.relatedTransactionId === created.data.id
      );
      expect(incomeLeg).toBeTruthy();
      expect(incomeLeg.isTransferCounterpart).toBe(true);
      const sourceInList = list.transactions.find(
        (tx: { id: string }) => tx.id === created.data.id
      );
      expect(sourceInList.transferToAccountId).toBe(s.mainB);
      expect(sourceInList.relatedTransaction).toBeTruthy();

      const edited = await putTransaction(incomeLeg.id, {
        type: "income",
        amount: 30_000,
        description: "Transferencia recibida: Ahorro mensual",
        accountId: s.mainB,
        subAccountId: null,
        category: "Otros",
        subCategory: null,
        date: "2027-01-07",
      });
      expect(edited.response.status).toBe(200);
      expect(edited.data.type).toBe("income");
      expect(edited.data.relatedTransactionId).toBe(created.data.id);

      const pair = await db.transaction.findMany({
        where: {
          OR: [{ id: created.data.id }, { id: incomeLeg.id }],
        },
      });
      expect(pair).toHaveLength(2);
      expect(pair.every((tx) => Number(tx.amount) === 30_000)).toBe(true);
      expect(pair.find((tx) => tx.type === "transfer")?.description).toBe(
        "Ahorro mensual"
      );
      expect(pair.every((tx) => new Date(tx.date).toISOString().includes("2027-01-07"))).toBe(true);
      expect(await balances(s)).toEqual({ a: 70_000, b: 230_000, pa: 10_000, pb: 20_000 });
    } finally {
      await cleanupEmail(TEST_EMAIL);
    }
  });

  it("cambiar el destino de una transferencia mueve ambas patas y respeta los bolsillos", async () => {
    const s = await setup();
    try {
      const created = await postTransaction({
        type: "transfer",
        amount: 25_000,
        description: "Ahorro",
        accountId: s.mainA,
        date: "2027-01-05",
        transferToAccountId: s.mainB,
        excludeFromBudget: false,
      });
      expect(created.response.status).toBe(201);
      expect(await balances(s)).toEqual({ a: 75_000, b: 225_000, pa: 10_000, pb: 20_000 });

      // La misma transferencia ahora va a Bolsillo B (misma cuenta, otro bolsillo).
      const edited = await putTransaction(created.data.id, {
        type: "transfer",
        amount: 25_000,
        description: "Ahorro a bolsillo",
        accountId: s.mainA,
        subAccountId: null,
        transferToAccountId: s.mainB,
        transferToSubAccountId: s.pocketB,
        date: "2027-01-05",
      });
      expect(edited.response.status).toBe(200);
      expect(await balances(s)).toEqual({ a: 75_000, b: 200_000, pa: 10_000, pb: 45_000 });

      const all = await db.transaction.findMany({ where: { userId: s.userId } });
      const incomeLeg = await db.transaction.findFirst({
        where: { type: "income", relatedTransactionId: created.data.id },
      });
      expect(all).toHaveLength(2);
      expect(all.find((tx) => tx.type === "transfer")?.description).toBe("Ahorro a bolsillo");
      expect(incomeLeg?.accountId).toBe(s.mainB);
      expect(incomeLeg?.subAccountId).toBe(s.pocketB);
      expect(incomeLeg?.description).toContain("Ahorro a bolsillo");
    } finally {
      await cleanupEmail(TEST_EMAIL);
    }
  });

  it("la pata de ingreso no puede quedar en la misma cuenta y bolsillo que el origen", async () => {
    const s = await setup();
    try {
      const created = await postTransaction({
        type: "transfer",
        amount: 25_000,
        description: "Ahorro",
        accountId: s.mainA,
        date: "2027-01-05",
        transferToAccountId: s.mainB,
        excludeFromBudget: false,
      });
      const incomeLeg = await db.transaction.findFirst({
        where: { type: "income", relatedTransactionId: created.data.id },
      });
      expect(incomeLeg).toBeTruthy();

      const rejected = await putTransaction(incomeLeg!.id, {
        type: "income",
        amount: 25_000,
        description: "Transferencia recibida: Ahorro",
        accountId: s.mainA,
        subAccountId: null,
        date: "2027-01-05",
      });
      expect(rejected.response.status).toBe(400);
      expect(String(rejected.data.error)).toContain("mismo lugar");
      expect(await balances(s)).toEqual({ a: 75_000, b: 225_000, pa: 10_000, pb: 20_000 });
    } finally {
      await cleanupEmail(TEST_EMAIL);
    }
  });

  it("un pago de deuda permite corregir cuenta/fecha/categoría pero bloquea monto y tipo", async () => {
    const s = await setup();
    try {
      const created = await postTransaction({
        type: "expense",
        amount: 20_000,
        description: "Pago deuda",
        accountId: s.mainA,
        category: "Deudas",
        notes: "installmentIds:abc123 | Cuota 1/3",
        excludeFromBudget: true,
        date: "2027-01-05",
      });
      expect(created.response.status).toBe(201);
      expect(await balances(s)).toEqual({ a: 80_000, b: 200_000, pa: 10_000, pb: 20_000 });

      const amountAttempt = await putTransaction(created.data.id, {
        amount: 25_000,
        accountId: s.mainA,
      });
      expect(amountAttempt.response.status).toBe(400);
      expect(amountAttempt.data.error).toContain("pago de deuda");

      const typeAttempt = await putTransaction(created.data.id, {
        type: "transfer",
        accountId: s.mainA,
        transferToAccountId: s.mainB,
      });
      expect(typeAttempt.response.status).toBe(400);

      // Cambiar la cuenta sí mueve el saldo: era la cuenta equivocada.
      const accountFix = await putTransaction(created.data.id, {
        accountId: s.mainB,
        description: "Pago deuda corregido",
        date: "2027-01-06",
      });
      expect(accountFix.response.status).toBe(200);
      expect(await balances(s)).toEqual({ a: 100_000, b: 180_000, pa: 10_000, pb: 20_000 });
      expect(accountFix.data.accountId).toBe(s.mainB);
      expect(accountFix.data.description).toBe("Pago deuda corregido");
    } finally {
      await cleanupEmail(TEST_EMAIL);
    }
  });

  it("una cuota pagada se puede corregir en cuenta, nombre, categoría y fecha sin tocar su monto", async () => {
    const s = await setup();
    try {
      const debt = await db.debt.create({
        data: {
          userId: s.userId,
          type: "credit_card",
          name: "Tarjeta prueba",
          totalAmount: 300_000,
          currentBalance: 0,
          cutoffDate: 20,
          paymentDate: 5,
        },
      });
      const inst = await db.installment.create({
        data: {
          debtId: debt.id,
          description: "Compra pagada",
          totalAmount: 300_000,
          totalInstallments: 3,
          currentInstallment: 1,
          installmentAmount: 100_000,
          paidAmount: 100_000,
          remainingBalance: 200_000,
          purchaseDate: new Date("2026-10-10T12:00:00.000Z"),
          nextPaymentDate: new Date("2026-11-05T12:00:00.000Z"),
          isPaid: true,
          accountId: s.mainA,
          category: "Comida",
        },
      });

      const response = await updateInstallment(
        new NextRequest(`http://localhost/api/installments/${inst.id}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            description: "Compra pagada corregida",
            accountId: s.mainB,
            subAccountId: s.pocketB,
            category: "Ocio",
            subCategory: "Salidas",
            purchaseDate: "2026-10-11",
          }),
        }),
        { params: Promise.resolve({ id: inst.id }) }
      );
      expect(response.status).toBe(200);
      const saved = await db.installment.findUnique({ where: { id: inst.id } });
      expect(saved).toMatchObject({
        description: "Compra pagada corregida",
        accountId: s.mainB,
        subAccountId: s.pocketB,
        category: "Ocio",
        subCategory: "Salidas",
      });
      expect(Number(saved?.totalAmount)).toBe(300_000);
      expect(Number(saved?.paidAmount)).toBe(100_000);

      // Intentar cambiar el monto de una cuota con pagos sigue bloqueado.
      const amountAttempt = await updateInstallment(
        new NextRequest(`http://localhost/api/installments/${inst.id}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ totalAmount: 500_000, totalInstallments: 3 }),
        }),
        { params: Promise.resolve({ id: inst.id }) }
      );
      expect(amountAttempt.status).toBe(400);
    } finally {
      await cleanupEmail(TEST_EMAIL);
    }
  });
});

afterAll(async () => {
  await cleanupEmail(TEST_EMAIL);
  await db.$disconnect();
});
