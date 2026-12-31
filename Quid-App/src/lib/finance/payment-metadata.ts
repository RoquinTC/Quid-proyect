/**
 * F-70b · Metadatos internos de los pagos de deuda.
 *
 * Los pagos de cuotas, tarjeta y abonos necesitan recordar qué cuotas se
 * pagaron para poder reversarlos y para mostrar el desglose. Antes ese payload
 * (`installmentIds:... | [{...}]`) vivía dentro de `Transaction.notes`, así que
 * aparecía en el campo de Notas, se podía editar y se mostraba como texto crudo.
 *
 * Ahora se guarda aparte en `Transaction.internalMeta` (JSON). `notes` queda
 * solo para las notas que escribió la persona. Las filas viejas que aún tienen
 * el payload en `notes` se siguen leyendo y nunca se muestran ni se editan.
 */
export type PaymentMetaDetail = {
  installmentId: string;
  description: string;
  amount: number;
  category: string | null;
  subCategory: string | null;
  currentInstallment: number;
  totalInstallments: number;
};

export type PaymentMeta =
  | {
      kind: "installment_payment";
      installmentIds: string[];
      details: PaymentMetaDetail[];
    }
  | {
      kind: "abono";
      installmentIds: string[];
      names: string[];
    };

/** Formato del payload viejo que vivía dentro de las notas. */
const INTERNAL_NOTES_PREFIX = "installmentIds:";
const LEGACY_ABONO_NOTES = /^Abono a capital:[\s\S]*\|\s*installmentIds:/;

export function isInternalNotes(notes: string | null | undefined): boolean {
  if (!notes) return false;
  const trimmed = notes.trim();
  return (
    trimmed.startsWith(INTERNAL_NOTES_PREFIX) ||
    LEGACY_ABONO_NOTES.test(trimmed)
  );
}

function cleanIds(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((entry) => (typeof entry === "string" ? entry.trim() : typeof entry === "object" && entry && "installmentId" in entry ? String((entry as { installmentId: unknown }).installmentId) : ""))
    .filter(Boolean);
}

function cleanDetails(value: unknown): PaymentMetaDetail[] {
  if (!Array.isArray(value)) return [];
  const out: PaymentMetaDetail[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== "object") continue;
    const row = entry as Record<string, unknown>;
    if (typeof row.installmentId !== "string") continue;
    out.push({
      installmentId: row.installmentId,
      description: typeof row.description === "string" ? row.description : "",
      amount: Number(row.amount) || 0,
      category: typeof row.category === "string" ? row.category : null,
      subCategory: typeof row.subCategory === "string" ? row.subCategory : null,
      currentInstallment: Number(row.currentInstallment) || 1,
      totalInstallments: Number(row.totalInstallments) || 1,
    });
  }
  return out;
}

/** Lee el JSON guardado en `Transaction.internalMeta`. */
export function parsePaymentMeta(raw: string | null | undefined): PaymentMeta | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown> | null;
    if (!parsed || typeof parsed !== "object") return null;
    if (parsed.kind === "installment_payment") {
      const details = cleanDetails(parsed.details);
      const installmentIds = cleanIds(parsed.installmentIds);
      for (const detail of details) {
        if (!installmentIds.includes(detail.installmentId)) {
          installmentIds.push(detail.installmentId);
        }
      }
      return { kind: "installment_payment", installmentIds, details };
    }
    if (parsed.kind === "abono") {
      const installmentIds = cleanIds(parsed.installmentIds);
      const names = Array.isArray(parsed.names)
        ? parsed.names.filter((n): n is string => typeof n === "string")
        : [];
      return { kind: "abono", installmentIds, names };
    }
  } catch {
    // JSON dañado: se ignora y se conserva el texto como nota normal.
  }
  return null;
}

export function serializePaymentMeta(meta: PaymentMeta): string {
  return JSON.stringify(meta);
}

/**
 * Convierte el payload viejo de `notes` a la forma estructurada. Sirve para
 * mostrar el desglose de filas antiguas y para migrarlas al editar.
 */
export function parseLegacyPaymentMeta(notes: string | null | undefined): PaymentMeta | null {
  if (!notes) return null;
  const trimmed = notes.trim();

  if (trimmed.startsWith(INTERNAL_NOTES_PREFIX)) {
    const pipeIndex = trimmed.indexOf(" | ");
    const idsPart = pipeIndex === -1 ? trimmed : trimmed.slice(0, pipeIndex);
    const rest = pipeIndex === -1 ? "" : trimmed.slice(pipeIndex + 3);
    const installmentIds = idsPart
      .slice(INTERNAL_NOTES_PREFIX.length)
      .split(",")
      .map((id) => id.trim())
      .filter(Boolean);
    let details: PaymentMetaDetail[] = [];
    if (rest) {
      try {
        details = cleanDetails(JSON.parse(rest));
      } catch {
        // Formato viejo de préstamo: `Cuota 1/3 de "Descripción"`.
        const friendly = rest.match(/Cuota\s+(\d+)\/(\d+)\s+de\s+"(.+)"$/);
        if (friendly && installmentIds.length === 1) {
          details = [
            {
              installmentId: installmentIds[0],
              description: friendly[3],
              amount: 0,
              category: null,
              subCategory: null,
              currentInstallment: Number(friendly[1]) || 1,
              totalInstallments: Number(friendly[2]) || 1,
            },
          ];
        }
      }
    }
    return { kind: "installment_payment", installmentIds, details };
  }

  if (LEGACY_ABONO_NOTES.test(trimmed)) {
    const pipeIndex = trimmed.indexOf(" | ");
    if (pipeIndex === -1) {
      return { kind: "abono", installmentIds: [], names: [] };
    }
    const prefix = "Abono a capital: ".length;
    const names = trimmed
      .slice(prefix, pipeIndex)
      .split(", ")
      .map((name) => name.trim())
      .filter(Boolean);
    const idsPart = trimmed.slice(pipeIndex + 3);
    const match = idsPart.match(/installmentIds:\s*(.+)/);
    const installmentIds = match
      ? match[1]
          .split(",")
          .map((id) => id.trim())
          .filter(Boolean)
      : [];
    return { kind: "abono", installmentIds, names };
  }

  return null;
}

/** Metadatos de pago, ya sea en la columna nueva o en las notas viejas. */
export function getPaymentMeta(
  notes: string | null | undefined,
  metaRaw?: string | null
): PaymentMeta | null {
  return parsePaymentMeta(metaRaw) ?? parseLegacyPaymentMeta(notes);
}

/** IDs de cuotas a los que pertenece un movimiento de deuda. */
export function getPaymentInstallmentIds(
  notes: string | null | undefined,
  metaRaw?: string | null
): string[] {
  const meta = getPaymentMeta(notes, metaRaw);
  if (meta) return meta.installmentIds;
  if (isInternalNotes(notes) && notes) {
    const match = notes.match(/installmentIds:\s*([^|]+)/);
    if (match) {
      return match[1]
        .split(",")
        .map((id) => id.trim())
        .filter(Boolean);
    }
  }
  return [];
}

/** ¿El movimiento es un pago de deuda (cuota/tarjeta/abono)? */
export function isDebtPaymentTransaction(row: {
  notes?: string | null;
  internalMeta?: string | null;
  category?: string | null;
}): boolean {
  return (
    parsePaymentMeta(row.internalMeta) !== null ||
    isInternalNotes(row.notes) ||
    row.category === "Pago Tarjeta de Crédito"
  );
}

/**
 * Notas visibles para la persona: si hay metadatos internos en `notes` (filas
 * viejas) el payload se oculta. Cuando el pago ya usa `internalMeta`, `notes`
 * es una nota normal y se devuelve tal cual.
 */
export function getUserNotes(
  notes: string | null | undefined,
  metaRaw?: string | null
): string | null {
  if (parsePaymentMeta(metaRaw)) return notes?.trim() ? notes : null;
  if (isInternalNotes(notes)) return null;
  return notes?.trim() ? notes : null;
}
