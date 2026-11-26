import fastifyStatic from '@fastify/static';
import { RULES, ALGORITHM_STEPS, validateSchedule } from '@horarios/engine';
import {
  ApplyBodySchema, ImpactBodySchema, ListAdvisoriesSchema, ProposeBodySchema, PublishAdvisorySchema, SelectionSchema, type Role,
} from '@horarios/shared';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import { existsSync } from 'node:fs';
import { AsesoriasService, ReservasService } from './asesorias';
import type { Clock } from './clock';
import type { Db } from './db';
import { AppError, forbidden, notFound, registerErrorHandler } from './errors';
import { UtmService } from './utm';

export interface AppOptions {
  db: Db;
  clock?: Clock;
  staticDir?: string;
  logger?: boolean;
}

interface User { id: string; name: string; role: Role }

export function buildApp(opts: AppOptions): FastifyInstance {
  const app = Fastify({ logger: opts.logger ?? false, bodyLimit: 1_000_000 });
  const clock = opts.clock ?? (() => new Date());
  const { db } = opts;
  const adv = new AsesoriasService(db, clock);
  const res = new ReservasService(db, clock);
  const utm = new UtmService(db, clock);
  registerErrorHandler(app);

  /** Autenticación de DEMO: cabecera x-user-id con un usuario ficticio sembrado. No hay contraseñas ni datos personales reales. */
  const userStmt = db.prepare(`SELECT id, name, role FROM users WHERE id=?`);
  const auth = (req: FastifyRequest, roles?: Role[]): User => {
    const id = req.headers['x-user-id'];
    if (typeof id !== 'string' || !id) throw new AppError(401, 'NO_AUTENTICADO', 'Falta identificarse', 'Envía la cabecera x-user-id con un usuario de demostración.');
    const u = userStmt.get(id) as User | undefined;
    if (!u) throw new AppError(401, 'USUARIO_DESCONOCIDO', 'Usuario desconocido');
    if (roles && !roles.includes(u.role)) throw forbidden(`Se requiere rol ${roles.join(' o ')}.`);
    return u;
  };
  const intParam = (v: string): number => {
    const n = Number(v);
    if (!Number.isInteger(n) || n < 1) throw new AppError(400, 'PARAMETRO', 'Identificador inválido');
    return n;
  };

  app.get('/api/salud', async () => ({ ok: true, scheduleVersion: utm.version() }));
  app.get('/api/usuarios-demo', async () => db.prepare(`SELECT id, name, role, program FROM users ORDER BY role, id`).all());

  // ---------- F1 · Publicar horarios ----------
  app.post('/api/asesorias', async (req, reply) => {
    const u = auth(req, ['ASESOR', 'COORDINADOR']);
    const row = adv.publish(u.id, PublishAdvisorySchema.parse(req.body));
    return reply.status(201).header('Location', `/api/asesorias/${row.id}`).send(row);
  });
  app.delete('/api/asesorias/:id', async (req) => {
    const u = auth(req, ['ASESOR', 'COORDINADOR']);
    return adv.cancelAdvisory(u.id, intParam((req.params as { id: string }).id));
  });
  app.get('/api/mis-asesorias', async (req) => adv.mine(auth(req, ['ASESOR', 'COORDINADOR']).id));

  // ---------- F2 · Consultar asesorías ----------
  app.get('/api/asesorias', async (req) => adv.list(ListAdvisoriesSchema.parse(req.query)));
  app.get('/api/asesorias/materias', async () => adv.subjects());
  app.get('/api/asesorias/:id', async (req) => adv.get(intParam((req.params as { id: string }).id)));

  // ---------- F3 · Registrar reserva ----------
  app.post('/api/asesorias/:id/reservas', async (req, reply) => {
    const u = auth(req, ['ESTUDIANTE']);
    const key = req.headers['idempotency-key'];
    if (key !== undefined && (typeof key !== 'string' || key.length < 8 || key.length > 80)) throw new AppError(400, 'IDEMPOTENCIA', 'Idempotency-Key debe tener entre 8 y 80 caracteres');
    const r = res.book(u.id, intParam((req.params as { id: string }).id), key as string | undefined);
    return reply.status(r.replayed ? 200 : 201).send({ ...r.booking, replayed: r.replayed });
  });
  app.delete('/api/reservas/:id', async (req) => res.cancel(auth(req, ['ESTUDIANTE']).id, intParam((req.params as { id: string }).id)));
  app.get('/api/mis-reservas', async (req) => res.mine(auth(req, ['ESTUDIANTE']).id));

  // ---------- Motor de asignación de horarios UTM ----------
  app.get('/api/utm/reglas', async () => ({ rules: RULES, algorithm: ALGORITHM_STEPS }));
  app.get('/api/utm/catalogo', async () => {
    const s = utm.loadState();
    return { version: utm.version(), groups: s.groups, teachers: s.teachers.map(({ id, name, subjectIds }) => ({ id, name, subjectIds })), rooms: s.rooms, subjects: s.subjects, courses: s.courses };
  });
  app.get('/api/utm/horario', async (req) => {
    const q = req.query as { groupId?: string; teacherId?: string; roomId?: string };
    const s = utm.loadState();
    const blocks = s.blocks.filter((b) => (!q.groupId || b.groupId === q.groupId) && (!q.teacherId || b.teacherId === q.teacherId) && (!q.roomId || b.roomId === q.roomId));
    return { version: utm.version(), blocks };
  });
  app.get('/api/utm/resumen', async () => {
    const s = utm.loadState();
    return { version: utm.version(), groups: s.groups.length, teachers: s.teachers.length, rooms: s.rooms.length, blocks: s.blocks.length, students: new Set(s.enrollments.map((e) => e.studentId)).size, violations: validateSchedule(s).length };
  });
  app.post('/api/utm/propuestas', async (req) => {
    auth(req, ['COORDINADOR']);
    const b = ProposeBodySchema.parse(req.body);
    return utm.propose(b.request, b.config);
  });
  app.post('/api/utm/propuestas/impacto', async (req) => {
    auth(req, ['COORDINADOR']);
    const b = ImpactBodySchema.parse(req.body);
    return utm.impact(b.request, b.proposal);
  });
  app.post('/api/utm/propuestas/aplicar', async (req) => {
    const u = auth(req, ['COORDINADOR']);
    const b = ApplyBodySchema.parse(req.body);
    return utm.apply(u.id, b.request, b.proposal, b.expectedVersion);
  });
  app.post('/api/utm/seleccion/validar', async (req) => utm.validateSelection(SelectionSchema.parse(req.body).selection));
  app.put('/api/utm/alumnos/:id/inscripcion', async (req) => {
    const u = auth(req, ['ESTUDIANTE']);
    const id = (req.params as { id: string }).id;
    if (id !== u.id) throw forbidden('Solo puedes inscribirte tú mismo.');
    return utm.enroll(id, SelectionSchema.parse(req.body).selection);
  });
  app.get('/api/utm/alumnos/:id/horario', async (req) => {
    const u = auth(req);
    const id = (req.params as { id: string }).id;
    if (u.role === 'ESTUDIANTE' && u.id !== id) throw forbidden('Solo puedes ver tu propio horario.');
    return { blocks: utm.studentTimetable(id) };
  });

  // ---------- Interfaz web (SPA) ----------
  const hasWeb = !!opts.staticDir && existsSync(opts.staticDir);
  if (hasWeb) app.register(fastifyStatic, { root: opts.staticDir!, wildcard: false });
  app.setNotFoundHandler((req, reply) => {
    if (hasWeb && !req.url.startsWith('/api/')) return reply.sendFile('index.html');
    return reply.status(404).type('application/problem+json').send({ type: 'about:blank', title: 'Ruta no encontrada', status: 404, code: 'RUTA' });
  });
  void notFound;
  return app;
}
