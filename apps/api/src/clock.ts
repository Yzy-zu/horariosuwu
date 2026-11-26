export type Clock = () => Date;

/** Hora local del campus como 'AAAA-MM-DDTHH:MM' (América/Ciudad_de_México). */
export function campusNow(clock: Clock): string {
  const p = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'America/Mexico_City', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).format(clock());
  return p.replace(' ', 'T');
}

export function addMinutes(local: string, min: number): string {
  const [d, t] = local.split('T');
  const [y, m, day] = d.split('-').map(Number);
  const [hh, mm] = t.split(':').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, day, hh, mm + min));
  return dt.toISOString().slice(0, 16);
}

export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/** Valida que la fecha exista de verdad (rechaza 2026-02-31). */
export function isRealDate(date: string): boolean {
  const [y, m, d] = date.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}
