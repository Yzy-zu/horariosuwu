import {
  applyProposal, checkRequest, computeImpact, propose, validateSchedule, validateSelection,
  type Block, type Course, type GroupRequest, type Proposal, type ScheduleState,
} from '@horarios/engine';
import { campusNow, type Clock } from './clock';
import { immediate, type Db } from './db';
import { AppError, conflict, notFound } from './errors';

export class UtmService {
  constructor(private db: Db, private clock: Clock) {}

  version(): number {
    return (this.db.prepare(`SELECT schedule_version AS v FROM utm_meta WHERE id=1`).get() as { v: number }).v;
  }

  /** Carga el estado completo del horario en el formato del motor. */
  loadState(): ScheduleState {
    const q = <T,>(sql: string) => this.db.prepare(sql).all() as T[];
    const courses: Record<string, Course[]> = {};
    for (const c of q<{ group_id: string; subject_id: string; teacher_id: string | null }>(`SELECT * FROM utm_courses ORDER BY group_id, subject_id`)) {
      (courses[c.group_id] ??= []).push({ subjectId: c.subject_id, teacherId: c.teacher_id });
    }
    return {
      groups: q<any>(`SELECT id, name, career, term, size, shift, window_from AS windowFrom, window_to AS windowTo, free_day AS freeDay FROM utm_groups ORDER BY id`),
      teachers: q<any>(`SELECT * FROM utm_teachers ORDER BY id`).map((t) => ({ id: t.id, name: t.name, subjectIds: JSON.parse(t.subject_ids), unavailable: JSON.parse(t.unavailable), maxWeeklyHours: t.max_weekly_hours ?? undefined })),
      rooms: q<any>(`SELECT id, name, kind, capacity FROM utm_rooms ORDER BY id`),
      subjects: q<any>(`SELECT id, name, weekly_hours AS weeklyHours, room_kind AS roomKind FROM utm_subjects ORDER BY id`),
      blocks: q<any>(`SELECT id, group_id AS groupId, subject_id AS subjectId, teacher_id AS teacherId, room_id AS roomId, day, start, len, locked FROM utm_blocks ORDER BY id`).map((b) => ({ ...b, locked: !!b.locked })),
      courses,
      enrollments: q<any>(`SELECT student_id AS studentId, subject_id AS subjectId, group_id AS groupId FROM utm_enrollments ORDER BY student_id, subject_id`),
    };
  }

  /** Importa un estado completo (semilla). Reemplaza el contenido anterior. */
  importState(s: ScheduleState): void {
    immediate(this.db, () => {
      for (const t of ['utm_enrollments', 'utm_blocks', 'utm_courses', 'utm_groups', 'utm_rooms', 'utm_teachers', 'utm_subjects']) this.db.exec(`DELETE FROM ${t}`);
      const sub = this.db.prepare(`INSERT INTO utm_subjects VALUES (?,?,?,?)`);
      s.subjects.forEach((x) => sub.run(x.id, x.name, x.weeklyHours, x.roomKind));
      const tea = this.db.prepare(`INSERT INTO utm_teachers VALUES (?,?,?,?,?)`);
      s.teachers.forEach((x) => tea.run(x.id, x.name, JSON.stringify(x.subjectIds), JSON.stringify(x.unavailable ?? []), x.maxWeeklyHours ?? null));
      const room = this.db.prepare(`INSERT INTO utm_rooms VALUES (?,?,?,?)`);
      s.rooms.forEach((x) => room.run(x.id, x.name, x.kind, x.capacity));
      const grp = this.db.prepare(`INSERT INTO utm_groups VALUES (?,?,?,?,?,?,?,?,?)`);
      s.groups.forEach((g) => grp.run(g.id, g.name, g.career, g.term, g.size, g.shift, g.windowFrom, g.windowTo, g.freeDay));
      const crs = this.db.prepare(`INSERT INTO utm_courses VALUES (?,?,?)`);
      for (const [gid, list] of Object.entries(s.courses)) list.forEach((c) => crs.run(gid, c.subjectId, c.teacherId));
      const blk = this.db.prepare(`INSERT INTO utm_blocks VALUES (?,?,?,?,?,?,?,?,?)`);
      s.blocks.forEach((b) => blk.run(b.id, b.groupId, b.subjectId, b.teacherId, b.roomId, b.day, b.start, b.len, b.locked ? 1 : 0));
      const enr = this.db.prepare(`INSERT INTO utm_enrollments VALUES (?,?,?)`);
      s.enrollments.forEach((e) => enr.run(e.studentId, e.subjectId, e.groupId));
      this.db.prepare(`UPDATE utm_meta SET schedule_version = schedule_version + 1 WHERE id=1`).run();
    });
  }

  propose(request: GroupRequest, config?: { maxMoves?: number; timeBudgetMs?: number }) {
    const state = this.loadState();
    const version = this.version();
    return { version, ...propose(state, request, config) };
  }

  impact(request: GroupRequest, proposal: Proposal) {
    const state = this.loadState();
    const next = applyProposal(state, request, proposal);
    return computeImpact(state, next.blocks, proposal.moves);
  }

  /**
   * Aplica una propuesta de forma atómica. No confía en el cliente:
   *  - versión optimista (si alguien cambió el horario, 409 y se vuelve a proponer),
   *  - la solicitud se revalida y el resultado completo se verifica con el validador independiente,
   *  - todo o nada en una sola transacción.
   */
  apply(actor: string, request: GroupRequest, proposal: Proposal, expectedVersion: number) {
    return immediate(this.db, () => {
      const current = this.version();
      if (current !== expectedVersion) throw conflict('VERSION_DESACTUALIZADA', 'El horario cambió mientras revisabas la propuesta', 'Genera una propuesta nueva.', { currentVersion: current });
      const state = this.loadState();
      const problems = checkRequest(state, request);
      if (problems.length) throw new AppError(422, 'SOLICITUD_INVALIDA', 'La solicitud no es válida', problems.join(' '));
      const byId = new Map(state.blocks.map((b) => [b.id, b]));
      for (const m of proposal.moves) {
        const b = byId.get(m.blockId);
        if (!b) throw new AppError(422, 'MOVIMIENTO_INVALIDO', `El bloque ${m.blockId} no existe`);
        if (b.locked) throw new AppError(422, 'BLOQUE_BLOQUEADO', `El bloque ${m.blockId} está bloqueado`);
        if (b.day !== m.from.day || b.start !== m.from.start || b.roomId !== m.from.roomId) throw conflict('VERSION_DESACTUALIZADA', 'Un bloque ya no está donde la propuesta esperaba');
      }
      const expectedIds = new Set(request.courses.flatMap((c) => state.subjects.filter((s) => s.id === c.subjectId).map((s) => s.id)));
      if (proposal.newBlocks.some((b) => b.groupId !== request.group.id || !expectedIds.has(b.subjectId))) throw new AppError(422, 'PROPUESTA_INVALIDA', 'La propuesta contiene bloques ajenos al grupo');
      const next = applyProposal(state, request, proposal);
      const baseline = new Set(validateSchedule(state).map((v) => v.message));
      const bad = validateSchedule(next).filter((v) => !baseline.has(v.message));
      if (bad.length) throw new AppError(422, 'REGLAS_VIOLADAS', 'La propuesta viola reglas duras', bad.slice(0, 5).map((v) => `${v.code}: ${v.message}`).join(' | '));

      const g = request.group;
      this.db.prepare(`INSERT INTO utm_groups VALUES (?,?,?,?,?,?,?,?,?)`).run(g.id, g.name, g.career, g.term, g.size, g.shift, g.windowFrom, g.windowTo, g.freeDay);
      const crs = this.db.prepare(`INSERT INTO utm_courses VALUES (?,?,?)`);
      request.courses.forEach((c) => crs.run(g.id, c.subjectId, c.teacherId));
      const ins = this.db.prepare(`INSERT INTO utm_blocks VALUES (?,?,?,?,?,?,?,?,0)`);
      proposal.newBlocks.forEach((b: Block) => ins.run(b.id, b.groupId, b.subjectId, b.teacherId, b.roomId, b.day, b.start, b.len));
      const mv = this.db.prepare(`UPDATE utm_blocks SET day=?, start=?, room_id=?, teacher_id=? WHERE id=?`);
      proposal.moves.forEach((m) => mv.run(m.to.day, m.to.start, m.to.roomId, m.to.teacherId, m.blockId));
      this.db.prepare(`UPDATE utm_meta SET schedule_version = schedule_version + 1 WHERE id=1`).run();
      this.db.prepare(`INSERT INTO utm_audit (at, actor, action, detail) VALUES (?,?,?,?)`).run(campusNow(this.clock), actor, 'APLICAR_PROPUESTA', JSON.stringify({ group: g.id, proposal: proposal.id, moves: proposal.moves.length }));
      const impact = computeImpact(state, next.blocks, proposal.moves);
      return { version: this.version(), impact };
    });
  }

  validateSelection(selection: { subjectId: string; groupId: string }[]) {
    return validateSelection(this.loadState(), selection);
  }

  /** Confirma la inscripción del alumno: se rechaza si hay choques (regla D4). */
  enroll(studentId: string, selection: { subjectId: string; groupId: string }[]) {
    return immediate(this.db, () => {
      const state = this.loadState();
      for (const s of selection) {
        const ok = state.blocks.some((b) => b.groupId === s.groupId && b.subjectId === s.subjectId);
        if (!ok) throw new AppError(422, 'GRUPO_SIN_MATERIA', `El grupo ${s.groupId} no imparte la materia ${s.subjectId}`);
      }
      const rep = validateSelection(state, selection);
      if (!rep.canConfirm) throw conflict('CHOQUE_DE_HORARIO', 'La selección tiene choques de horario', undefined, { report: rep });
      this.db.prepare(`DELETE FROM utm_enrollments WHERE student_id=?`).run(studentId);
      const ins = this.db.prepare(`INSERT INTO utm_enrollments VALUES (?,?,?)`);
      selection.forEach((s) => ins.run(studentId, s.subjectId, s.groupId));
      return { studentId, enrolled: selection.length };
    });
  }

  studentTimetable(studentId: string) {
    const st = this.loadState();
    const mine = st.enrollments.filter((e) => e.studentId === studentId);
    if (!mine.length) throw notFound('Alumno sin inscripción');
    return st.blocks.filter((b) => mine.some((e) => e.groupId === b.groupId && e.subjectId === b.subjectId));
  }
}
