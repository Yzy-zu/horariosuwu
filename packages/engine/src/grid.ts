/**
 * Rejilla semanal del motor: lunes a viernes, 07:00–20:00, celdas de 1 hora.
 * Una celda se identifica con un entero 0..64 (día * 13 + franja).
 */
export const DAYS = 5;
export const SLOTS_PER_DAY = 13;
export const FIRST_HOUR = 7;
export const CELLS = DAYS * SLOTS_PER_DAY;
export const DAY_NAMES = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes'] as const;

export const cell = (day: number, slot: number): number => day * SLOTS_PER_DAY + slot;
export const dayOf = (c: number): number => Math.floor(c / SLOTS_PER_DAY);
export const slotOf = (c: number): number => c % SLOTS_PER_DAY;
export const hourLabel = (slot: number): string => `${String(FIRST_HOUR + slot).padStart(2, '0')}:00`;
export const cellLabel = (c: number): string => `${DAY_NAMES[dayOf(c)]} ${hourLabel(slotOf(c))}`;
