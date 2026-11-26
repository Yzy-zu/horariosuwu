import { buildDemoState } from '@horarios/engine';
import { addDays, campusNow, type Clock } from './clock';
import { AsesoriasService, ReservasService } from './asesorias';
import { immediate, type Db } from './db';
import { UtmService } from './utm';

/** Datos 100 % ficticios. No hay datos personales reales ni contraseñas. */
export function seedIfEmpty(db: Db, clock: Clock = () => new Date()): boolean {
  const n = (db.prepare(`SELECT COUNT(*) AS n FROM users`).get() as { n: number }).n;
  if (n > 0) return false;
  seed(db, clock);
  return true;
}

export function seed(db: Db, clock: Clock = () => new Date(), opts: { utm?: boolean } = {}): void {
  const today = campusNow(clock).slice(0, 10);
  const users: [string, string, string, string][] = [
    ['coord-1', 'Coordinación Académica (demo)', 'COORDINADOR', 'TI'],
    ['asesor-ana', 'Ana Reyes (demo)', 'ASESOR', 'TI 7.º'],
    ['asesor-luis', 'Luis Salinas (demo)', 'ASESOR', 'TI 8.º'],
    ['asesor-marta', 'Marta Ortega (demo)', 'ASESOR', 'TI 6.º'],
    ...[1, 2, 3, 4, 5, 6, 7, 8].map((i): [string, string, string, string] => [`A${String(i).padStart(4, '0')}`, `Estudiante ${i} (demo)`, 'ESTUDIANTE', 'TI']),
  ];
  immediate(db, () => {
    const ins = db.prepare(`INSERT INTO users (id, name, role, program) VALUES (?,?,?,?)`);
    users.forEach((u) => ins.run(...u));
  });

  const adv = new AsesoriasService(db, clock);
  const res = new ReservasService(db, clock);
  const plan: [string, string, string, number, string, number, number, 'PRESENCIAL' | 'VIRTUAL', string][] = [
    ['asesor-ana', 'Bases de Datos', 'Normalización y llaves foráneas', 1, '16:00', 60, 4, 'PRESENCIAL', 'Aula 3'],
    ['asesor-ana', 'Programación Orientada a Objetos', 'Herencia y polimorfismo', 2, '17:00', 60, 3, 'VIRTUAL', 'Meet (enlace demo)'],
    ['asesor-luis', 'Redes de Computadoras', 'Subredes y direccionamiento IP', 2, '16:00', 90, 5, 'PRESENCIAL', 'Lab 2'],
    ['asesor-luis', 'Matemáticas Discretas', 'Grafos y árboles', 3, '15:00', 60, 2, 'PRESENCIAL', 'Aula 5'],
    ['asesor-marta', 'Inglés', 'Práctica de conversación B1', 3, '18:00', 45, 6, 'VIRTUAL', 'Meet (enlace demo)'],
    ['asesor-marta', 'Estadística', 'Distribuciones de probabilidad', 4, '16:30', 60, 4, 'PRESENCIAL', 'Aula 1'],
    ['asesor-ana', 'Desarrollo Web', 'Introducción a APIs REST', 5, '17:00', 90, 5, 'VIRTUAL', 'Meet (enlace demo)'],
    ['asesor-luis', 'Sistemas Operativos', 'Planificación de procesos', 6, '16:00', 60, 3, 'PRESENCIAL', 'Aula 2'],
  ];
  const ids = plan.map((p) => adv.publish(p[0], { subject: p[1], topic: p[2], date: addDays(today, p[3]), startTime: p[4], durationMin: p[5], capacity: p[6], modality: p[7], place: p[8] }).id);
  const bookings: [string, number][] = [
    ['A0001', 0], ['A0002', 0], ['A0003', 0], ['A0004', 0], // Bases de Datos: 4/4 → llena
    ['A0001', 2], ['A0005', 2], ['A0006', 3], ['A0002', 4], ['A0007', 1], ['A0008', 5],
  ];
  bookings.forEach(([s, i]) => res.book(s, ids[i]));

  if (opts.utm === false) return;
  const { state } = buildDemoState({ groups: 12, teachers: 24, rooms: 14, students: 60, seed: 2026, config: { passes: 3 } });
  new UtmService(db, clock).importState(state);
}
