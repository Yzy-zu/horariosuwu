import type { Block, Enrollment, ScheduleState } from './types';

export interface Conflict {
  a: Block;
  b: Block;
}

export const overlaps = (a: Block, b: Block): boolean => a.day === b.day && a.start < b.start + b.len && b.start < a.start + a.len;

export function findConflicts(blocks: Block[]): Conflict[] {
  const out: Conflict[] = [];
  const sorted = [...blocks].sort((x, y) => x.day - y.day || x.start - y.start);
  for (let i = 0; i < sorted.length; i++) {
    for (let j = i + 1; j < sorted.length && sorted[j].day === sorted[i].day; j++) {
      if (overlaps(sorted[i], sorted[j])) out.push({ a: sorted[i], b: sorted[j] });
    }
  }
  return out;
}

export function blocksFor(index: Map<string, Block[]>, e: Pick<Enrollment, 'groupId' | 'subjectId'>): Block[] {
  return index.get(`${e.groupId}|${e.subjectId}`) ?? [];
}

export function indexBlocks(blocks: Block[]): Map<string, Block[]> {
  const m = new Map<string, Block[]>();
  for (const b of blocks) {
    const k = `${b.groupId}|${b.subjectId}`;
    (m.get(k) ?? m.set(k, []).get(k)!).push(b);
  }
  return m;
}

export interface Suggestion {
  subjectId: string;
  fromGroupId: string;
  toGroupId: string;
}

/** Grupos alternativos de una materia cuyo horario no choca con el resto de la selección. */
export function alternativesFor(
  index: Map<string, Block[]>,
  groupsOfSubject: Map<string, string[]>,
  selection: { subjectId: string; groupId: string }[],
  subjectId: string,
): string[] {
  const rest = selection.filter((s) => s.subjectId !== subjectId).flatMap((s) => blocksFor(index, s));
  const current = selection.find((s) => s.subjectId === subjectId)?.groupId;
  const out: string[] = [];
  for (const gid of groupsOfSubject.get(subjectId) ?? []) {
    if (gid === current) continue;
    const mine = blocksFor(index, { groupId: gid, subjectId });
    if (mine.length === 0) continue;
    if (findConflicts([...rest, ...mine]).length === 0) out.push(gid);
  }
  return out;
}

export function groupsBySubject(blocks: Block[]): Map<string, string[]> {
  const m = new Map<string, Set<string>>();
  for (const b of blocks) (m.get(b.subjectId) ?? m.set(b.subjectId, new Set()).get(b.subjectId)!).add(b.groupId);
  return new Map([...m].map(([k, v]) => [k, [...v].sort()]));
}

export interface SelectionReport {
  conflicts: { subjectIds: [string, string]; day: number; start: number; len: number }[];
  conflictingSubjects: string[];
  suggestions: Suggestion[];
  canConfirm: boolean;
}

/** Pantalla del alumno: detecta choques mientras elige y propone grupos alternativos (regla D4). */
export function validateSelection(state: ScheduleState, selection: { subjectId: string; groupId: string }[]): SelectionReport {
  const index = indexBlocks(state.blocks);
  const tagged = selection.flatMap((s) => blocksFor(index, s));
  const conflicts = findConflicts(tagged).map((c) => ({
    subjectIds: [c.a.subjectId, c.b.subjectId] as [string, string],
    day: c.a.day,
    start: Math.max(c.a.start, c.b.start),
    len: Math.min(c.a.start + c.a.len, c.b.start + c.b.len) - Math.max(c.a.start, c.b.start),
  }));
  const bySubject = groupsBySubject(state.blocks);
  const conflicting = [...new Set(conflicts.flatMap((c) => c.subjectIds))];
  const suggestions: Suggestion[] = [];
  for (const subjectId of conflicting) {
    const alts = alternativesFor(index, bySubject, selection, subjectId);
    const from = selection.find((s) => s.subjectId === subjectId)!.groupId;
    if (alts.length) suggestions.push({ subjectId, fromGroupId: from, toGroupId: alts[0] });
  }
  const seen = new Set<string>();
  const dup = selection.some((s) => (seen.has(s.subjectId) ? true : (seen.add(s.subjectId), false)));
  return { conflicts, conflictingSubjects: conflicting, suggestions, canConfirm: conflicts.length === 0 && selection.length > 0 && !dup };
}

export function timetableOf(state: ScheduleState, studentId: string): Block[] {
  const index = indexBlocks(state.blocks);
  return state.enrollments.filter((e) => e.studentId === studentId).flatMap((e) => blocksFor(index, e));
}
