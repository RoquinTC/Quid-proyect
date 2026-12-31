/**
 * Zod Validation Schemas for API Routes
 *
 * Centralized schemas for request body validation.
 * Each resource has a Create (full) and Update (partial) schema.
 * Action-specific endpoints (pay, confirm, contribute) have their own schemas.
 *
 * Usage in route handlers:
 *   import { accountCreateSchema, validateBody } from "@/lib/validations";
 *   const body = await validateBody(request, accountCreateSchema);
 */

import { z } from "zod";

// ============================================
// HELPER: Validate request body with Zod
// ============================================

/**
 * Validate a Request body against a Zod schema.
 * Returns the parsed data on success, or throws a Response with 400 status.
 *
 * @param request - The incoming Request object
 * @param schema - A Zod schema to validate against
 * @returns The validated and typed data
 * @throws Response with 400 status and error details
 */
export async function validateBody<T extends z.ZodTypeAny>(
  request: Request,
  schema: T
): Promise<z.infer<T>> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    throw new Response(
      JSON.stringify({ error: "Cuerpo de la petición vacío o JSON inválido" }),
      { status: 400, headers: { "Content-Type": "application/json" } }
    );
  }

  const result = schema.safeParse(raw);
  if (!result.success) {
    const errors = result.error.issues.map(
      (i) => `${i.path.join(".")}: ${i.message}`
    );
    throw new Response(
      JSON.stringify({ error: "Datos inválidos", details: errors }),
      { status: 400, headers: { "Content-Type": "application/json" } }
    );
  }

  return result.data;
}

// ============================================
// COMMON REUSABLE SCHEMAS
// ============================================

const isoDateString = z.string().min(1).describe("ISO date string");
const optionalString = z.string().nullable().optional();
const optionalNumber = z.number().nullable().optional();
const optionalBoolean = z.boolean().nullable().optional();

// ============================================
// AUTH
// ============================================

export const authRegisterSchema = z.object({
  name: z.string().min(1, "El nombre es obligatorio"),
  email: z.string().email("Email inválido"),
  password: z.string().min(6, "La contraseña debe tener al menos 6 caracteres"),
});

export const authResetPasswordSchema = z.object({
  email: z.string().email("Email inválido"),
  currentPassword: z.string().min(1, "La contraseña actual es obligatoria"),
  newPassword: z.string().min(6, "La nueva contraseña debe tener al menos 6 caracteres"),
  confirmPassword: z.string().min(1, "Confirma la nueva contraseña"),
}).refine((d) => d.newPassword === d.confirmPassword, {
  message: "Las contraseñas no coinciden",
  path: ["confirmPassword"],
});

// ============================================
// ACCOUNTS
// ============================================

export const accountCreateSchema = z.object({
  name: z.string().min(1, "El nombre es obligatorio"),
  type: z.string().min(1, "El tipo es obligatorio"),
  balance: z.number().optional().default(0),
  color: z.string().optional().default("#10B981"),
  isHighYield: z.boolean().optional().default(false),
  yieldPercentage: z.number().nullable().optional(),
  isShared: z.boolean().optional().default(false),
  excludeFromAvailable: z.boolean().optional().default(false),
  icon: z.string().nullable().optional(),
});

export const accountUpdateSchema = z.object({
  name: z.string().optional(),
  type: z.string().optional(),
  color: z.string().optional(),
  icon: z.string().nullable().optional(),
  isHighYield: z.boolean().optional(),
  yieldPercentage: z.number().nullable().optional(),
  isShared: z.boolean().optional(),
  excludeFromAvailable: z.boolean().optional(),
  order: z.number().optional(),
  balance: z.number().optional(),
});

export const subAccountCreateSchema = z.object({
  name: z.string().min(1, "El nombre es obligatorio"),
  type: z.string().optional().default("pocket"),
  icon: z.string().nullable().optional(),
  color: z.string().nullable().optional(),
  balance: z.number().optional().default(0),
  isHighYield: z.boolean().optional().default(false),
  yieldPercentage: z.number().nullable().optional(),
  excludeFromAvailable: z.boolean().optional().default(false),
});

export const subAccountUpdateSchema = z.object({
  name: z.string().optional(),
  type: z.string().optional(),
  icon: z.string().nullable().optional(),
  color: z.string().nullable().optional(),
  isHighYield: z.boolean().optional(),
  yieldPercentage: z.number().nullable().optional(),
  excludeFromAvailable: z.boolean().optional(),
  order: z.number().optional(),
  balance: z.number().optional(),
});

// ============================================
// TRANSACTIONS
// ============================================

export const transactionCreateSchema = z.object({
  type: z.enum(["income", "expense", "transfer"]),
  amount: z.number().positive("El monto debe ser positivo"),
  description: z.string().min(1, "La descripción es obligatoria"),
  accountId: z.string().nullable().optional(),
  subAccountId: z.string().nullable().optional(),
  category: z.string().nullable().optional(),
  subCategory: z.string().nullable().optional(),
  date: isoDateString.optional(),
  sourceModule: z.string().nullable().optional(),
  sourceId: z.string().nullable().optional(),
  isRecurring: z.boolean().optional().default(false),
  notes: z.string().nullable().optional(),
  transferToAccountId: z.string().nullable().optional(),
  transferToSubAccountId: z.string().nullable().optional(),
  excludeFromBudget: z.boolean().nullable().optional().default(false),
  receiptUrl: z.string().nullable().optional(),
});

export const transactionUpdateSchema = z.object({
  type: z.enum(["income", "expense", "transfer"]).optional(),
  amount: z.number().positive().optional(),
  description: z.string().optional(),
  accountId: z.string().nullable().optional(),
  subAccountId: z.string().nullable().optional(),
  category: z.string().nullable().optional(),
  subCategory: z.string().nullable().optional(),
  date: isoDateString.optional(),
  notes: z.string().nullable().optional(),
  isRecurring: z.boolean().optional(),
  excludeFromBudget: z.boolean().nullable().optional(),
  receiptUrl: z.string().nullable().optional(),
  transferToAccountId: z.string().nullable().optional(),
  transferToSubAccountId: z.string().nullable().optional(),
});

// ============================================
// BUDGETS
// ============================================

export const budgetCreateSchema = z.object({
  type: z.enum(["income", "expense"]),
  category: z.string().min(1, "La categoría es obligatoria"),
  subCategory: z.string().nullable().optional(),
  amount: z.number().positive("El monto debe ser positivo"),
  period: z.string().optional().default("monthly"),
  icon: z.string().nullable().optional(),
  color: z.string().nullable().optional(),
});

export const budgetUpdateSchema = z.object({
  type: z.enum(["income", "expense"]).optional(),
  category: z.string().optional(),
  subCategory: z.string().nullable().optional(),
  amount: z.number().optional(),
  spent: z.number().optional(),
  period: z.string().optional(),
  icon: z.string().nullable().optional(),
  color: z.string().nullable().optional(),
});

// ============================================
// DEBTS
// ============================================

export const debtCreateSchema = z.object({
  type: z.enum(["credit_card", "store_card", "personal_loan", "auto_loan", "mortgage", "student_loan", "informal_loan", "loan", "other"]),
  name: z.string().min(1, "El nombre es obligatorio"),
  color: z.string().optional().default("#EF4444"),
  icon: z.string().nullable().optional(),
  bank: z.string().nullable().optional(),
  totalAmount: z.number().positive("El monto total debe ser positivo"),
  currentBalance: z.number().optional(),
  interestRate: z.number().nullable().optional(),
  cutoffDate: z.number().nullable().optional(),
  paymentDate: z.number().nullable().optional(),
  monthlyPayment: z.number().nullable().optional(),
  remainingPayments: z.number().nullable().optional(),
  startDate: isoDateString.nullable().optional(),
  endDate: isoDateString.nullable().optional(),
  paymentType: z.string().nullable().optional(),
  otherCharges: z.number().nullable().optional(),
  category: z.string().nullable().optional(),
  subCategory: z.string().nullable().optional(),
  accountId: z.string().nullable().optional(),
  subAccountId: z.string().nullable().optional(),
});

export const debtUpdateSchema = z.object({
  type: z.enum(["credit_card", "store_card", "personal_loan", "auto_loan", "mortgage", "student_loan", "informal_loan", "loan", "other"]).optional(),
  name: z.string().optional(),
  color: z.string().optional(),
  icon: z.string().nullable().optional(),
  bank: z.string().nullable().optional(),
  totalAmount: z.number().optional(),
  currentBalance: z.number().optional(),
  interestRate: z.number().nullable().optional(),
  cutoffDate: z.number().nullable().optional(),
  paymentDate: z.number().nullable().optional(),
  monthlyPayment: z.number().nullable().optional(),
  remainingPayments: z.number().nullable().optional(),
  startDate: isoDateString.nullable().optional(),
  endDate: isoDateString.nullable().optional(),
  paymentType: z.string().nullable().optional(),
  otherCharges: z.number().nullable().optional(),
  category: z.string().nullable().optional(),
  subCategory: z.string().nullable().optional(),
  accountId: z.string().nullable().optional(),
  subAccountId: z.string().nullable().optional(),
});

export const debtPaySchema = z.object({
  interestRates: z.record(z.string(), z.number()).optional().default({}),
  selectedInstallmentIds: z.array(z.string()).nullable().optional(),
  confirmedCapital: z.record(z.string(), z.number()).optional().default({}),
  confirmedInterest: z.record(z.string(), z.number()).optional().default({}),
  confirmedOtherCharges: z.record(z.string(), z.number()).optional().default({}),
  // F-60 · total real pagado por cuota: es el valor que sale de la cuenta.
  confirmedTotals: z.record(z.string(), z.number()).optional().default({}),
  payAccountId: z.string().nullable().optional(),
  paySubAccountId: z.string().nullable().optional(),
});

export const debtAbonoSchema = z.object({
  payments: z.array(z.object({
    installmentId: z.string().min(1),
    amount: z.number().positive("El monto del abono debe ser positivo"),
  })).min(1, "Debe haber al menos un pago"),
  accountId: z.string().min(1, "La cuenta es obligatoria"),
  subAccountId: z.string().nullable().optional(),
  date: isoDateString.optional(),
});

export const debtReverseAbonoSchema = z.object({
  abonoId: z.string().min(1, "El ID del abono es obligatorio"),
});

export const debtInstallmentCreateSchema = z.object({
  description: z.string().min(1, "La descripción es obligatoria"),
  totalAmount: z.number().positive("El monto total debe ser positivo"),
  totalInstallments: z.number().int().positive("Debe tener al menos 1 cuota"),
  purchaseDate: isoDateString.optional(),
  accountId: z.string().nullable().optional(),
  subAccountId: z.string().nullable().optional(),
  category: z.string().nullable().optional(),
  subCategory: z.string().nullable().optional(),
});

// ============================================
// INSTALLMENTS
// ============================================

export const installmentUpdateSchema = z.object({
  description: z.string().optional(),
  accountId: z.string().nullable().optional(),
  subAccountId: z.string().nullable().optional(),
  category: z.string().nullable().optional(),
  subCategory: z.string().nullable().optional(),
  purchaseDate: isoDateString.optional(),
  totalAmount: z.number().positive().optional(),
  totalInstallments: z.number().int().positive().optional(),
});

// ============================================
// RECURRING PAYMENTS
// ============================================

export const recurringCreateSchema = z.object({
  description: z.string().min(1, "La descripción es obligatoria"),
  amount: z.number().positive("El monto debe ser positivo"),
  type: z.enum(["expense", "transfer", "income"]).optional().default("expense"),
  accountId: z.string().nullable().optional(),
  subAccountId: z.string().nullable().optional(),
  debtId: z.string().nullable().optional(),
  destinationAccountId: z.string().nullable().optional(),
  destinationSubAccountId: z.string().nullable().optional(),
  category: z.string().nullable().optional(),
  subCategory: z.string().nullable().optional(),
  scheduledDate: isoDateString,
  frequency: z.string().optional().default("monthly"),
  notes: z.string().nullable().optional(),
  isRecurring: z.boolean().optional().default(true),
});

export const recurringUpdateSchema = z.object({
  scope: z.enum(["single", "series"]).optional(),
  description: z.string().optional(),
  amount: z.number().optional(),
  actualAmount: z.number().optional(),
  type: z.string().optional(),
  accountId: z.string().nullable().optional(),
  subAccountId: z.string().nullable().optional(),
  debtId: z.string().nullable().optional(),
  destinationAccountId: z.string().nullable().optional(),
  destinationSubAccountId: z.string().nullable().optional(),
  category: z.string().nullable().optional(),
  subCategory: z.string().nullable().optional(),
  scheduledDate: isoDateString.optional(),
  confirmedDate: isoDateString.nullable().optional(),
  status: z.string().optional(),
  frequency: z.string().optional(),
  notes: z.string().nullable().optional(),
  isRecurring: z.boolean().optional(),
});

export const recurringConfirmSchema = z.object({
  actualAmount: z.number().optional(),
  destinationAccountId: z.string().nullable().optional(),
  destinationSubAccountId: z.string().nullable().optional(),
});

// ============================================
// SAVINGS GOALS
// ============================================

export const savingsCreateSchema = z.object({
  name: z.string().min(1, "El nombre es obligatorio"),
  description: z.string().nullable().optional(),
  targetAmount: z.number().positive("El monto objetivo debe ser positivo"),
  deadline: isoDateString,
  frequency: z.enum(["mensual", "quincenal", "semanal"]),
  monthlyDay: z.number().nullable().optional(),
  biweeklyDays: z.string().nullable().optional(),
  weeklyDay: z.number().nullable().optional(),
  periodAmounts: z.string().nullable().optional(),
  sourceAccountId: z.string().nullable().optional(),
  destinationAccountId: z.string().nullable().optional(),
  linkedCDTIds: z.array(z.string()).optional().default([]),
  linkedAccountItems: z.array(z.object({
    accountId: z.string(),
    subAccountId: z.string().optional(),
  })).optional().default([]),
  icon: z.string().nullable().optional(),
  color: z.string().optional().default("#8B5CF6"),
  type: z.string().optional().default("general"),
  aiSuggestion: z.string().nullable().optional(),
});

export const savingsUpdateSchema = z.object({
  name: z.string().optional(),
  targetAmount: z.number().optional(),
  deadline: isoDateString.optional(),
  frequency: z.string().optional(),
  monthlyDay: z.number().nullable().optional(),
  biweeklyDays: z.string().nullable().optional(),
  weeklyDay: z.number().nullable().optional(),
  periodAmounts: z.string().nullable().optional(),
  sourceAccountId: z.string().nullable().optional(),
  destinationAccountId: z.string().nullable().optional(),
  linkedCDTIds: z.array(z.string()).optional(),
  linkedAccountItems: z.array(z.object({
    accountId: z.string(),
    subAccountId: z.string().optional(),
  })).optional(),
});

export const savingsContributeSchema = z.object({
  amount: z.number().positive("El monto debe ser positivo"),
  // El formulario envía `null` cuando la descripción está vacía.
  description: z.string().nullable().optional(),
  accountId: z.string().nullable().optional(),
  subAccountId: z.string().nullable().optional(),
});

export const savingsLinkAccountSchema = z.object({
  accountId: z.string().min(1, "La cuenta es obligatoria"),
  subAccountId: z.string().nullable().optional(),
});

// ============================================
// CDTS
// ============================================

export const cdtCreateSchema = z.object({
  bank: z.string().min(1, "El banco es obligatorio"),
  amount: z.number().positive("El monto debe ser positivo"),
  effectiveRate: z.number().positive("La tasa debe ser positiva"),
  startDate: isoDateString,
  endDate: isoDateString,
  termDays: z.number().optional(),
  goalId: z.string().nullable().optional(),
  accountId: z.string().nullable().optional(),
  notes: z.string().nullable().optional(),
  color: z.string().optional().default("#14B8A6"),
});

export const cdtUpdateSchema = z.object({
  bank: z.string().optional(),
  amount: z.number().optional(),
  effectiveRate: z.number().optional(),
  startDate: isoDateString.optional(),
  endDate: isoDateString.optional(),
  termDays: z.number().optional(),
  interestEarned: z.number().optional(),
  status: z.string().optional(),
  goalId: z.string().nullable().optional(),
  accountId: z.string().nullable().optional(),
  withdrawnAmount: z.number().optional(),
  withdrawnDate: isoDateString.nullable().optional(),
  notes: z.string().nullable().optional(),
  color: z.string().optional(),
});

export const cdtFinalizeSchema = z.object({
  withdrawnAmount: z.number().min(0, "El monto retirado es obligatorio"),
  destinationAccountId: z.string().min(1, "La cuenta de destino es obligatoria"),
  destinationSubAccountId: z.string().nullable().optional(),
  withdrawnDate: isoDateString.optional(),
});

// ============================================
// YIELD
// ============================================

export const yieldCreateSchema = z.object({
  accountId: z.string().nullable().optional(),
  subAccountId: z.string().nullable().optional(),
  actualYield: z.number(),
  yieldPercentage: z.number().nullable().optional(),
  projectedYield: z.number().nullable().optional(),
  parentAccountId: z.string().nullable().optional(),
  yieldRecordId: z.string().nullable().optional(),
  settlementMonth: z.string().datetime().nullable().optional(),
});

export const yieldReverseSchema = z.object({
  yieldRecordId: z.string().min(1, "El ID del registro es obligatorio"),
});

// ============================================
// VEHICLES
// ============================================

export const vehicleCreateSchema = z.object({
  name: z.string().min(1, "El nombre es obligatorio"),
  type: z.string().optional().default("motorcycle"),
  brand: z.string().nullable().optional(),
  model: z.string().nullable().optional(),
  year: z.number().nullable().optional(),
  color: z.string().nullable().optional(),
  tankCapacity: z.number().nullable().optional(),
  fuelType: z.string().optional().default("gasoline"),
  currentKm: z.number().optional().default(0),
  icon: z.string().nullable().optional(),
  plate: z.string().nullable().optional(),
  photoUrl: z.string().nullable().optional(),
});

export const vehicleUpdateSchema = z.object({
  name: z.string().optional(),
  type: z.string().optional(),
  brand: z.string().nullable().optional(),
  model: z.string().nullable().optional(),
  year: z.number().nullable().optional(),
  color: z.string().nullable().optional(),
  tankCapacity: z.number().nullable().optional(),
  fuelType: z.string().optional(),
  currentKm: z.number().optional(),
  icon: z.string().nullable().optional(),
  plate: z.string().nullable().optional(),
  photoUrl: z.string().nullable().optional(),
});

const vehicleReminderBaseObject = z.object({
  title: z.string().min(1, "El título es obligatorio"),
  description: z.string().nullable().optional(),
  category: z.string().optional().default("custom"),
  triggerMode: z.enum(["date", "km", "hybrid"]).optional().default("date"),
  dueDate: isoDateString.nullable().optional(),
  dueKm: z.number().nullable().optional(),
  warningDays: z.number().int().min(0).optional().default(7),
  warningKm: z.number().min(0).nullable().optional().default(500),
  repeatIntervalDays: z.number().int().min(1).nullable().optional(),
  repeatIntervalKm: z.number().min(1).nullable().optional(),
  isActive: z.boolean().optional().default(true),
  completedAt: isoDateString.nullable().optional(),
  completedKm: z.number().nullable().optional(),
});

export const vehicleReminderCreateSchema = vehicleReminderBaseObject.superRefine((data, ctx) => {
  if ((data.triggerMode === "date" || data.triggerMode === "hybrid") && !data.dueDate) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["dueDate"],
      message: "La fecha es obligatoria para este recordatorio",
    });
  }
  if ((data.triggerMode === "km" || data.triggerMode === "hybrid") && data.dueKm == null) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["dueKm"],
      message: "El kilometraje es obligatorio para este recordatorio",
    });
  }
});
export const vehicleReminderUpdateSchema = vehicleReminderBaseObject.partial().superRefine((data, ctx) => {
  if (data.triggerMode === "date" && data.dueDate === null) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["dueDate"],
      message: "La fecha no puede quedar vacía en un recordatorio por fecha",
    });
  }
  if (data.triggerMode === "km" && data.dueKm == null) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["dueKm"],
      message: "El kilometraje no puede quedar vacío en un recordatorio por kilometraje",
    });
  }
});

export const fuelLogCreateSchema = z.object({
  date: isoDateString.optional(),
  km: z.number().optional(),
  amount: z.number().positive("El monto es obligatorio"),
  pricePerGallon: z.number().positive("El precio por galón es obligatorio"),
  isFullTank: z.boolean().optional().default(true),
  station: z.string().nullable().optional(),
  // ── Finance integration ──
  paymentType: z.enum(["account", "credit_card"]).optional().default("account"),
  accountId: z.string().nullable().optional(),
  subAccountId: z.string().nullable().optional(),
  debtId: z.string().nullable().optional(),
  installmentCount: z.number().int().min(1).nullable().optional(),
  notes: z.string().nullable().optional(),
});

export const fuelLogUpdateSchema = z.object({
  date: isoDateString.optional(),
  km: z.number().optional(),
  amount: z.number().optional(),
  pricePerGallon: z.number().optional(),
  isFullTank: z.boolean().optional(),
  station: z.string().nullable().optional(),
  // ── Finance integration ──
  paymentType: z.enum(["account", "credit_card"]).optional(),
  accountId: z.string().nullable().optional(),
  subAccountId: z.string().nullable().optional(),
  debtId: z.string().nullable().optional(),
  installmentCount: z.number().int().min(1).nullable().optional(),
  notes: z.string().nullable().optional(),
});

export const maintenanceCreateSchema = z.object({
  type: z.string().optional().default("general"),
  description: z.string().min(1, "La descripción es obligatoria"),
  cost: z.number().positive("El costo es obligatorio"),
  km: z.number().optional(),
  date: isoDateString.optional(),
  repeatIntervalKm: z.number().positive().nullable().optional(),
  nextDueKm: z.number().nullable().optional(),
  nextDueDate: isoDateString.nullable().optional(),
  reminderEnabled: z.boolean().optional().default(true),
  // ── Itemized list ──
  items: z.array(z.object({
    name: z.string().min(1),
    typeKey: z.string().nullable().optional(),
    scheduleReminder: z.boolean().optional(),
    reminderIntervalKm: z.number().min(0).nullable().optional(),
    reminderIntervalDays: z.number().int().min(0).nullable().optional(),
    reminderWarningKm: z.number().min(0).nullable().optional(),
    quantity: z.number().positive().default(1),
    unitPrice: z.number().positive("El precio unitario es obligatorio"),
    totalPrice: z.number().positive(),
    notes: z.string().nullable().optional(),
  })).optional(),
  // ── Finance integration ──
  paymentType: z.enum(["account", "credit_card"]).optional().default("account"),
  accountId: z.string().nullable().optional(),
  subAccountId: z.string().nullable().optional(),
  debtId: z.string().nullable().optional(),
  installmentCount: z.number().int().min(1).nullable().optional(),
});

export const maintenanceUpdateSchema = z.object({
  type: z.string().optional(),
  description: z.string().optional(),
  cost: z.number().optional(),
  km: z.number().optional(),
  date: isoDateString.optional(),
  repeatIntervalKm: z.number().positive().nullable().optional(),
  nextDueKm: z.number().nullable().optional(),
  nextDueDate: isoDateString.nullable().optional(),
  reminderEnabled: z.boolean().optional(),
  // ── Itemized list ──
  items: z.array(z.object({
    id: z.string().optional(), // existing item id for updates
    name: z.string().min(1),
    typeKey: z.string().nullable().optional(),
    scheduleReminder: z.boolean().optional(),
    reminderIntervalKm: z.number().min(0).nullable().optional(),
    reminderIntervalDays: z.number().int().min(0).nullable().optional(),
    reminderWarningKm: z.number().min(0).nullable().optional(),
    quantity: z.number().positive().default(1),
    unitPrice: z.number().positive(),
    totalPrice: z.number().positive(),
    notes: z.string().nullable().optional(),
  })).optional(),
  // ── Finance integration ──
  paymentType: z.enum(["account", "credit_card"]).optional(),
  accountId: z.string().nullable().optional(),
  subAccountId: z.string().nullable().optional(),
  debtId: z.string().nullable().optional(),
  installmentCount: z.number().int().min(1).nullable().optional(),
});

// ============================================
// VEHICLE DOCUMENTS (SOAT, Tecnomecánica, etc.)
// ============================================

export const vehicleDocumentCreateSchema = z.object({
  type: z.string().min(1, "El tipo de documento es obligatorio"),
  documentNumber: z.string().nullable().optional(),
  issueDate: isoDateString,
  expiryDate: isoDateString,
  cost: z.number().min(0).optional().default(0),
  skipFinanceEntry: z.boolean().optional().default(false),
  reminderDays: z.number().int().min(1).default(30),
  reminderEnabled: z.boolean().optional().default(true),
  // ── Finance integration ──
  paymentType: z.enum(["account", "credit_card"]).optional().default("account"),
  accountId: z.string().nullable().optional(),
  subAccountId: z.string().nullable().optional(),
  debtId: z.string().nullable().optional(),
  installmentCount: z.number().int().min(1).nullable().optional(),
  notes: z.string().nullable().optional(),
});

export const vehicleDocumentUpdateSchema = z.object({
  type: z.string().optional(),
  documentNumber: z.string().nullable().optional(),
  issueDate: isoDateString.optional(),
  expiryDate: isoDateString.optional(),
  cost: z.number().min(0).optional(),
  skipFinanceEntry: z.boolean().optional().default(false),
  reminderDays: z.number().int().min(1).optional(),
  reminderEnabled: z.boolean().optional(),
  paymentType: z.enum(["account", "credit_card"]).optional(),
  accountId: z.string().nullable().optional(),
  subAccountId: z.string().nullable().optional(),
  debtId: z.string().nullable().optional(),
  installmentCount: z.number().int().min(1).nullable().optional(),
  notes: z.string().nullable().optional(),
});

// ============================================
// VEHICLE PAYMENT DEFAULTS
// ============================================

export const vehiclePaymentDefaultSchema = z.object({
  paymentType: z.enum(["account", "credit_card"]).default("account"),
  accountId: z.string().nullable().optional(),
  subAccountId: z.string().nullable().optional(),
  debtId: z.string().nullable().optional(),
  installmentCount: z.number().int().min(1).nullable().optional(),
});

// ============================================
// FUEL PRICES
// ============================================

export const fuelPriceCreateSchema = z.object({
  fuelType: z.string().optional().default("gasoline"),
  pricePerGallon: z.number().positive("El precio por galón es obligatorio"),
});

// ============================================
// MEDICATIONS
// ============================================

export const medicationCreateSchema = z.object({
  name: z.string().min(1, "El nombre es obligatorio"),
  dosage: z.string().optional().default(""),
  frequency: z.string().optional().default("daily"),
  customSchedule: z.any().nullable().optional(),
  disease: z.string().nullable().optional(),
  howToTake: z.string().nullable().optional(),
  startDate: isoDateString.nullable().optional(),
  endDate: isoDateString.nullable().optional(),
  isActive: z.boolean().optional().default(true),
  reminderEnabled: z.boolean().optional().default(true),
  reminderTimes: z.array(z.string()).nullable().optional(),
  stockQuantity: z.number().min(0).nullable().optional(),
  stockUnit: z.string().optional().default("unit"),
  doseQuantity: z.number().min(0).nullable().optional(),
  lowStockThreshold: z.number().min(0).nullable().optional(),
});

export const medicationUpdateSchema = z.object({
  name: z.string().optional(),
  dosage: z.string().optional(),
  frequency: z.string().optional(),
  customSchedule: z.any().nullable().optional(),
  disease: z.string().nullable().optional(),
  howToTake: z.string().nullable().optional(),
  startDate: isoDateString.nullable().optional(),
  endDate: isoDateString.nullable().optional(),
  isActive: z.boolean().optional(),
  reminderEnabled: z.boolean().optional(),
  reminderTimes: z.array(z.string()).nullable().optional(),
  stockQuantity: z.number().min(0).nullable().optional(),
  stockUnit: z.string().optional(),
  doseQuantity: z.number().min(0).nullable().optional(),
  lowStockThreshold: z.number().min(0).nullable().optional(),
});

export const medicationTakeSchema = z.object({
  quantity: z.number().positive().optional().default(1),
  takenAt: isoDateString.optional(),
  /** Si se envía, se aplica a esa toma concreta en vez de buscar la del día. */
  occurrenceId: z.string().min(1).optional(),
});

// ============================================
// SALUD — TOMAS (DoseOccurrence)
// ============================================

/** Acción sobre una toma. `snooze` usa minutos (una sola unidad en todo el módulo). */
export const doseActionSchema = z.object({
  action: z.enum(["take", "skip", "snooze", "dismiss", "reopen"]),
  dose: z.number().positive().optional(),
  /** Solo para `snooze`: 5, 10 o 15 minutos. */
  minutes: z.number().int().positive().max(60).optional(),
  note: z.string().max(500).nullable().optional(),
  at: isoDateString.optional(),
});

/** Toma a demanda (PRN): "me tomé una porque me dolía". */
export const doseAsNeededSchema = z.object({
  medicationId: z.string().min(1),
  dose: z.number().positive().optional(),
  note: z.string().max(500).nullable().optional(),
  at: isoDateString.optional(),
});

/** Reposición de stock de un medicamento. */
export const medicationStockSchema = z.object({
  amount: z.number().refine((value) => value !== 0, "La cantidad no puede ser 0"),
  reason: z.enum(["refill", "adjustment", "order_delivery"]).optional(),
  note: z.string().max(500).nullable().optional(),
});

/**
 * Excepción puntual de un día: mover la hora, cambiar la dosis o saltar el día.
 * No modifica la recurrencia del medicamento.
 */
export const doseOverrideSchema = z
  .object({
    day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Formato esperado YYYY-MM-DD"),
    type: z.enum(["modify_time", "modify_dose", "skip_day"]),
    times: z
      .array(z.string().regex(/^\d{1,2}:\d{2}$/, "Hora inválida (HH:mm)"))
      .min(1)
      .max(6)
      .optional(),
    dose: z.number().positive().max(100).optional(),
    note: z.string().max(500).nullable().optional(),
  })
  .refine((value) => value.type !== "modify_time" || (value.times?.length ?? 0) > 0, {
    message: "Para mover la hora hay que indicar al menos una",
    path: ["times"],
  })
  .refine((value) => value.type !== "modify_dose" || value.dose != null, {
    message: "Para cambiar la dosis hay que indicar el valor",
    path: ["dose"],
  });

// ============================================
// APPOINTMENTS
// ============================================

export const appointmentCreateSchema = z.object({
  doctorName: z.string().nullable().optional(),
  specialty: z.string().nullable().optional(),
  location: z.string().nullable().optional(),
  date: isoDateString,
  notes: z.string().nullable().optional(),
  reminderEnabled: z.boolean().optional().default(true),
  status: z.string().optional().default("scheduled"),
  copayAmount: z.number().min(0).nullable().optional(),
  accountId: z.string().nullable().optional(),
  subAccountId: z.string().nullable().optional(),
  debtId: z.string().nullable().optional(),
  authorizationId: z.string().nullable().optional(),
  supportUrl: z.string().nullable().optional(),
  supportType: z.string().nullable().optional(),
});

export const appointmentUpdateSchema = z.object({
  doctorName: z.string().nullable().optional(),
  specialty: z.string().nullable().optional(),
  location: z.string().nullable().optional(),
  date: isoDateString.optional(),
  notes: z.string().nullable().optional(),
  reminderEnabled: z.boolean().optional(),
  status: z.string().optional(),
  copayAmount: z.number().min(0).nullable().optional(),
  accountId: z.string().nullable().optional(),
  subAccountId: z.string().nullable().optional(),
  debtId: z.string().nullable().optional(),
  authorizationId: z.string().nullable().optional(),
  supportUrl: z.string().nullable().optional(),
  supportType: z.string().nullable().optional(),
});

export const medicalOrderItemSchema = z.object({
  medicationId: z.string().nullable().optional(),
  name: z.string().min(1),
  prescribedQty: z.number().positive(),
  deliveredQty: z.number().min(0).optional().default(0),
  unit: z.string().optional().default("unit"),
  monthlyDose: z.number().min(0).nullable().optional(),
  notes: z.string().nullable().optional(),
});

export const medicalOrderCreateSchema = z.object({
  appointmentId: z.string().nullable().optional(),
  orderNumber: z.string().nullable().optional(),
  title: z.string().min(1),
  issueDate: isoDateString.optional(),
  nextClaimDate: isoDateString.nullable().optional(),
  notes: z.string().nullable().optional(),
  receiptUrl: z.string().nullable().optional(),
  receiptThumbnail: z.string().nullable().optional(),
  items: z.array(medicalOrderItemSchema).min(1).optional(),
});

export const medicalOrderUpdateSchema = z.object({
  appointmentId: z.string().nullable().optional(),
  orderNumber: z.string().nullable().optional(),
  title: z.string().optional(),
  status: z.string().optional(),
  issueDate: isoDateString.optional(),
  nextClaimDate: isoDateString.nullable().optional(),
  notes: z.string().nullable().optional(),
  receiptUrl: z.string().nullable().optional(),
  receiptThumbnail: z.string().nullable().optional(),
  items: z.array(medicalOrderItemSchema).optional(),
});

// ============================================
// PANTRY
// ============================================

export const pantryCreateSchema = z.object({
  name: z.string().min(1, "El nombre es obligatorio"),
  category: z.string().optional().default("other"),
  quantity: z.number().optional().default(0),
  unit: z.string().optional().default("unit"),
  expirationDate: isoDateString.nullable().optional(),
  purchaseDate: isoDateString.nullable().optional(),
  purchasePrice: z.number().nullable().optional(),
  minStock: z.number().nullable().optional(),
  // ── Módulo Nevera ──
  location: z.enum(["nevera", "alacena", "congelador"]).optional().default("nevera"),
  targetQuantity: z.number().nonnegative().nullable().optional(),
  unitWeightFactor: z.number().positive().nullable().optional(),
  priceUnitId: z.string().nullable().optional(),
  defaultUnitId: z.string().nullable().optional(),
  multiplyQuantity: z.boolean().optional(),
  isFavorite: z.boolean().optional(),
  notes: z.string().optional(),
  sortOrder: z.number().int().optional(),
  /** Declara la cantidad inicial como movimiento `in` (regla: el stock nunca se escribe directo). */
  recordInitialMovement: z.boolean().optional(),
  note: z.string().optional(),
});

export const pantryUpdateSchema = z.object({
  name: z.string().optional(),
  category: z.string().optional(),
  quantity: z.number().optional(),
  unit: z.string().optional(),
  expirationDate: isoDateString.nullable().optional(),
  purchaseDate: isoDateString.nullable().optional(),
  purchasePrice: z.number().nullable().optional(),
  minStock: z.number().nullable().optional(),
  // ── Módulo Nevera ──
  location: z.enum(["nevera", "alacena", "congelador"]).optional(),
  targetQuantity: z.number().nonnegative().nullable().optional(),
  unitWeightFactor: z.number().positive().nullable().optional(),
  priceUnitId: z.string().nullable().optional(),
  defaultUnitId: z.string().nullable().optional(),
  multiplyQuantity: z.boolean().optional(),
  isFavorite: z.boolean().optional(),
  isActive: z.boolean().optional(),
  notes: z.string().optional(),
  sortOrder: z.number().int().optional(),
});

/** Ajuste manual del stock (recuento físico o corrección). Genera un movimiento. */
export const pantryAdjustSchema = z.object({
  /** Delta a aplicar. Positivo suma, negativo resta. */
  delta: z.number().refine((v) => v !== 0, "El ajuste no puede ser 0"),
  reason: z.string().min(1, "Indica el motivo del ajuste"),
});

/** Consumo: descuenta del inventario. `waste` = merma (vencido, dañado). */
export const pantryConsumeSchema = z.object({
  quantity: z.number().positive("La cantidad debe ser mayor que 0"),
  type: z.enum(["out", "waste"]).optional().default("out"),
  note: z.string().optional(),
});

/** Generación de lista de compra desde los faltantes de la Nevera. */
export const pantryRestockSchema = z.object({
  name: z.string().optional(),
  storeName: z.string().nullable().optional(),
  purpose: z.string().nullable().optional(),
  /** Solo estos productos; si se omite, todos los que tengan faltante. */
  itemIds: z.array(z.string()).optional(),
  /** Incluir los que están bajo el objetivo, no solo agotados y bajo mínimo. */
  includeRunningLow: z.boolean().optional().default(true),
});

// ============================================
// SHOPPING LISTS
// ============================================

export const shoppingListCreateSchema = z.object({
  name: z.string().optional().default("Lista de Mercado"),
  profileId: z.string().nullable().optional(),
  storeName: z.string().nullable().optional(),
  purpose: z.string().nullable().optional(),
});

export const shoppingListUpdateSchema = z.object({
  name: z.string().optional(),
  status: z.string().optional(),
  profileId: z.string().nullable().optional(),
  storeName: z.string().nullable().optional(),
  purpose: z.string().nullable().optional(),
  purchaseDate: isoDateString.nullable().optional(),
});

export const shoppingItemCreateSchema = z.object({
  name: z.string().min(1, "El nombre es obligatorio"),
  quantity: z.number().optional().default(1),
  unit: z.string().optional().default("unit"),
  estimatedPrice: z.number().nullable().optional(),
  pantryItemId: z.string().nullable().optional(),
  /** Unidad en que la tienda cobra (250 g de algo que se cobra por kg). */
  priceUnitId: z.string().nullable().optional(),
  multiplyQuantity: z.boolean().optional(),
  isStock: z.boolean().optional(),
  /** Descuento de la tienda en ESTE producto (no el total de la compra). */
  discountType: z.enum(["FIXED", "PERCENT"]).nullable().optional(),
  discountValue: z.number().nonnegative().nullable().optional(),
});

export const shoppingItemUpdateSchema = z.object({
  name: z.string().optional(),
  quantity: z.number().optional(),
  unit: z.string().optional(),
  estimatedPrice: z.number().nullable().optional(),
  actualPrice: z.number().nullable().optional(),
  isPurchased: z.boolean().optional(),
  checked: z.boolean().optional(),
  addedToCart: z.boolean().optional(),
  priceUnitId: z.string().nullable().optional(),
  multiplyQuantity: z.boolean().optional(),
  isStock: z.boolean().optional(),
});

export const shoppingGenerateSchema = z.object({
  name: z.string().optional(),
  profileId: z.string().nullable().optional(),
  storeName: z.string().nullable().optional(),
  purpose: z.string().nullable().optional(),
});

export const shoppingListConfirmSchema = z.object({
  paymentType: z.enum(["account", "credit_card"]),
  accountId: z.string().nullable().optional(),
  subAccountId: z.string().nullable().optional(),
  debtId: z.string().nullable().optional(),
  installmentCount: z.number().int().min(1).nullable().optional(),
  purchaseDate: isoDateString.nullable().optional(),
  storeName: z.string().nullable().optional(),
  purpose: z.string().nullable().optional(),
  description: z.string().nullable().optional(),
  // "Convertir a stock" (fila-edit): selected items with their (stepper) quantities,
  // plus whether to write the bought amount as the pantry item's minStock.
  items: z
    .array(
      z.object({
        id: z.string(),
        quantity: z.number().min(0),
      })
    )
    .optional(),
  minMode: z.boolean().optional(),
  /** Descuento TOTAL de esta confirmación (por tienda), fijo o porcentual. */
  totalDiscountType: z.enum(["FIXED", "PERCENT"]).nullable().optional(),
  totalDiscountValue: z.number().nonnegative().nullable().optional(),
});

// ============================================
// HEALTH PROFILES
// ============================================

export const healthProfileCreateSchema = z.object({
  name: z.string().min(1, "El nombre es obligatorio"),
  type: z.string().optional().default("owner"),
  diseases: z.array(z.string()).nullable().optional(),
  restrictions: z.array(z.string()).nullable().optional(),
  aiRestrictions: z.array(z.string()).nullable().optional(),
});

export const healthProfileUpdateSchema = z.object({
  name: z.string().optional(),
  type: z.string().optional(),
  diseases: z.array(z.string()).nullable().optional(),
  restrictions: z.array(z.string()).nullable().optional(),
  aiRestrictions: z.array(z.string()).nullable().optional(),
});

// ============================================
// PAYROLL
// ============================================

const scheduleSchema = z.object({
  day: z.number().optional(),
  dayOfWeek: z.number().optional(),
  amount: z.number().positive("El monto del horario debe ser positivo"),
});

export const payrollCreateSchema = z.object({
  description: z.string().optional().default("Sueldo"),
  frequency: z.enum(["monthly", "biweekly", "weekly"]),
  schedules: z.array(scheduleSchema).min(1, "Debe haber al menos un horario"),
  accountId: z.string().min(1, "La cuenta es obligatoria"),
  subAccountId: z.string().nullable().optional(),
  category: z.string().optional().default("Sueldo"),
  subCategory: z.string().nullable().optional(),
  adjustToBusinessDay: z.boolean().optional().default(false),
  businessDayDirection: z.enum(["before", "after"]).optional().default("before"),
});

export const payrollUpdateSchema = z.object({
  description: z.string().optional(),
  frequency: z.enum(["monthly", "biweekly", "weekly"]).optional(),
  schedules: z.array(scheduleSchema).optional(),
  accountId: z.string().optional(),
  subAccountId: z.string().nullable().optional(),
  category: z.string().optional(),
  subCategory: z.string().nullable().optional(),
  adjustToBusinessDay: z.boolean().optional(),
  businessDayDirection: z.enum(["before", "after"]).optional(),
});

// ============================================
// SETTINGS
// ============================================

export const settingsUpdateSchema = z.object({
  theme: z.enum(["light", "dark", "oled", "system"]).optional(),
  budgetCutoffDay: z.number().int().min(1).max(31).optional(),
  /** Segundo día de corte (solo en modo semimonthly). */
  budgetCutoffDay2: z.number().int().min(1).max(31).optional(),
  /** Ciclo del presupuesto: mensual o quincenal. */
  budgetCycleMode: z.enum(["monthly", "semimonthly"]).optional(),
  respectHolidays: z.boolean().optional(),
  /** F-01 · Captura por SMS (opt-in). */
  smsCaptureEnabled: z.boolean().optional(),
  /** F-22 · Captura por correo (opt-in). */
  inboxEmailEnabled: z.boolean().optional(),
  /** F-51 · Presentación. */
  showDecimals: z.boolean().optional(),
  weekStartsOn: z.number().int().min(0).max(1).optional(),
  countryCode: z.string().optional(),
  notificationsEnabled: z.boolean().optional(),
  lockOnResume: z.boolean().optional(),
  pinEnabled: z.boolean().optional(),
  biometricEnabled: z.boolean().optional(),
  /** Minutos antes de volver a pedir desbloqueo. -1 = nunca bloquear al volver. */
  lockGraceMinutes: z.number().int().min(-1).max(1440).optional(),
  /** Hora (0-23) a la que empieza el día lógico del módulo Salud. */
  therapyDayStartHour: z.number().int().min(0).max(23).optional(),
});

export const importSchema = z.object({
  rows: z.array(z.object({
    modulo: z.string(),
    campo1: z.string(),
    campo2: z.string().optional(),
    campo3: z.string().optional(),
    campo4: z.string().optional(),
    campo5: z.string().optional(),
    campo6: z.string().optional(),
    campo7: z.string().optional(),
    campo8: z.string().optional(),
  })).min(1, "Debe haber al menos una fila"),
});

// ============================================
// CATEGORIES
// ============================================

export const categoryUpdateSchema = z.object({
  type: z.enum(["income", "expense"]),
  oldCategory: z.string().min(1),
  oldSubCategory: z.string().nullable().optional(),
  newCategory: z.string().min(1),
  newSubCategory: z.string().nullable().optional(),
});

export const categoryDeleteSchema = z.object({
  type: z.enum(["income", "expense"]),
  category: z.string().min(1),
  subCategory: z.string().nullable().optional(),
});

export const categoryCreateSchema = z.object({
  type: z.enum(["income", "expense"]),
  name: z.string().min(1, "El nombre es obligatorio"),
  icon: z.string().nullable().optional(),
  color: z.string().nullable().optional(),
});

export const categoryRuleUpdateSchema = z.object({
  type: z.enum(["income", "expense"]),
  category: z.string().min(1, "La categoría es obligatoria"),
  subCategory: z.string().nullable().optional(),
  countsForEmergencyIncome: z.boolean().optional(),
  isFixedExpense: z.boolean().optional(),
});

// ============================================
// USER ONBOARDING
// ============================================

export const onboardingSchema = z.object({
  currency: z.string().optional(),
  onboardingCompleted: z.boolean().optional(),
  name: z.string().optional(),
});

// ── F-43 · Grupos de categorías ──
export const categoryGroupCreateSchema = z.object({
  name: z.string().min(1, "El nombre es obligatorio").max(60),
  type: z.enum(["expense", "income"]).optional().default("expense"),
  color: z.string().nullable().optional(),
  icon: z.string().nullable().optional(),
  categories: z.array(z.string().min(1)).max(100).optional().default([]),
});

export const categoryGroupUpdateSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).max(60).optional(),
  color: z.string().nullable().optional(),
  icon: z.string().nullable().optional(),
  categories: z.array(z.string().min(1)).max(100).optional(),
});

export const categoryGroupDeleteSchema = z.object({
  id: z.string().min(1),
});
// ── F-49 · Bandeja de entrada ──
export const inboxCreateSchema = z.object({
  rawText: z.string().min(1, "El texto es obligatorio").max(4000),
  source: z.enum(["sms", "email", "voice", "notification", "manual"]).optional().default("manual"),
  /**
   * Fecha real del mensaje (ISO o milisegundos). Los SMS llegan con días de
   * antigüedad: sin esto la bandeja mostraba "Hoy" en mensajes de la semana
   * pasada y las fechas sin año se resolvían contra el día equivocado.
   */
  capturedAt: z.union([z.string(), z.number()]).optional().nullable(),
});

export const inboxUpdateSchema = z.object({
  id: z.string().min(1),
  status: z.enum(["accepted", "dismissed"]),
  transactionId: z.string().min(1).optional().nullable(),
  notes: z.string().max(500).optional().nullable(),
});

export const inboxDeleteSchema = z.object({
  id: z.string().min(1),
});
// ── F-36 · Reglas de captura ──
export const inboxRuleCreateSchema = z.object({
  name: z.string().min(1).max(80),
  contains: z.string().min(2, "El texto a buscar es muy corto").max(120),
  category: z.string().max(80).optional().nullable(),
  subCategory: z.string().max(80).optional().nullable(),
  accountId: z.string().min(1).optional().nullable(),
  type: z.enum(["expense", "income", "transfer"]).optional().nullable(),
  priority: z.number().int().min(0).max(999).optional(),
  active: z.boolean().optional(),
});

export const inboxRuleUpdateSchema = inboxRuleCreateSchema.partial().extend({
  id: z.string().min(1),
});

export const inboxRuleDeleteSchema = z.object({
  id: z.string().min(1),
});
