import { CELLS, SLOTS_PER_DAY, DAYS, cellLabel } from './grid';
import type { Block, ScheduleState, Violation } from './types';

/**
 * Validador INDEPENDIENTE del solver: recalcula desde cero las reglas duras D1, D2, D3, D5 y D6.
 * Toda propuesta pasa por aquí antes de ofrecerse o aplicarse (defensa en profundidad).
 */
export function validateSchedule(state: ScheduleState): Violation[] {
  const out: Violation[] = [];
  const groupById = new Map(state.groups.map((g) => [g.id, g]));
  const teacherById = new Map(state.teachers.map((t) => [t.id, t]));
  const roomById = new Map(state.rooms.map((r) => [r.id, r]));
  const subjectById = new Map(state.subjects.map((s) => [s.id, s]));

  const seen: Record<'g' | 't' | 'r', Map<string, Map<number, string>>> = { g: new Map(), t: new Map(), r: new Map() };
  const label: Record<'g' | 't' | 'r', string> = { g: 'D3', t: 'D1', r: 'D2' };
  const noun: Record<'g' | 't' | 'r', string> = { g: 'El grupo', t: 'El profesor', r: 'El aula' };
  const hoursByTeacher = new Map<string, number>();

  for (const b of state.blocks) {
    if (b.day < 0 || b.day >= DAYS || b.start < 0 || b.len < 1 || b.start + b.len > SLOTS_PER_DAY) {
      out.push({ code: 'D5', message: `El bloque ${b.id} queda fuera de la rejilla semanal.`, blockIds: [b.id] });
      continue;
    }
    const base = b.day * SLOTS_PER_DAY + b.start;
    const ids: Record<'g' | 't' | 'r', string> = { g: b.groupId, t: b.teacherId, r: b.roomId };
    for (const k of ['g', 't', 'r'] as const) {
      let m = seen[k].get(ids[k]);
      if (!m) seen[k].set(ids[k], (m = new Map()));
      for (let i = 0; i < b.len; i++) {
        const other = m.get(base + i);
        if (other && other !== b.id) {
          out.push({ code: label[k] as 'D1' | 'D2' | 'D3', message: `${noun[k]} ${ids[k]} tiene dos bloques a la vez (${cellLabel(base + i)}).`, blockIds: [other, b.id] });
        }
        m.set(base + i, b.id);
      }
    }
    hoursByTeacher.set(b.teacherId, (hoursByTeacher.get(b.teacherId) ?? 0) + b.len);

    const g = groupById.get(b.groupId);
    const t = teacherById.get(b.teacherId);
    const r = roomById.get(b.roomId);
    const s = subjectById.get(b.subjectId);
    if (!g || !t || !r || !s) {
      out.push({ code: 'D5', message: `El bloque ${b.id} referencia un grupo, profesor, aula o materia inexistente.`, blockIds: [b.id] });
      continue;
    }
    if (!t.subjectIds.includes(b.subjectId)) out.push({ code: 'D5', message: `${t.name} no imparte ${s.name}.`, blockIds: [b.id] });
    const blocked = new Set(t.unavailable ?? []);
    for (let i = 0; i < b.len; i++) {
      if (blocked.has(base + i)) {
        out.push({ code: 'D5', message: `${t.name} no está disponible ${cellLabel(base + i)}.`, blockIds: [b.id] });
        break;
      }
    }
    if (b.start < g.windowFrom || b.start + b.len > g.windowTo) out.push({ code: 'D5', message: `${b.id} queda fuera de la ventana horaria de ${g.name}.`, blockIds: [b.id] });
    if (g.freeDay !== null && b.day === g.freeDay) out.push({ code: 'D5', message: `${g.name} exige libre el día ${b.day + 1}.`, blockIds: [b.id] });
    if (r.kind !== s.roomKind) out.push({ code: 'D5', message: `${s.name} requiere ${s.roomKind} y se asignó ${r.name}.`, blockIds: [b.id] });
    if (r.capacity < g.size) out.push({ code: 'D5', message: `${r.name} no alcanza para ${g.size} alumnos de ${g.name}.`, blockIds: [b.id] });
  }
  for (const [tid, hours] of hoursByTeacher) {
    const t = teacherById.get(tid);
    if (t?.maxWeeklyHours !== undefined && hours > t.maxWeeklyHours) {
      out.push({ code: 'D5', message: `${t.name} excede su carga máxima (${hours}/${t.maxWeeklyHours} h).`, blockIds: state.blocks.filter((b) => b.teacherId === tid).map((b) => b.id) });
    }
  }
  // D6: horas por semana exactas y profesor coherente con la demanda
  const byGroupSubject = new Map<string, Block[]>();
  for (const b of state.blocks) {
    const k = `${b.groupId}|${b.subjectId}`;
    (byGroupSubject.get(k) ?? byGroupSubject.set(k, []).get(k)!).push(b);
  }
  for (const [gid, courses] of Object.entries(state.courses)) {
    for (const c of courses) {
      const s = subjectById.get(c.subjectId);
      if (!s) continue;
      const placed = byGroupSubject.get(`${gid}|${c.subjectId}`) ?? [];
      const hours = placed.reduce((n, b) => n + b.len, 0);
      if (hours !== s.weeklyHours) out.push({ code: 'D6', message: `${gid} cubre ${hours} de ${s.weeklyHours} h de ${s.name}.`, blockIds: placed.map((b) => b.id) });
      if (c.teacherId && placed.some((b) => b.teacherId !== c.teacherId)) out.push({ code: 'D6', message: `${gid}: ${s.name} debe impartirla ${c.teacherId}.`, blockIds: placed.map((b) => b.id) });
    }
  }
  void CELLS;
  return out;
}
