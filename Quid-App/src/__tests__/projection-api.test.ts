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
import { PUT as updateInstallment } from "@/app/api/installments/[id]/route";
import { DELETE as deleteRecurring } from "@/app/api/recurring/[id]/route";
import { POST as createRecurring } from "@/app/api/recurring/route";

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

async function cleanupEmail(email: string) {
  const user = await db.user.findUnique({
    where: { email },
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
  await db.subAccount.deleteMany({ where: { account: { userId: user.id } } });
  await db.account.deleteMany({ where: { userId: user.id } });
  await db.savingsGoal.deleteMany({ where: { userId: user.id } });
  await db.user.delete({ where: { id: user.id } });
}

async function cleanup() {
  await cleanupEmail(TEST_EMAIL);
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

describe("F-69 · una ocurrencia por gasto recurrente y fecha", () => {
  it("dos series idénticas del mismo gasto cuentan una vez: 1.500.000 − 800.000 − 400.000 = 300.000", async () => {
    const email = "bugfix-projection-duplicate@quid.local";
    await cleanupEmail(email);
    const user = await db.user.create({
      data: { email, name: "Projection Duplicate Test", password: "no-usar-en-produccion" },
    });
    const account = await db.account.create({
      data: { userId: user.id, name: "Cuenta disponible", type: "checking", balance: 1_500_000 },
    });
    const target = new Date(
      new Date().getFullYear(),
      new Date().getMonth() + 1,
      10,
      12,
      0,
      0
    );
    const targetKey = toDateKey(target);
    const base = {
      userId: user.id,
      description: "Servicios destino prueba",
      amount: 800_000,
      type: "expense",
      scheduledDate: target,
      frequency: "monthly",
      status: "pending",
      isRecurring: true,
      accountId: account.id,
    } as const;
    const previousUserId = authState.userId;

    try {
      await db.recurringPayment.createMany({
        data: [
          { ...base, seriesId: "test-f69-serie-a", category: null },
          { ...base, seriesId: "test-f69-serie-b", category: "Otros" },
          {
            ...base,
            description: "Mercado único",
            amount: 400_000,
            frequency: "one_time",
            isRecurring: false,
            seriesId: null,
          },
        ],
      });

      authState.userId = user.id;
      const response = await getProjection(
        new NextRequest("http://localhost/api/finance/projection?days=60")
      );
      expect(response.status).toBe(200);
      const projection = await response.json();

      expect(projection.startBalance).toBe(1_500_000);
      expect(projection.endBalance).toBe(300_000);
      expect(projection.totalOut).toBe(1_200_000);
      expect(projection.daysInRed).toBe(0);

      const day = projection.days.find(
        (item: { date: string }) => item.date === targetKey
      );
      expect(day).toBeTruthy();
      const services = day.events.filter(
        (event: { description: string }) =>
          event.description === "Servicios destino prueba"
      );
      expect(services).toHaveLength(1);
      expect(services[0].amount).toBe(800_000);
      expect(services[0].delta).toBe(-800_000);
      const oneTime = day.events.find(
        (event: { description: string }) => event.description === "Mercado único"
      );
      expect(oneTime?.amount).toBe(400_000);
      expect(day.events).toHaveLength(2);
    } finally {
      authState.userId = previousUserId;
      await cleanupEmail(email);
    }
  });

  it("reintentar el alta del mismo recurrente devuelve la ocurrencia existente y no crea otra serie", async () => {
    const email = "bugfix-projection-duplicate-create@quid.local";
    await cleanupEmail(email);
    const user = await db.user.create({
      data: { email, name: "Projection Duplicate Create Test", password: "no-usar-en-produccion" },
    });
    const account = await db.account.create({
      data: { userId: user.id, name: "Cuenta disponible", type: "checking", balance: 1_500_000 },
    });
    const target = new Date(
      new Date().getFullYear(),
      new Date().getMonth() + 1,
      10,
      12,
      0,
      0
    );
    const body = {
      description: "Servicios destino prueba",
      amount: 800_000,
      type: "expense" as const,
      frequency: "monthly",
      accountId: account.id,
      scheduledDate: toDateKey(target),
      isRecurring: true,
    };
    const previousUserId = authState.userId;

    try {
      authState.userId = user.id;
      const first = await createRecurring(
        new NextRequest("http://localhost/api/recurring", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        })
      );
      expect(first.status).toBe(201);
      const created = await first.json();
      expect(created.deduplicated).toBeUndefined();

      // El reintento pudo agregar la categoría que faltaba en el primer intento.
      const second = await createRecurring(
        new NextRequest("http://localhost/api/recurring", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...body, category: "Otros" }),
        })
      );
      expect(second.status).toBe(200);
      const repeated = await second.json();
      expect(repeated.id).toBe(created.id);
      expect(repeated.deduplicated).toBe(true);

      const count = await db.recurringPayment.count({
        where: { userId: user.id, status: "pending" },
      });
      expect(count).toBe(1);
      const seriesCount = await db.recurringSeries.count({
        where: { userId: user.id },
      });
      expect(seriesCount).toBe(1);
    } finally {
      authState.userId = previousUserId;
      await cleanupEmail(email);
    }
  });
});

describe("F-69 · corregir la cuenta de una compra en cuotas ya creada", () => {
  it("guardar la cuenta en una compra vieja sin cuenta persiste el cambio", async () => {
    const old = await db.installment.create({
      data: {
        debtId,
        description: "Compra vieja sin cuenta",
        totalAmount: 600_000,
        totalInstallments: 3,
        currentInstallment: 1,
        installmentAmount: 200_000,
        paidAmount: 0,
        remainingBalance: 600_000,
        purchaseDate: addLocalDays(new Date(), -5),
        nextPaymentDate: addLocalDays(new Date(), 25),
        isPaid: false,
        accountId: null,
        category: null,
      },
    });

    try {
      const response = await updateInstallment(
        new NextRequest(`http://localhost/api/installments/${old.id}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            description: old.description,
            totalAmount: 600_000,
            totalInstallments: 3,
            purchaseDate: toDateKey(addLocalDays(new Date(), -5)),
            accountId: chosenAccountId,
            subAccountId: null,
            category: null,
            subCategory: null,
          }),
        }),
        { params: Promise.resolve({ id: old.id }) }
      );
      expect(response.status).toBe(200);
      const updated = await response.json();
      expect(updated.accountId).toBe(chosenAccountId);

      const saved = await db.installment.findUnique({ where: { id: old.id } });
      expect(saved?.accountId).toBe(chosenAccountId);
    } finally {
      await db.installment.deleteMany({ where: { id: old.id } });
    }
  });
});
