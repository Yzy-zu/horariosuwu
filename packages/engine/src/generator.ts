import { propose, applyProposal, type PartialConfig } from './propose';
import { mulberry32 } from './solver';
import type { Course, Enrollment, Group, Room, ScheduleState, Shift, Subject, Teacher } from './types';

export interface DemoOptions {
  groups: number;
  teachers: number;
  rooms: number;
  /** Alumnos con horario individual. */
  students: number;
  seed?: number;
  /** Materias por grupo. */
  coursesPerGroup?: number;
  config?: PartialConfig;
}

const SUBJECT_NAMES = [
  'Inglés', 'Habilidades Gerenciales', 'Seguridad Informática', 'Formulación de Proyectos de TI', 'Fundamentos de IA',
  'Bases de Datos', 'Redes de Computadoras', 'Desarrollo Web', 'Programación Orientada a Objetos', 'Ingeniería de Software',
  'Sistemas Operativos', 'Matemáticas Discretas', 'Estadística', 'Administración de Proyectos', 'Cómputo en la Nube',
  'Arquitectura de Computadoras', 'Análisis de Algoritmos', 'Interacción Humano-Computadora',
];

const TEACHER_FIRST = ['Ana', 'Luis', 'Marta', 'Jorge', 'Sofía', 'Carlos', 'Elena', 'Pedro', 'Lucía', 'Raúl', 'Irene', 'Hugo', 'Paula', 'Mario', 'Nora', 'Iván'];
const TEACHER_LAST = ['Reyes', 'Salinas', 'Ortega', 'Vega', 'Campos', 'Rivas', 'Mejía', 'Luna', 'Soto', 'Peña', 'Cruz', 'Ibarra', 'Duran', 'Lara', 'Rojas', 'Pineda'];

/**
 * Genera un caso ficticio coherente colocando cada grupo con el PROPIO motor.
 * Sirve para la semilla de demostración, para las pruebas y para las pruebas de carga.
 */
export function buildDemoState(opts: DemoOptions): { state: ScheduleState; skipped: string[] } {
  const rng = mulberry32(opts.seed ?? 42);
  const pick = <T,>(a: T[]): T => a[Math.floor(rng() * a.length)];
  const perGroup = opts.coursesPerGroup ?? 6;
  const subjectCount = Math.max(perGroup + 2, Math.min(SUBJECT_NAMES.length, perGroup * 3));
  const subjects: Subject[] = Array.from({ length: subjectCount }, (_, i) => ({
    id: `M${String(i + 1).padStart(2, '0')}`,
    name: SUBJECT_NAMES[i % SUBJECT_NAMES.length] + (i >= SUBJECT_NAMES.length ? ` ${Math.floor(i / SUBJECT_NAMES.length) + 1}` : ''),
    weeklyHours: [2, 3, 4, 4, 5][i % 5],
    roomKind: i % 4 === 3 ? 'LAB' : 'AULA',
  }));
  const rooms: Room[] = Array.from({ length: opts.rooms }, (_, i) => {
    const lab = i % 4 === 3;
    return { id: `S${String(i + 1).padStart(2, '0')}`, name: `${lab ? 'Lab' : 'Aula'} ${i + 1}`, kind: lab ? 'LAB' : 'AULA', capacity: lab ? 36 : 36 + (i % 3) * 4 };
  });
  const teachers: Teacher[] = Array.from({ length: opts.teachers }, (_, i) => {
    const mine = new Set<string>();
    while (mine.size < 3) mine.add(subjects[Math.floor(rng() * subjects.length)].id);
    const un: number[] = [];
    for (let k = 0; k < 8; k++) un.push(Math.floor(rng() * 65));
    return { id: `P${String(i + 1).padStart(2, '0')}`, name: `${TEACHER_FIRST[i % TEACHER_FIRST.length]} ${TEACHER_LAST[(i * 7) % TEACHER_LAST.length]}`, subjectIds: [...mine], unavailable: [...new Set(un)], maxWeeklyHours: 26 };
  });
  // Garantiza que toda materia tenga al menos un profesor elegible
  subjects.forEach((s, i) => {
    const t = teachers[i % teachers.length];
    if (!t.subjectIds.includes(s.id)) t.subjectIds.push(s.id);
  });

  let state: ScheduleState = { groups: [], teachers, rooms, subjects, blocks: [], courses: {}, enrollments: [] };
  const skipped: string[] = [];
  const letters = 'ABCDEFGH';
  for (let i = 0; i < opts.groups; i++) {
    const term = 1 + (i % 9);
    const shift: Shift = i % 3 === 2 ? 'VESPERTINO' : 'MATUTINO';
    const group: Group = {
      id: `G${String(i + 1).padStart(3, '0')}`,
      name: `${term}${letters[Math.floor(i / 9) % letters.length]}`,
      career: i % 2 === 0 ? 'Tecnologías de la Información' : 'Sistemas Computacionales',
      term,
      size: 22 + Math.floor(rng() * 12),
      shift,
      windowFrom: shift === 'MATUTINO' ? 0 : 4,
      windowTo: shift === 'MATUTINO' ? 9 : 13,
      freeDay: i % 4 === 0 ? 4 : null,
    };
    const chosen = new Set<string>();
    while (chosen.size < perGroup) chosen.add(pick(subjects).id);
    const courses: Course[] = [...chosen].map((sid) => ({ subjectId: sid, teacherId: null }));
    const res = propose(state, { group, courses }, { maxMoves: 2, passes: 4, ...opts.config });
    if (res.proposals.length === 0) {
      skipped.push(group.id);
      continue;
    }
    state = applyProposal(state, { group, courses }, res.proposals[0]);
  }
  // Alumnos: cada uno cursa las materias de un grupo (con algún cruce de grupos para generar casos reales)
  const enrollments: Enrollment[] = [];
  const groups = state.groups;
  for (let n = 0; n < opts.students && groups.length; n++) {
    const g = groups[n % groups.length];
    for (const c of state.courses[g.id]) {
      let gid = g.id;
      if (rng() < 0.12) {
        const alts = groups.filter((x) => x.id !== g.id && state.courses[x.id].some((y) => y.subjectId === c.subjectId));
        if (alts.length) gid = pick(alts).id;
      }
      enrollments.push({ studentId: `A${String(n + 1).padStart(4, '0')}`, subjectId: c.subjectId, groupId: gid });
    }
  }
  return { state: { ...state, enrollments }, skipped };
}
