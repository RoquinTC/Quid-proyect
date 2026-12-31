import { afterAll, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { db } from "@/lib/db";

const authState = vi.hoisted(() => ({ userId: "" }));

vi.mock("next-auth", () => ({
  getServerSession: vi.fn(async () =>
    authState.userId ? { user: { id: authState.userId } } : null
  ),
}));

import { POST as payDebt } from "@/app/api/debts/[id]/pay/route";
import { POST as reversePay } from "@/app/api/debts/[id]/reverse-pay/route";
import { PUT as updateTransaction } from "@/app/api/transactions/[id]/route";
import { PUT as updateInstallment } from "@/app/api/installments/[id]/route";
import {
  getPaymentInstallmentIds,
  getPaymentMeta,
  getUserNotes,
  isDebtPaymentTransaction,
  isInternalNotes,
  parseLegacyPaymentMeta,
  parsePaymentMeta,
  serializePaymentMeta,
} from "@/lib/finance/payment-metadata";
import { purchaseHasRecordedPayments } from "@/lib/installment-payment";

const TEST_EMAIL = "bugfix-debt-payment-metadata@quid.local";

async function cleanupEmail(email: string) {
  const user = await db.user.findUnique({ where: { email }, select: { id: true } });
  if (!user) return;
  await db.abonoDetail.deleteMany({ where: { abono: { userId: user.id } } });
  await db.abono.deleteMany({ where: { userId: user.id } });
  await db.transaction.deleteMany({ where: { userId: user.id } });
  await db.installment.deleteMany({ where: { debt: { userId: user.id } } });
  await db.debt.deleteMany({ where: { userId: user.id } });
  await db.budget.deleteMany({ where: { userId: user.id } });
  await db.subAccount.deleteMany({ where: { account: { userId: user.id } } });
  await db.account.deleteMany({ where: { userId: user.id } });
  await db.user.delete({ where: { id: user.id } });
}

async function setup() {
  await cleanupEmail(TEST_EMAIL);
  const user = await db.user.create({
    data: { email: TEST_EMAIL, name: "Debt Payment Test", password: "no-usar-en-produccion" },
  });
  authState.userId = user.id;
  const accountA = await db.account.create({
    data: { userId: user.id, name: "Cuenta A", type: "checking", balance: 500_000 },
  });
  const accountB = await db.account.create({
    data: { userId: user.id, name: "Cuenta B", type: "savings", balance: 100_000 },
  });
  const debt = await db.debt.create({
    data: {
      userId: user.id,
      type: "credit_card",
      name: "Tarjeta Test",
      currentBalance: 600_000,
      totalAmount: 600_000,
    },
  });
  return { userId: user.id, accountA: accountA.id, accountB: accountB.id, debt: debt.id };
}

async function createPurchase(
  debtId: string,
  accountId: string,
  opts: { totalAmount?: number; totalInstallments?: number; currentInstallment?: number; isPaid?: boolean; paidAmount?: number } = {}
) {
  const totalAmount = opts.totalAmount ?? 600_000;
  const totalInstallments = opts.totalInstallments ?? 6;
  const currentInstallment = opts.currentInstallment ?? 1;
  return db.installment.create({
    data: {
      debtId,
      description: "Compra en cuotas",
      totalAmount,
      totalInstallments,
      currentInstallment,
      installmentAmount: totalAmount / totalInstallments,
      paidAmount: opts.paidAmount ?? 0,
      remainingBalance: totalAmount,
      purchaseDate: new Date(Date.now() - 2 * 86400_000),
      nextPaymentDate: new Date(Date.now() - 86400_000),
      isPaid: opts.isPaid ?? false,
      accountId,
      category: "Ocio",
      subCategory: null,
    },
  });
}

function jsonRequest(url: string, method: string, body: unknown) {
  return new NextRequest(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("F-70b · metadatos internos de pagos de deuda", () => {
  it("serializa/lee metadatos y oculta el payload viejo de las notas", () => {
    const meta = {
      kind: "installment_payment" as const,
      installmentIds: ["i1", "i2"],
      details: [
        {
          installmentId: "i1",
          description: "Compra",
          amount: 100_000,
          category: "Ocio",
          subCategory: null,
          currentInstallment: 1,
          totalInstallments: 6,
        },
      ],
    };
    expect(parsePaymentMeta(serializePaymentMeta(meta))).toEqual(meta);
    expect(isDebtPaymentTransaction({ notes: null, internalMeta: serializePaymentMeta(meta) })).toBe(true);
    expect(isDebtPaymentTransaction({ notes: "Pago manual", internalMeta: null })).toBe(false);

    const legacy = 'installmentIds:i1,i2 | [{"installmentId":"i1","description":"Compra","amount":100000,"category":"Ocio","subCategory":null,"currentInstallment":1,"totalInstallments":6}]';
    expect(isInternalNotes(legacy)).toBe(true);
    expect(getUserNotes(legacy, null)).toBeNull();
    expect(getPaymentMeta(legacy, null)?.kind).toBe("installment_payment");
    expect(getPaymentInstallmentIds(legacy, null)).toEqual(["i1", "i2"]);
    const parsedLegacy = parseLegacyPaymentMeta(legacy);
    expect(
      parsedLegacy?.kind === "installment_payment"
        ? parsedLegacy.details[0].description
        : null
    ).toBe("Compra");

    const legacyLoan = 'installmentIds:i9 | Cuota 2/5 de "Préstamo"';
    const parsedLegacyLoan = parseLegacyPaymentMeta(legacyLoan);
    expect(
      parsedLegacyLoan?.kind === "installment_payment"
        ? parsedLegacyLoan.details[0]
        : null
    ).toMatchObject({
      installmentId: "i9",
      description: "Préstamo",
      currentInstallment: 2,
      totalInstallments: 5,
    });

    const legacyAbono = "Abono a capital: Compra (cuota 1/6) | installmentIds: i1,i2";
    expect(isInternalNotes(legacyAbono)).toBe(true);
    expect(getPaymentMeta(legacyAbono, null)).toEqual({
      kind: "abono",
      installmentIds: ["i1", "i2"],
      names: ["Compra (cuota 1/6)"],
    });

    // Con la columna nueva, `notes` es una nota normal de la persona.
    expect(getUserNotes("Pago de diciembre", serializePaymentMeta(meta))).toBe("Pago de diciembre");
    expect(getUserNotes(null, serializePaymentMeta(meta))).toBeNull();
  });

  it("detecta pagos registrados también en la cuota siguiente de la compra", () => {
    expect(purchaseHasRecordedPayments({ paidAmount: 0, isPaid: false, currentInstallment: 1 })).toBe(false);
    expect(purchaseHasRecordedPayments({ paidAmount: 100, isPaid: false, currentInstallment: 1 })).toBe(true);
    expect(purchaseHasRecordedPayments({ paidAmount: 0, isPaid: true, currentInstallment: 1 })).toBe(true);
    expect(purchaseHasRecordedPayments({ paidAmount: 0, isPaid: false, currentInstallment: 2 })).toBe(true);
  });

  it("el pago de tarjeta guarda el desglose en internalMeta y reverse-pay lo encuentra", async () => {
    const s = await setup();
    try {
      const purchase = await createPurchase(s.debt, s.accountA);
      const payResponse = await payDebt(
        jsonRequest(`http://localhost/api/debts/${s.debt}/pay`, "POST", {
          selectedInstallmentIds: [purchase.id],
        }),
        { params: Promise.resolve({ id: s.debt }) }
      );
      expect(payResponse.status).toBe(200);

      const paymentTx = await db.transaction.findFirst({
        where: { userId: s.userId, sourceId: s.debt, sourceModule: "finance", type: "transfer" },
      });
      expect(paymentTx).toBeTruthy();
      expect(Number(paymentTx!.amount)).toBe(100_000);
      // F-70b: el payload ya no vive en notes.
      expect(paymentTx!.notes).toBeNull();
      const meta = parsePaymentMeta(paymentTx!.internalMeta);
      expect(meta?.kind).toBe("installment_payment");
      expect(meta && meta.kind === "installment_payment" ? meta.installmentIds : []).toEqual([purchase.id]);

      const rows = await db.installment.findMany({ where: { debtId: s.debt }, orderBy: { currentInstallment: "asc" } });
      expect(rows).toHaveLength(2);
      expect(rows[0].isPaid).toBe(true);
      expect(rows[1].currentInstallment).toBe(2);
      expect(rows[1].isPaid).toBe(false);

      const reverseResponse = await reversePay(
        new NextRequest(`http://localhost/api/debts/${s.debt}/reverse-pay`, { method: "POST" }),
        { params: Promise.resolve({ id: s.debt }) }
      );
      expect(reverseResponse.status).toBe(200);
      expect(await db.transaction.findFirst({ where: { id: paymentTx!.id } })).toBeNull();
      const after = await db.installment.findMany({ where: { debtId: s.debt } });
      expect(after).toHaveLength(1);
      expect(after[0].isPaid).toBe(false);
      expect(Number(after[0].paidAmount)).toBe(0);
    } finally {
      await cleanupEmail(TEST_EMAIL);
    }
  });

  it("una cuota posterior de una compra con pagos no cambia monto ni número de cuotas, sí su cuenta", async () => {
    const s = await setup();
    try {
      const paid = await createPurchase(s.debt, s.accountA, {
        isPaid: true,
        paidAmount: 100_000,
        currentInstallment: 1,
      });
      const next = await createPurchase(s.debt, s.accountA, { currentInstallment: 2 });

      for (const row of [paid, next]) {
        const attempt = await updateInstallment(
          jsonRequest(`http://localhost/api/installments/${row.id}`, "PUT", {
            totalAmount: 600_000,
            totalInstallments: 5,
          }),
          { params: Promise.resolve({ id: row.id }) }
        );
        expect(attempt.status).toBe(400);
        expect(String((await attempt.json()).error)).toContain("monto ni el número de cuotas");
      }

      const metadata = await updateInstallment(
        jsonRequest(`http://localhost/api/installments/${next.id}`, "PUT", {
          description: "Compra corregida",
          accountId: s.accountB,
          subAccountId: null,
          category: "Ocio",
          subCategory: null,
          purchaseDate: "2026-12-01",
        }),
        { params: Promise.resolve({ id: next.id }) }
      );
      expect(metadata.status).toBe(200);
      const updated = await db.installment.findUnique({ where: { id: next.id } });
      expect(updated?.description).toBe("Compra corregida");
      expect(updated?.accountId).toBe(s.accountB);
      expect(updated?.totalInstallments).toBe(6);
      expect(Number(updated?.totalAmount)).toBe(600_000);
    } finally {
      await cleanupEmail(TEST_EMAIL);
    }
  });

  it("cambiar la cuenta de un pago actualiza Paga desde en la cuota pagada y en las siguientes", async () => {
    const s = await setup();
    try {
      const purchase = await createPurchase(s.debt, s.accountA);
      const payResponse = await payDebt(
        jsonRequest(`http://localhost/api/debts/${s.debt}/pay`, "POST", {
          selectedInstallmentIds: [purchase.id],
        }),
        { params: Promise.resolve({ id: s.debt }) }
      );
      expect(payResponse.status).toBe(200);
      const paymentTx = await db.transaction.findFirst({
        where: { userId: s.userId, sourceId: s.debt, type: "transfer" },
      });
      expect(paymentTx).toBeTruthy();

      const edited = await updateTransaction(
        jsonRequest(`http://localhost/api/transactions/${paymentTx!.id}`, "PUT", {
          type: "transfer",
          amount: 100_000,
          description: paymentTx!.description,
          accountId: s.accountB,
          subAccountId: null,
          category: "Pago Tarjeta de Crédito",
          date: new Date(paymentTx!.date).toISOString().slice(0, 10),
          notes: "Pago de diciembre",
        }),
        { params: Promise.resolve({ id: paymentTx!.id }) }
      );
      expect(edited.status).toBe(200);
      const editedJson = await edited.json();
      expect(editedJson.notes).toBe("Pago de diciembre");

      const rows = await db.installment.findMany({ where: { debtId: s.debt } });
      expect(rows).toHaveLength(2);
      expect(rows.every((row) => row.accountId === s.accountB)).toBe(true);

      // La cuenta se movió de A a B y la nota visible quedó como nota de persona.
      const accounts = await db.account.findMany({ where: { userId: s.userId }, orderBy: { name: "asc" } });
      expect(accounts.map((a) => Number(a.balance))).toEqual([500_000, 0]);
      const stored = await db.transaction.findUnique({ where: { id: paymentTx!.id } });
      expect(stored?.notes).toBe("Pago de diciembre");
      expect(parsePaymentMeta(stored?.internalMeta)?.kind).toBe("installment_payment");
    } finally {
      await cleanupEmail(TEST_EMAIL);
    }
  });

  it("migra a internalMeta el payload viejo de las notas al editar una cuenta", async () => {
    const s = await setup();
    try {
      const purchase = await createPurchase(s.debt, s.accountA, {
        isPaid: true,
        paidAmount: 100_000,
        currentInstallment: 1,
      });
      const legacyNotes = `installmentIds:${purchase.id} | [{"installmentId":"${purchase.id}","description":"Compra en cuotas","amount":100000,"category":"Ocio","subCategory":null,"currentInstallment":1,"totalInstallments":6}]`;
      const payment = await db.transaction.create({
        data: {
          userId: s.userId,
          accountId: s.accountA,
          type: "transfer",
          amount: 100_000,
          description: "Pago tarjeta de crédito Tarjeta Test",
          category: "Pago Tarjeta de Crédito",
          date: new Date(),
          sourceModule: "finance",
          sourceId: s.debt,
          notes: legacyNotes,
        },
      });

      const edited = await updateTransaction(
        jsonRequest(`http://localhost/api/transactions/${payment.id}`, "PUT", {
          type: "transfer",
          amount: 100_000,
          description: payment.description,
          accountId: s.accountA,
          subAccountId: null,
          category: "Pago Tarjeta de Crédito",
          date: new Date(payment.date).toISOString().slice(0, 10),
        }),
        { params: Promise.resolve({ id: payment.id }) }
      );
      expect(edited.status).toBe(200);
      const stored = await db.transaction.findUnique({ where: { id: payment.id } });
      expect(stored?.notes).toBeNull();
      expect(parsePaymentMeta(stored?.internalMeta)?.kind).toBe("installment_payment");
      expect(getPaymentInstallmentIds(stored?.notes, stored?.internalMeta)).toEqual([purchase.id]);
    } finally {
      await cleanupEmail(TEST_EMAIL);
    }
  });
});

afterAll(async () => {
  await cleanupEmail(TEST_EMAIL);
  await db.$disconnect();
});
