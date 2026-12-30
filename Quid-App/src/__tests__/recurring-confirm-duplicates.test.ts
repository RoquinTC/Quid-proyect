import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { db } from "@/lib/db";

const authState = vi.hoisted(() => ({ userId: "" }));

vi.mock("next-auth", () => ({
  getServerSession: vi.fn(async () =>
    authState.userId ? { user: { id: authState.userId } } : null
  ),
}));
vi.mock("next/headers", () => ({
  headers: vi.fn(async () => new Headers()),
}));

import { POST as confirmRecurring } from "@/app/api/recurring/[id]/confirm/route";

const TEST_EMAIL = "bugfix-recurring-duplicate-f67@quid.local";
let userId = "";
let accountId = "";

async function cleanup() {
  const user = await db.user.findUnique({
    where: { email: TEST_EMAIL },
    select: { id: true },
  });
  if (!user) return;
  await db.transaction.deleteMany({ where: { userId: user.id } });
  await db.recurringPayment.deleteMany({ where: { userId: user.id } });
  await db.recurringSeries.deleteMany({ where: { userId: user.id } });
  await db.budget.deleteMany({ where: { userId: user.id } });
  await db.account.deleteMany({ where: { userId: user.id } });
  await db.user.delete({ where: { id: user.id } });
}

beforeAll(async () => {
  await cleanup();
  const user = await db.user.create({
    data: {
      email: TEST_EMAIL,
      name: "Recurring Duplicate Test",
      password: "no-usar-en-produccion",
    },
  });
  userId = user.id;
  authState.userId = userId;
  const account = await db.account.create({
    data: { userId, name: "Cuenta nómina", type: "bank", balance: 0 },
  });
  accountId = account.id;
});

afterAll(async () => {
  await cleanup();
  await db.$disconnect();
});

describe("F-67 · confirmar una quincena no duplica la siguiente ya pendiente", () => {
  it("si la siguiente ocurrencia ya existe para ese día, no crea otra", async () => {
    const now = new Date();
    const thisMonth15 = new Date(now.getFullYear(), now.getMonth(), 15, 12, 0, 0);
    const nextMonth15 = new Date(now.getFullYear(), now.getMonth() + 1, 15, 12, 0, 0);
    const seriesId = "test-confirm-series";

    const current = await db.recurringPayment.create({
      data: {
        userId,
        description: "Sueldo quincenal",
        amount: 1_700_000,
        type: "income",
        accountId,
        scheduledDate: thisMonth15,
        frequency: "monthly",
        customDays: JSON.stringify([15]),
        isRecurring: true,
        status: "pending",
        seriesId,
      },
    });
    // La nómina ya generó la próxima quincena para el mismo día.
    const existingNext = await db.recurringPayment.create({
      data: {
        userId,
        description: "Sueldo quincenal",
        amount: 1_700_000,
        type: "income",
        accountId,
        scheduledDate: nextMonth15,
        frequency: "monthly",
        customDays: JSON.stringify([15]),
        isRecurring: true,
        status: "pending",
        seriesId,
      },
    });

    const response = await confirmRecurring(
      new NextRequest(`http://localhost/api/recurring/${current.id}/confirm`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ actualAmount: 1_700_000 }),
      }),
      { params: Promise.resolve({ id: current.id }) }
    );

    expect(response.status).toBe(200);

    const confirmed = await db.recurringPayment.findUnique({
      where: { id: current.id },
    });
    expect(confirmed?.status).toBe("confirmed");

    const pending = await db.recurringPayment.findMany({
      where: { userId, seriesId, status: "pending" },
      select: { id: true, scheduledDate: true },
    });
    expect(pending).toHaveLength(1);
    expect(pending[0].id).toBe(existingNext.id);
    expect(pending[0].scheduledDate.getTime()).toBe(existingNext.scheduledDate.getTime());
  });
});
