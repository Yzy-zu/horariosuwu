import type { EngineConfig } from './config';
import { DAYS, SLOTS_PER_DAY } from './grid';
import type { Block, Group, ScoreBreakdown } from './types';

const preferredOutside = (shift: Group['shift'], slot: number): boolean => {
  if (shift === 'MATUTINO') return slot >= 6; // 13:00 en adelante
  if (shift === 'VESPERTINO') return slot < 6; // antes de 13:00
  return false;
};

/** Penalización de reglas suaves S1, S2, S3 y S5 de un grupo (sin movimientos). */
export function groupPenalty(blocks: Block[], group: Group, cfg: EngineConfig): ScoreBreakdown {
  const occ: boolean[][] = Array.from({ length: DAYS }, () => Array<boolean>(SLOTS_PER_DAY).fill(false));
  const subjectDays = new Map<string, number>();
  for (const b of blocks) {
    for (let k = 0; k < b.len; k++) occ[b.day][b.start + k] = true;
    const key = `${b.subjectId}|${b.day}`;
    subjectDays.set(key, (subjectDays.get(key) ?? 0) + 1);
  }
  let gaps = 0;
  let shift = 0;
  let longRun = 0;
  const hoursPerDay: number[] = [];
  for (let d = 0; d < DAYS; d++) {
    const row = occ[d];
    let first = -1;
    let last = -1;
    let hours = 0;
    let run = 0;
    for (let s = 0; s < SLOTS_PER_DAY; s++) {
      if (row[s]) {
        hours++;
        if (first < 0) first = s;
        last = s;
        run++;
        if (preferredOutside(group.shift, s)) shift++;
      } else {
        if (run > cfg.maxConsecutive) longRun += run - cfg.maxConsecutive;
        run = 0;
      }
    }
    if (run > cfg.maxConsecutive) longRun += run - cfg.maxConsecutive;
    if (first >= 0) gaps += last - first + 1 - hours;
    hoursPerDay.push(hours);
  }
  let sameDay = 0;
  for (const n of subjectDays.values()) if (n > 1) sameDay += n - 1;
  const total = hoursPerDay.reduce((a, b) => a + b, 0);
  const activeDays = Math.max(1, DAYS - (group.freeDay === null ? 0 : 1));
  const base = Math.floor(total / activeDays);
  const rem = total - base * activeDays;
  const minSq = (activeDays - rem) * base * base + rem * (base + 1) * (base + 1);
  const sq = hoursPerDay.reduce((a, h) => a + h * h, 0);
  const spreadRaw = Math.max(0, (sq - minSq) / 10);
  const w = cfg.weights;
  return {
    gaps: gaps * w.gaps,
    shift: shift * w.shift,
    longRun: longRun * w.longRun,
    sameDay: sameDay * w.sameDay,
    spread: spreadRaw * w.spread,
    moves: 0,
  };
}

export const totalPenalty = (b: ScoreBreakdown): number => b.gaps + b.shift + b.longRun + b.sameDay + b.spread + b.moves;

export const toScore = (penalty: number): number => Math.max(0, Math.round(100 - penalty));

/** Horas libres entre clases (huecos) de un grupo: dato de resumen para las tarjetas. */
export function gapHours(blocks: Block[]): number {
  const occ: boolean[][] = Array.from({ length: DAYS }, () => Array<boolean>(SLOTS_PER_DAY).fill(false));
  for (const b of blocks) for (let k = 0; k < b.len; k++) occ[b.day][b.start + k] = true;
  let gaps = 0;
  for (let d = 0; d < DAYS; d++) {
    const idx = occ[d].flatMap((v, i) => (v ? [i] : []));
    if (idx.length) gaps += idx[idx.length - 1] - idx[0] + 1 - idx.length;
  }
  return gaps;
}
