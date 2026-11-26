export type RoomKind = 'AULA' | 'LAB';
export type Shift = 'MATUTINO' | 'VESPERTINO' | 'SIN_PREFERENCIA';

export interface Teacher {
  id: string;
  name: string;
  /** Materias que puede impartir. */
  subjectIds: string[];
  /** Celdas (0..64) en las que NO está disponible. */
  unavailable?: number[];
  /** Tope de horas por semana (regla dura de carga). */
  maxWeeklyHours?: number;
}

export interface Room {
  id: string;
  name: string;
  kind: RoomKind;
  capacity: number;
}

export interface Subject {
  id: string;
  name: string;
  weeklyHours: number;
  roomKind: RoomKind;
}

export interface Group {
  id: string;
  name: string;
  career: string;
  term: number;
  size: number;
  shift: Shift;
  /** Franja permitida dentro de cada día: [windowFrom, windowTo) en franjas 0..13. */
  windowFrom: number;
  windowTo: number;
  /** Día completamente libre exigido (0..4) o null. */
  freeDay: number | null;
}

/** Materia que debe cursar un grupo; teacherId null = "por asignar" (el motor elige). */
export interface Course {
  subjectId: string;
  teacherId: string | null;
}

export interface Block {
  id: string;
  groupId: string;
  subjectId: string;
  teacherId: string;
  roomId: string;
  day: number;
  /** Franja inicial 0..12. */
  start: number;
  /** Duración en horas. */
  len: number;
  /** Un bloque bloqueado nunca se mueve. */
  locked?: boolean;
}

export interface Enrollment {
  studentId: string;
  subjectId: string;
  groupId: string;
}

export interface ScheduleState {
  groups: Group[];
  teachers: Teacher[];
  rooms: Room[];
  subjects: Subject[];
  blocks: Block[];
  /** Materias que cursa cada grupo (demanda semanal). */
  courses: Record<string, Course[]>;
  enrollments: Enrollment[];
}

export interface GroupRequest {
  group: Group;
  courses: Course[];
}

export interface Placement {
  day: number;
  start: number;
  teacherId: string;
  roomId: string;
}

export interface Move {
  blockId: string;
  groupId: string;
  subjectId: string;
  from: Pick<Block, 'day' | 'start' | 'roomId' | 'teacherId'>;
  to: Pick<Block, 'day' | 'start' | 'roomId' | 'teacherId'>;
}

export interface ScoreBreakdown {
  gaps: number;
  shift: number;
  longRun: number;
  sameDay: number;
  spread: number;
  moves: number;
}

export interface Proposal {
  id: string;
  score: number;
  breakdown: ScoreBreakdown;
  newBlocks: Block[];
  moves: Move[];
  /** Resumen legible para la tarjeta (huecos del grupo, etc.). */
  stats: { gapHours: number; movedBlocks: number; days: number[] };
}

export type ProposeMode = 'SIN_MOVER' | 'CON_MOVIMIENTOS' | 'SIN_SOLUCION';

export interface ProposeResult {
  mode: ProposeMode;
  proposals: Proposal[];
  /** Motivos legibles cuando no hay solución. */
  diagnostics: string[];
  searchedNodes: number;
}

export type ViolationCode = 'D1' | 'D2' | 'D3' | 'D5' | 'D6';

export interface Violation {
  code: ViolationCode;
  message: string;
  blockIds: string[];
}
