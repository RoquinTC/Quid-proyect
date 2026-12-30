import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { toDateKey } from "@/lib/finance/projection";

const authState = vi.hoisted(() => ({ userId: "" }));

vi.mock("next-auth", () => ({
  getServerSession: vi.fn(async () =>
    authState.userId ? { user: { id: authState.userId } } : null
  ),
}));

import { GET as getProjection } from "@/app/api/finance/projection/route";
import { POST as createInstallment } from "@/app/api/debts/[id]/installments/route";
import { DELETE as deleteRecurring } from "@/app/api/recurring/[id]/route";

const TEST_EMAIL = "bugfix-projection-f67@quid.local";
let userId = "";
let mainAccountId = "";
let chosenAccountId = "";
let debtId = "";

function addLocalDays(base: Date, days: number): Date {
  const copy = new Date(base.getFullYear(), base.getMonth(), base.getDate());
  copy.setDate(copy.getDate() + days);
  return copy;
}

async function cleanup() {
  const user = await db.user.findUnique({
    where: { email: TEST_EMAIL },
    select: { id: true },
  });
  if (!user) return;
  await db.transaction.deleteMany({ where: { userId: user.id } });
  await db.recurringPayment.deleteMany({ where: { userId: user.id } });
  await db.recurringSeries.deleteMany({ where: { userId: user.id } });
  await db.payrollGroup.deleteMany({ where: { userId: user.id } });
  await db.installment.deleteMany({ where: { debt: { userId: user.id } } });
  await db.debt.deleteMany({ where: { userId: user.id } });
  await db.budget.deleteMany({ where: { userId: user.id } });
  await db.account.deleteMany({ where: { userId: user.id } });
  await db.user.delete({ where: { id: user.id } });
}

beforeAll(async () => {
  await cleanup();
  const user = await db.user.create({
    data: {
      email: TEST_EMAIL,
      name: "Projection Test",
      password: "no-usar-en-produccion",
    },
  });
  userId = user.id;
  authState.userId = userId;

  const main = await db.account.create({
    data: { userId, name: "Cuenta principal", type: "bank", balance: 100_000 },
  });
  mainAccountId = main.id;
  const chosen = await db.account.create({
    data: { userId, name: "Nómina destino", type: "bank", balance: 1_000_000 },
  });
  chosenAccountId = chosen.id;

  const debt = await db.debt.create({
    data: {
      userId,
      type: "credit_card",
      name: "Tarjeta prueba",
      totalAmount: 0,
      currentBalance: 0,
      paymentDate: 15,
    },
  });
  debtId = debt.id;
});

afterAll(async () => {
  await cleanup();
  await db.$disconnect();
});

describe("F-67 · cuenta de pago de una compra en cuotas", () => {
  it("el alta de la compra guarda la cuenta elegida y la proyección la usa", async () => {
    const purchaseDate = addLocalDays(new Date(), -20);
    const response = await createInstallment(
      new NextRequest(`http://localhost/api/debts/${debtId}/installments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          description: "Compra prueba",
          totalAmount: 1_800_000,
          totalInstallments: 6,
          purchaseDate: toDateKey(purchaseDate),
          accountId: chosenAccountId,
        }),
      }),
      { params: Promise.resolve({ id: debtId }) }
    );

    expect(response.status).toBe(201);
    const created = await response.json();
    expect(created.accountId).toBe(chosenAccountId);

    const saved = await db.installment.findUnique({ where: { id: created.id } });
    expect(saved?.accountId).toBe(chosenAccountId);

    const projectionResponse = await getProjection(
      new NextRequest("http://localhost/api/finance/projection?days=60")
    );
    expect(projectionResponse.status).toBe(200);
    const projection = await projectionResponse.json();

    // La plata está en las dos cuentas disponibles (100.000 + 1.000.000).
    expect(projection.startBalance).toBe(1_100_000);

    const installmentDay = projection.days.find(
      (day: { events: Array<{ amount: number; description: string }> }) =>
        day.events.some(
          (event) =>
            event.amount === 300_000 && event.description.includes("Tarjeta prueba")
        )
    );
    expect(installmentDay).toBeTruthy();
    const event = installmentDay.events.find(
      (item: { amount: number; description: string }) =>
        item.amount === 300_000 && item.description.includes("Tarjeta prueba")
    );
    expect(event.bucketName).toBe("Nómina destino");
    // La cuota sale de la cuenta elegida, no de un pozo "sin cuenta" en 0.
    expect(
      projection.days.some(
        (day: { events: Array<{ description: string; bucketName?: string }> }) =>
          day.events.some(
            (item) =>
              item.description.includes("Tarjeta prueba") &&
              item.bucketName === "Sin cuenta asignada"
          )
      )
    ).toBe(false);
  });
});

describe("F-67 · horizonte y fecha de negocio en la proyección", () => {
  it("30/60/90 recortan de verdad y un gasto del 5 ene no se pinta el 4", async () => {
    const today = new Date();
    const day5 = addLocalDays(today, 5);
    const day40 = addLocalDays(today, 40);
    const key5 = toDateKey(day5);
    const key40 = toDateKey(day40);

    // Simula filas viejas guardadas a medianoche UTC (`new Date("YYYY-MM-DD")`).
    await db.recurringPayment.createMany({
      data: [
        {
          userId,
          description: "Gasto día 5",
          amount: 50_000,
          type: "expense",
          scheduledDate: new Date(`${key5}T00:00:00.000Z`),
          frequency: "monthly",
          status: "pending",
          isRecurring: false,
          seriesId: "test-projection-day5",
        },
        {
          userId,
          description: "Gasto día 40",
          amount: 70_000,
          type: "expense",
          scheduledDate: new Date(`${key40}T00:00:00.000Z`),
          frequency: "monthly",
          status: "pending",
          isRecurring: false,
          seriesId: "test-projection-day40",
        },
      ],
    });

    const get = async (days: number) => {
      const response = await getProjection(
        new NextRequest(`http://localhost/api/finance/projection?days=${days}`)
      );
      expect(response.status).toBe(200);
      return response.json();
    };

    const thirty = await get(30);
    expect(thirty.days).toHaveLength(30);
    expect(thirty.horizonDays).toBe(30);
    const five = thirty.days.find((day: { date: string }) => day.date === key5);
    expect(five).toBeTruthy();
    expect(
      five.events.some(
        (event: { description: string }) => event.description === "Gasto día 5"
      )
    ).toBe(true);
    // No se corrió al día anterior por leer medianoche UTC con getters locales.
    expect(
      thirty.days.some(
        (day: { date: string; events: unknown[] }) =>
          day.date === toDateKey(addLocalDays(day5, -1)) && day.events.length > 0
      )
    ).toBe(false);
    // El movimiento a 40 días no entra en 30.
    expect(
      thirty.days.some((day: { events: Array<{ description: string }> }) =>
        day.events.some((event) => event.description === "Gasto día 40")
      )
    ).toBe(false);

    const sixty = await get(60);
    expect(sixty.days).toHaveLength(60);
    expect(sixty.horizonDays).toBe(60);
    expect(
      sixty.days.some((day: { events: Array<{ description: string }> }) =>
        day.events.some((event) => event.description === "Gasto día 40")
      )
    ).toBe(true);

    const ninety = await get(90);
    expect(ninety.days).toHaveLength(90);
    expect(ninety.horizonDays).toBe(90);
    expect(
      ninety.days.some((day: { events: Array<{ description: string }> }) =>
        day.events.some((event) => event.description === "Gasto día 40")
      )
    ).toBe(true);
  });
});

describe("F-67 · borrar una serie no borra un duplicado del mismo día", () => {
  it("cancela la elegida y las fechas posteriores, pero deja el duplicado", async () => {
    const scheduled = addLocalDays(new Date(), 3);
    const future = addLocalDays(new Date(), 20);
    const seriesId = "test-duplicate-series";

    const first = await db.recurringPayment.create({
      data: {
        userId,
        description: "Quincena duplicada",
        amount: 1_700_000,
        type: "income",
        scheduledDate: scheduled,
        frequency: "biweekly",
        status: "pending",
        seriesId,
      },
    });
    const duplicate = await db.recurringPayment.create({
      data: {
        userId,
        description: "Quincena duplicada",
        amount: 1_700_000,
        type: "income",
        // Duplicado real del mismo día guardado a medianoche UTC (la otra
        // fila está a medianoche de Colombia): no debe borrarse con ella.
        scheduledDate: new Date(`${toDateKey(scheduled)}T00:00:00.000Z`),
        frequency: "biweekly",
        status: "pending",
        seriesId,
      },
    });
    const later = await db.recurringPayment.create({
      data: {
        userId,
        description: "Quincena duplicada",
        amount: 1_700_000,
        type: "income",
        scheduledDate: future,
        frequency: "biweekly",
        status: "pending",
        seriesId,
      },
    });

    const response = await deleteRecurring(
      new NextRequest(
        `http://localhost/api/recurring/${first.id}?scope=series`,
        { method: "DELETE" }
      ),
      { params: Promise.resolve({ id: first.id }) }
    );
    expect(response.status).toBe(200);

    const rows = await db.recurringPayment.findMany({
      where: { id: { in: [first.id, duplicate.id, later.id] } },
      select: { id: true, status: true },
    });
    const status = Object.fromEntries(rows.map((row) => [row.id, row.status]));
    expect(status[first.id]).toBe("cancelled");
    expect(status[duplicate.id]).toBe("pending");
    expect(status[later.id]).toBe("cancelled");
  });
});

describe("F-68 · proyección global: transferencias internas y gastos reales", () => {
  it("cuenta la transferencia a una cuenta excluida y el gasto real desde esa cuenta; ignora bolsillo, meta y transferencia interna", async () => {
    const excluded = await db.account.create({
      data: {
        userId,
        name: "Cuenta excluida prueba",
        type: "digital_wallet",
        balance: 500_000,
        excludeFromAvailable: true,
      },
    });
    const pocket = await db.subAccount.create({
      data: {
        accountId: mainAccountId,
        name: "Bolsillo interno prueba",
        type: "pocket",
        balance: 0,
        excludeFromAvailable: true,
      },
    });
    const goal = await db.savingsGoal.create({
      data: {
        userId,
        name: "Meta prueba F-68",
        targetAmount: 1_000_000,
        currentAmount: 0,
      },
    });

    const target = addLocalDays(new Date(), 3);
    target.setHours(12, 0, 0, 0);
    const targetKey = toDateKey(target);
    const seriesIds = [
      "test-f68-arriendo",
      "test-f68-renta",
      "test-f68-bolsillo",
      "test-f68-meta",
      "test-f68-interna",
      "test-f68-ingreso",
    ];

    const base = {
      userId,
      scheduledDate: target,
      frequency: "monthly",
      status: "pending",
      isRecurring: false,
    } as const;

    try {
      await db.recurringPayment.createMany({
        data: [
          {
            ...base,
            description: "Arriendo prueba F-68",
            amount: 625_000,
            type: "transfer",
            accountId: mainAccountId,
            destinationAccountId: excluded.id,
            seriesId: seriesIds[0],
          },
          {
            ...base,
            description: "Arriendo desde apartada F-68",
            amount: 1_200_000,
            type: "expense",
            accountId: excluded.id,
            seriesId: seriesIds[1],
          },
          {
            ...base,
            description: "Moto bolsillo prueba F-68",
            amount: 50_000,
            type: "transfer",
            accountId: mainAccountId,
            destinationAccountId: mainAccountId,
            destinationSubAccountId: pocket.id,
            seriesId: seriesIds[2],
          },
          {
            ...base,
            description: "Aporte meta prueba F-68",
            amount: 5_339,
            type: "transfer",
            accountId: mainAccountId,
            destinationAccountId: excluded.id,
            savingsGoalId: goal.id,
            category: "Ahorros",
            seriesId: seriesIds[3],
          },
          {
            ...base,
            description: "Transferencia interna prueba F-68",
            amount: 10_000,
            type: "transfer",
            accountId: mainAccountId,
            destinationAccountId: chosenAccountId,
            seriesId: seriesIds[4],
          },
          {
            ...base,
            description: "Ingreso prueba F-68",
            amount: 1_000_000,
            type: "income",
            accountId: chosenAccountId,
            seriesId: seriesIds[5],
          },
        ],
      });

      const response = await getProjection(
        new NextRequest("http://localhost/api/finance/projection?days=60")
      );
      expect(response.status).toBe(200);
      const projection = await response.json();

      // Saldo global inicial: solo lo disponible (100.000 + 1.000.000).
      expect(projection.startBalance).toBe(1_100_000);
      expect(projection.apartado).toBeUndefined();
      expect(projection.buckets).toBeUndefined();

      const day = projection.days.find(
        (item: { date: string }) => item.date === targetKey
      );
      expect(day).toBeTruthy();

      const byDescription = new Map(
        day.events.map((item: { description: string; delta: number }) => [
          item.description,
          item.delta,
        ])
      );
      // Transferencia a cuenta excluida: sale del disponible → gasto.
      expect(byDescription.get("Arriendo prueba F-68")).toBe(-625_000);
      // Gasto real pagado desde la cuenta excluida: visible y resta.
      expect(byDescription.get("Arriendo desde apartada F-68")).toBe(-1_200_000);
      // Ingreso real: suma.
      expect(byDescription.get("Ingreso prueba F-68")).toBe(1_000_000);

      // Aporte a bolsillo, aporte a meta y transferencia entre cuentas
      // disponibles: se ignoran en el total y no se muestran.
      expect(byDescription.has("Moto bolsillo prueba F-68")).toBe(false);
      expect(byDescription.has("Aporte meta prueba F-68")).toBe(false);
      expect(byDescription.has("Transferencia interna prueba F-68")).toBe(false);

      const allDescriptions = projection.days.flatMap(
        (item: { events: Array<{ description: string }> }) =>
          item.events.map((event) => event.description)
      );
      expect(allDescriptions).not.toContain("Moto bolsillo prueba F-68");
      expect(allDescriptions).not.toContain("Aporte meta prueba F-68");
      expect(allDescriptions).not.toContain("Transferencia interna prueba F-68");
    } finally {
      await db.recurringPayment.deleteMany({
        where: { seriesId: { in: seriesIds } },
      });
      await db.savingsGoal.deleteMany({ where: { id: goal.id } });
      await db.subAccount.deleteMany({ where: { id: pocket.id } });
      await db.account.deleteMany({ where: { id: excluded.id } });
    }
  });
});
