/**
 * Ayuda para validaciones visibles.
 *
 * Un botón deshabilitado sin explicación deja al usuario adivinando qué falta.
 * Los formularios declaran sus campos obligatorios y este helper arma la lista
 * de los que aún están vacíos para mostrarla junto al botón.
 */

export interface RequiredFieldCheck {
  label: string;
  missing: boolean;
}

export function missingRequiredFields(fields: RequiredFieldCheck[]): string[] {
  return fields.filter((field) => field.missing).map((field) => field.label);
}

export function missingFieldsMessage(labels: string[]): string | null {
  if (labels.length === 0) return null;
  if (labels.length === 1) return `Falta completar: ${labels[0]}.`;
  return `Falta completar: ${labels.slice(0, -1).join(", ")} y ${labels[labels.length - 1]}.`;
}
