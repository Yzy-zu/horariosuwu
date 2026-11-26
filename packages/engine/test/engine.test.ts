import { describe, expect, it } from 'vitest';
import {
  applyProposal, buildDemoState, computeImpact, propose, splitHours, validateSchedule, validateSelection, timetableOf,
  type Block, type Course, type GroupRequest, type ScheduleState,
} from '../src';

const baseState = (): ScheduleState => ({
  groups: [{ id: 'G1', name: '1A', career: 'TI', term: 1, size: 20, shift: 'MATUTINO', windowFrom: 0, windowTo: 9, freeDay: null }],
  teachers: [
    { id: 'P1', name: 'Ana', subjectIds: ['M1', 'M2'], unavailable: [] },
    { id: 'P2', name: 'Luis', subjectIds: ['M1'], unavailable: [] },
  ],
  rooms: [{ id: 'S1', name: 'Aula 1', kind: 'AULA', capacity: 30 }, { id: 'S2', name: 'Aula 2', kind: 'AULA', capacity: 30 }],
  subjects: [
    { id: 'M1', name: 'Mate', weeklyHours: 4, roomKind: 'AULA' },
    { id: 'M2', name: 'Prog', weeklyHours: 2, roomKind: 'AULA' },
  ],
  blocks: [],
  courses: {},
  enrollments: [],
});
const req = (id = 'G2', courses: Course[] = [{ subjectId: 'M1', teacherId: null }, { subjectId: 'M2', teacherId: null }]): GroupRequest => ({
  group: { id, name: id, career: 'TI', term: 1, size: 20, shift: 'MATUTINO', windowFrom: 0, windowTo: 9, freeDay: null },
  courses,
});

describe('splitHours', () => {
  it('reparte horas en sesiones de 1 a 3 h que suman el total', () => {
    for (let h = 1; h <= 12; h++) {
      const parts = splitHours(h);
      expect(parts.reduce((a, b) => a + b, 0)).toBe(h);
      expect(Math.max(...parts)).toBeLessThanOrEqual(3);
    }
  });
});

describe('propose: sin mover nada', () => {
  it('acomoda un grupo en un estado vacío con tres variantes válidas', () => {
    const s = baseState();
    const r = propose(s, req());
    expect(r.mode).toBe('SIN_MOVER');
    expect(r.proposals.length).toBeGreaterThanOrEqual(1);
    for (const p of r.proposals) {
      const next = applyProposal(s, req(), p);
      expect(validateSchedule(next)).toEqual([]);
      expect(p.moves).toHaveLength(0);
      expect(p.score).toBeGreaterThan(0);
    }
  });

  it('es determinista con la misma semilla', () => {
    const a = propose(baseState(), req());
    const b = propose(baseState(), req());
    expect(JSON.stringify(a.proposals)).toBe(JSON.stringify(b.proposals));
  });

  it('respeta el día libre y la ventana horaria del grupo', () => {
    const r = req();
    r.group.freeDay = 2;
    r.group.windowFrom = 2;
    r.group.windowTo = 7;
    const res = propose(baseState(), r);
    expect(res.proposals.length).toBeGreaterThan(0);
    for (const p of res.proposals) for (const b of p.newBlocks) {
      expect(b.day).not.toBe(2);
      expect(b.start).toBeGreaterThanOrEqual(2);
      expect(b.start + b.len).toBeLessThanOrEqual(7);
    }
  });
});

describe('propose: mover lo mínimo', () => {
  it('mueve un bloque existente solo cuando es indispensable', () => {
    const s = baseState();
    // El único profesor de M2 es Ana; el grupo G1 ya ocupa toda su semana disponible salvo huecos que bloquean
    s.teachers = [{ id: 'P1', name: 'Ana', subjectIds: ['M1', 'M2'], unavailable: [] }];
    s.rooms = [{ id: 'S1', name: 'Aula 1', kind: 'AULA', capacity: 30 }];
    // Aula única: ocupada lun-vie 07-09 por G1 (bloques movibles de 2 h)
    const blocks: Block[] = [0, 1, 2, 3, 4].map((d) => ({ id: `G1-M1-${d}`, groupId: 'G1', subjectId: 'M1', teacherId: 'P1', roomId: 'S1', day: d, start: 0, len: 2 }));
    s.blocks = blocks;
    s.subjects = [{ id: 'M1', name: 'Mate', weeklyHours: 10, roomKind: 'AULA' }, { id: 'M2', name: 'Prog', weeklyHours: 2, roomKind: 'AULA' }];
    s.courses = { G1: [{ subjectId: 'M1', teacherId: 'P1' }] };
    // Ventana del grupo nuevo: solo 07:00–09:00 → exige desplazar un bloque
    const r = req('G2', [{ subjectId: 'M2', teacherId: 'P1' }]);
    r.group.windowFrom = 0;
    r.group.windowTo = 2;
    const res = propose(s, r);
    expect(res.mode).toBe('CON_MOVIMIENTOS');
    for (const p of res.proposals) {
      expect(p.moves.length).toBe(1);
      expect(validateSchedule(applyProposal(s, r, p))).toEqual([]);
    }
  });

  it('no mueve bloques bloqueados y explica por qué no hay solución', () => {
    const s = baseState();
    s.teachers = [{ id: 'P1', name: 'Ana', subjectIds: ['M2'], unavailable: [] }];
    s.rooms = [{ id: 'S1', name: 'Aula 1', kind: 'AULA', capacity: 30 }];
    s.subjects = [{ id: 'M1', name: 'Mate', weeklyHours: 10, roomKind: 'AULA' }, { id: 'M2', name: 'Prog', weeklyHours: 2, roomKind: 'AULA' }];
    s.blocks = [0, 1, 2, 3, 4].map((d) => ({ id: `G1-M1-${d}`, groupId: 'G1', subjectId: 'M1', teacherId: 'P1', roomId: 'S1', day: d, start: 0, len: 2, locked: true }));
    const r = req('G2', [{ subjectId: 'M2', teacherId: 'P1' }]);
    r.group.windowTo = 2;
    const res = propose(s, r);
    expect(res.mode).toBe('SIN_SOLUCION');
    expect(res.diagnostics.length).toBeGreaterThan(0);
  });
});

describe('propose: validación de la solicitud', () => {
  it('rechaza materias inexistentes, profesor que no imparte la materia y grupos repetidos', () => {
    const s = baseState();
    expect(propose(s, req('G2', [{ subjectId: 'XX', teacherId: null }])).diagnostics.join(' ')).toMatch(/no existe/);
    expect(propose(s, req('G2', [{ subjectId: 'M2', teacherId: 'P2' }])).diagnostics.join(' ')).toMatch(/no imparte/);
    expect(propose(s, req('G1')).diagnostics.join(' ')).toMatch(/Ya existe/);
    expect(propose(s, req('G2', [])).diagnostics.join(' ')).toMatch(/al menos una materia/);
  });
});

describe('validateSchedule detecta violaciones', () => {
  it('detecta cruces de profesor, aula y grupo, y horas incompletas', () => {
    const s = baseState();
    s.courses = { G1: [{ subjectId: 'M1', teacherId: null }] };
    s.blocks = [
      { id: 'a', groupId: 'G1', subjectId: 'M1', teacherId: 'P1', roomId: 'S1', day: 0, start: 0, len: 2 },
      { id: 'b', groupId: 'G1', subjectId: 'M1', teacherId: 'P1', roomId: 'S1', day: 0, start: 1, len: 1 },
    ];
    const codes = new Set(validateSchedule(s).map((v) => v.code));
    expect(codes).toEqual(new Set(['D1', 'D2', 'D3', 'D6']));
  });
  it('detecta profesor no disponible, aula de tipo incorrecto y capacidad insuficiente', () => {
    const s = baseState();
    s.teachers[0].unavailable = [0];
    s.rooms[0] = { id: 'S1', name: 'Lab', kind: 'LAB', capacity: 5 };
    s.blocks = [{ id: 'a', groupId: 'G1', subjectId: 'M1', teacherId: 'P1', roomId: 'S1', day: 0, start: 0, len: 1 }];
    const msgs = validateSchedule(s).map((v) => v.message).join(' ');
    expect(msgs).toMatch(/no está disponible/);
    expect(msgs).toMatch(/requiere AULA/);
    expect(msgs).toMatch(/no alcanza/);
  });
});

describe('alumno: choques y sugerencias (D4)', () => {
  it('detecta el choque, sugiere otro grupo y bloquea la confirmación', () => {
    const s = baseState();
    s.groups.push({ ...s.groups[0], id: 'G2', name: '1B' });
    s.blocks = [
      { id: 'a', groupId: 'G1', subjectId: 'M1', teacherId: 'P1', roomId: 'S1', day: 3, start: 1, len: 2 },
      { id: 'b', groupId: 'G1', subjectId: 'M2', teacherId: 'P1', roomId: 'S2', day: 3, start: 1, len: 2 },
      { id: 'c', groupId: 'G2', subjectId: 'M2', teacherId: 'P2', roomId: 'S1', day: 1, start: 4, len: 2 },
    ];
    const rep = validateSelection(s, [{ subjectId: 'M1', groupId: 'G1' }, { subjectId: 'M2', groupId: 'G1' }]);
    expect(rep.canConfirm).toBe(false);
    expect(rep.conflicts).toHaveLength(1);
    expect(rep.suggestions).toEqual([{ subjectId: 'M2', fromGroupId: 'G1', toGroupId: 'G2' }]);
    const fixed = validateSelection(s, [{ subjectId: 'M1', groupId: 'G1' }, { subjectId: 'M2', groupId: 'G2' }]);
    expect(fixed.canConfirm).toBe(true);
  });
});

describe('impacto en horarios individuales', () => {
  it('clasifica sin cambios / se resuelve solo / requiere decisión', () => {
    const before = baseState();
    before.groups.push({ ...before.groups[0], id: 'G2', name: '1B' });
    before.blocks = [
      { id: 'a', groupId: 'G1', subjectId: 'M1', teacherId: 'P1', roomId: 'S1', day: 0, start: 0, len: 2 },
      { id: 'b', groupId: 'G2', subjectId: 'M2', teacherId: 'P2', roomId: 'S2', day: 1, start: 0, len: 2 },
      { id: 'c', groupId: 'G2', subjectId: 'M1', teacherId: 'P2', roomId: 'S2', day: 2, start: 0, len: 2 },
    ];
    before.enrollments = [
      { studentId: 'A1', subjectId: 'M1', groupId: 'G1' },
      { studentId: 'A2', subjectId: 'M1', groupId: 'G1' },
      { studentId: 'A2', subjectId: 'M2', groupId: 'G2' },
      { studentId: 'A3', subjectId: 'M2', groupId: 'G2' },
    ];
    // mover 'a' (G1-M1) al martes 07:00 → choca con 'b' de A2 (G2-M2 martes 07:00)
    const after = before.blocks.map((b) => (b.id === 'a' ? { ...b, day: 1 } : b));
    const rep = computeImpact(before, after, [{ blockId: 'a', groupId: 'G1', subjectId: 'M1', from: { day: 0, start: 0, roomId: 'S1', teacherId: 'P1' }, to: { day: 1, start: 0, roomId: 'S1', teacherId: 'P1' } }]);
    expect(rep.reviewed).toBe(3);
    expect(rep.autoResolved).toBe(1); // A1
    expect(rep.needsDecision).toBe(1); // A2
    expect(rep.unchanged).toBe(1); // A3
    expect(rep.affected.find((x) => x.studentId === 'A2')?.status).toBe('REQUIERE_DECISION');
    expect(timetableOf(before, 'A1')).toHaveLength(1);
  });
});

describe('escala: muchos horarios a la vez', () => {
  it('construye 60 grupos coherentes y sigue acomodando nuevos grupos sin violar reglas', () => {
    const t0 = Date.now();
    const { state, skipped } = buildDemoState({ groups: 60, teachers: 70, rooms: 40, students: 400, seed: 7 });
    expect(skipped.length).toBeLessThanOrEqual(6);
    expect(validateSchedule(state)).toEqual([]);
    expect(state.blocks.length).toBeGreaterThan(300);
    const g = state.groups[0];
    const extra: GroupRequest = {
      group: { ...g, id: 'NUEVO', name: 'NEW', size: 25 },
      courses: state.courses[g.id].map((c) => ({ subjectId: c.subjectId, teacherId: null })),
    };
    const t1 = Date.now();
    const res = propose(state, extra);
    const ms = Date.now() - t1;
    expect(res.mode).not.toBe('SIN_SOLUCION');
    expect(ms).toBeLessThan(5000);
    const next = applyProposal(state, extra, res.proposals[0]);
    expect(validateSchedule(next)).toEqual([]);
    const impact = computeImpact(state, next.blocks, res.proposals[0].moves);
    expect(impact.reviewed).toBe(400);
    expect(impact.unchanged + impact.autoResolved + impact.needsDecision).toBe(400);
    console.log(`60 grupos construidos en ${t1 - t0} ms; propuesta en ${ms} ms; nodos ${res.searchedNodes}; modo ${res.mode}`);
  });
});
