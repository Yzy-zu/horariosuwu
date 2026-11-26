import { alternativesFor, blocksFor, findConflicts, groupsBySubject, indexBlocks, type Suggestion } from './student';
import type { Block, Enrollment, Move, ScheduleState } from './types';

export type ImpactStatus = 'SIN_CAMBIOS' | 'SE_RESUELVE_SOLO' | 'REQUIERE_DECISION';

export interface AffectedStudent {
  studentId: string;
  status: ImpactStatus;
  changes: { subjectId: string; groupId: string; before: { day: number; start: number }; after: { day: number; start: number } }[];
  conflictSubjects: string[];
  suggestions: Suggestion[];
}

export interface ImpactReport {
  reviewed: number;
  unchanged: number;
  autoResolved: number;
  needsDecision: number;
  affected: AffectedStudent[];
}

/**
 * Impacto de aplicar una propuesta sobre los horarios INDIVIDUALES.
 * Usa un índice invertido (bloque -> alumnos) para revisar solo a quien realmente cambia: O(movimientos x alumnos del grupo).
 */
export function computeImpact(before: ScheduleState, afterBlocks: Block[], moves: Move[]): ImpactReport {
  const afterIdx = indexBlocks(afterBlocks);
  const beforeIdx = indexBlocks(before.blocks);
  const bySubject = groupsBySubject(afterBlocks);
  const movedKeys = new Set(moves.map((m) => `${m.groupId}|${m.subjectId}`));
  const byStudent = new Map<string, Enrollment[]>();
  for (const e of before.enrollments) (byStudent.get(e.studentId) ?? byStudent.set(e.studentId, []).get(e.studentId)!).push(e);

  const affected: AffectedStudent[] = [];
  let unchanged = 0;
  let autoResolved = 0;
  let needsDecision = 0;
  for (const [studentId, enr] of byStudent) {
    const touched = enr.filter((e) => movedKeys.has(`${e.groupId}|${e.subjectId}`));
    if (touched.length === 0) {
      unchanged++;
      continue;
    }
    const sel = enr.map((e) => ({ subjectId: e.subjectId, groupId: e.groupId }));
    const conflicts = findConflicts(enr.flatMap((e) => blocksFor(afterIdx, e)));
    const baseConflicts = findConflicts(enr.flatMap((e) => blocksFor(beforeIdx, e))).length;
    const changes = touched.flatMap((e) => {
      const a = blocksFor(beforeIdx, e);
      const b = blocksFor(afterIdx, e);
      return b.map((blk, i) => ({ subjectId: e.subjectId, groupId: e.groupId, before: { day: a[i]?.day ?? blk.day, start: a[i]?.start ?? blk.start }, after: { day: blk.day, start: blk.start } }))
        .filter((c) => c.before.day !== c.after.day || c.before.start !== c.after.start);
    });
    const newConflicts = conflicts.length > baseConflicts;
    if (newConflicts) {
      const subjects = [...new Set(conflicts.flatMap((c) => [c.a.subjectId, c.b.subjectId]))].filter((s) => touched.some((t) => t.subjectId === s));
      const suggestions: Suggestion[] = [];
      for (const s of subjects) {
        const alts = alternativesFor(afterIdx, bySubject, sel, s);
        if (alts.length) suggestions.push({ subjectId: s, fromGroupId: sel.find((x) => x.subjectId === s)!.groupId, toGroupId: alts[0] });
      }
      needsDecision++;
      affected.push({ studentId, status: 'REQUIERE_DECISION', changes, conflictSubjects: subjects, suggestions });
    } else {
      autoResolved++;
      affected.push({ studentId, status: 'SE_RESUELVE_SOLO', changes, conflictSubjects: [], suggestions: [] });
    }
  }
  return { reviewed: byStudent.size, unchanged, autoResolved, needsDecision, affected };
}
