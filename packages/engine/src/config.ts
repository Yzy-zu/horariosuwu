export interface RuleWeights {
  gaps: number;
  shift: number;
  longRun: number;
  sameDay: number;
  spread: number;
  moves: number;
  load: number;
}

export interface EngineConfig {
  weights: RuleWeights;
  /** Horas consecutivas máximas antes de penalizar (regla S3). */
  maxConsecutive: number;
  /** Máximo de bloques existentes que se permite mover. */
  maxMoves: number;
  /** Nodos máximos de búsqueda por pasada. */
  nodeLimit: number;
  /** Tiempo máximo total de la propuesta, en ms. */
  timeBudgetMs: number;
  /** Pasadas con distinto ruido para generar variantes A/B/C. */
  passes: number;
  seed: number;
}

export const DEFAULT_CONFIG: EngineConfig = {
  weights: { gaps: 6, shift: 3, longRun: 8, sameDay: 12, spread: 1.5, moves: 10, load: 0.2 },
  maxConsecutive: 4,
  maxMoves: 3,
  nodeLimit: 4000,
  timeBudgetMs: 2500,
  passes: 14,
  seed: 20261126,
};

export interface RuleInfo {
  id: string;
  kind: 'dura' | 'suave';
  title: string;
  text: string;
}

/** Catálogo de reglas; la pantalla "Datos y reglas" y la documentación lo leen de aquí. */
export const RULES: RuleInfo[] = [
  { id: 'D1', kind: 'dura', title: 'Un profesor, un lugar', text: 'Un profesor no puede estar en dos bloques a la vez.' },
  { id: 'D2', kind: 'dura', title: 'Un aula, un grupo', text: 'Un aula o laboratorio no puede alojar dos bloques a la vez.' },
  { id: 'D3', kind: 'dura', title: 'Un grupo, un lugar', text: 'Un grupo no puede tener dos bloques a la vez.' },
  { id: 'D4', kind: 'dura', title: 'Un alumno, un lugar', text: 'Un alumno no puede tener dos materias a la vez en su horario personal.' },
  { id: 'D5', kind: 'dura', title: 'Disponibilidad y tipo de espacio', text: 'Se respeta la disponibilidad y la carga máxima del profesor, la ventana horaria y el día libre del grupo, el tipo de aula y su capacidad.' },
  { id: 'D6', kind: 'dura', title: 'Horas por semana completas', text: 'Cada materia del grupo cubre exactamente sus horas semanales.' },
  { id: 'S1', kind: 'suave', title: 'Menos huecos', text: 'Se penalizan las horas libres entre clases del mismo día.' },
  { id: 'S2', kind: 'suave', title: 'Turno preferido', text: 'Se penalizan las horas fuera del turno preferido del grupo.' },
  { id: 'S3', kind: 'suave', title: 'Máximo 4 horas seguidas', text: 'Se penalizan las rachas de clases de más de 4 horas consecutivas.' },
  { id: 'S4', kind: 'suave', title: 'Mover pocos horarios', text: 'Cada horario existente que se mueve resta puntos; se busca el mínimo.' },
  { id: 'S5', kind: 'suave', title: 'Repartir en días distintos', text: 'Se evita repetir la misma materia el mismo día y concentrar la carga en pocos días.' },
];

export const ALGORITHM_STEPS: string[] = [
  'Leer lo nuevo (grupo, materias, restricciones) y construir el índice de ocupación por profesor, aula y grupo.',
  'Calcular, para cada sesión, los espacios candidatos que cumplen las reglas duras.',
  'Colocar las sesiones con búsqueda con retroceso: primero la sesión con menos opciones y las opciones de menor penalización.',
  'Si no cabe, repetir permitiendo mover 1, 2 o 3 bloques existentes (siempre el mínimo) y recolocarlos.',
  'Puntuar cada solución con las reglas suaves y quedarse con las tres variantes más distintas (A, B, C).',
  'Verificar cada propuesta con un validador independiente y calcular el impacto en los horarios individuales.',
];
