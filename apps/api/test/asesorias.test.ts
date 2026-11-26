import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { buildSync } from 'esbuild';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import { openDb, type Db } from '../src/db';
import { seed } from '../src/seed';

const NOW = new Date('2026-11-26T18:00:00Z'); // 12:00 hora del campus
const clock = () => NOW;
const as = (id: string, extra: Record<string, string> = {}) => ({ 'x-user-id': id, ...extra });
const body = (over = {}) => ({ subject: 'Álgebra', topic: 'Matrices y determinantes', date: '2026-12-02', startTime: '16:00', durationMin: 60, capacity: 2, modality: 'PRESENCIAL', place: 'Aula 9', ...over });

let db: Db;
let app: ReturnType<typeof buildApp>;
beforeEach(() => {
  db = openDb(':memory:');
  seed(db, clock, { utm: false });
  app = buildApp({ db, clock });
});

describe('F1 · publicar', () => {
  it('un asesor publica y aparece en la consulta (≥5 ejemplos sembrados)', async () => {
    const before = (await app.inject({ url: '/api/asesorias?pageSize=50' })).json().total;
    expect(before).toBeGreaterThanOrEqual(5);
    const r = await app.inject({ method: 'POST', url: '/api/asesorias', headers: as('asesor-ana'), payload: body() });
    expect(r.statusCode).toBe(201);
    expect(r.headers.location).toBe(`/api/asesorias/${r.json().id}`);
    expect((await app.inject({ url: '/api/asesorias?pageSize=50' })).json().total).toBe(before + 1);
  });
  it('rechaza sin identificación, con rol incorrecto, datos inválidos, pasado y fecha inexistente', async () => {
    expect((await app.inject({ method: 'POST', url: '/api/asesorias', payload: body() })).statusCode).toBe(401);
    expect((await app.inject({ method: 'POST', url: '/api/asesorias', headers: as('A0001'), payload: body() })).statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: '/api/asesorias', headers: as('asesor-ana'), payload: body({ capacity: 0 }) })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: '/api/asesorias', headers: as('asesor-ana'), payload: body({ date: '2026-11-25' }) })).json().code).toBe('FECHA_PASADA');
    expect((await app.inject({ method: 'POST', url: '/api/asesorias', headers: as('asesor-ana'), payload: body({ date: '2026-02-31' }) })).json().code).toBe('FECHA_INVALIDA');
    expect((await app.inject({ method: 'POST', url: '/api/asesorias', headers: as('asesor-ana'), payload: body({ startTime: '20:30', durationMin: 60 }) })).json().code).toBe('FUERA_DE_HORARIO');
  });
  it('impide que un asesor se traslape consigo mismo', async () => {
    await app.inject({ method: 'POST', url: '/api/asesorias', headers: as('asesor-marta'), payload: body() });
    const r = await app.inject({ method: 'POST', url: '/api/asesorias', headers: as('asesor-marta'), payload: body({ startTime: '16:30' }) });
    expect(r.statusCode).toBe(409);
    expect(r.json().code).toBe('TRASLAPE_ASESOR');
    // pegadas (16:00-17:00 y 17:00-18:00) sí se permiten
    expect((await app.inject({ method: 'POST', url: '/api/asesorias', headers: as('asesor-marta'), payload: body({ startTime: '17:00' }) })).statusCode).toBe(201);
  });
});

describe('F2 · consultar', () => {
  it('filtra por materia, texto, modalidad, disponibilidad y pagina', async () => {
    const q = async (s: string) => (await app.inject({ url: `/api/asesorias${s}` })).json();
    expect((await q('?subject=bases%20de%20datos')).total).toBe(1);
    expect((await q('?q=grafos')).items[0].subject).toBe('Matemáticas Discretas');
    expect((await q('?modality=VIRTUAL')).items.every((i: any) => i.modality === 'VIRTUAL')).toBe(true);
    const all = (await q('?pageSize=50')).total;
    const avail = (await q('?onlyAvailable=true&pageSize=50')).total;
    expect(avail).toBe(all - 1); // Bases de Datos está llena
    const p1 = await q('?pageSize=3&page=1');
    const p2 = await q('?pageSize=3&page=2');
    expect(p1.items).toHaveLength(3);
    expect(p1.items[0].id).not.toBe(p2.items[0].id);
    expect((await q('?q=%25')).total).toBe(0); // el comodín se escapa
  });
  it('valida los parámetros y devuelve 404 si no existe', async () => {
    expect((await app.inject({ url: '/api/asesorias?from=hoy' })).statusCode).toBe(400);
    expect((await app.inject({ url: '/api/asesorias/99999' })).statusCode).toBe(404);
    expect((await app.inject({ url: '/api/asesorias/abc' })).statusCode).toBe(400);
  });
  it('no lista asesorías pasadas ni canceladas', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/asesorias', headers: as('asesor-marta'), payload: body() });
    await app.inject({ method: 'DELETE', url: `/api/asesorias/${r.json().id}`, headers: as('asesor-marta') });
    expect((await app.inject({ url: '/api/asesorias?q=Matrices' })).json().total).toBe(0);
  });
});

describe('F3 · reservar', () => {
  const book = (stu: string, id: number, h: Record<string, string> = {}) => app.inject({ method: 'POST', url: `/api/asesorias/${id}/reservas`, headers: as(stu, h) });
  const newAdv = async (cap = 2, over = {}, who = 'asesor-marta') => (await app.inject({ method: 'POST', url: '/api/asesorias', headers: as(who), payload: body({ capacity: cap, ...over }) })).json().id as number;

  it('reserva, descuenta cupo y aparece en "mis reservas"', async () => {
    const id = await newAdv();
    const r = await book('A0001', id);
    expect(r.statusCode).toBe(201);
    expect((await app.inject({ url: `/api/asesorias/${id}` })).json().seatsLeft).toBe(1);
    expect((await app.inject({ url: '/api/mis-reservas', headers: as('A0001') })).json().some((x: any) => x.advisoryId === id)).toBe(true);
  });
  it('rechaza duplicado, propia asesoría, sin cupo, cruce de horario e iniciada', async () => {
    const id = await newAdv(1);
    await book('A0001', id);
    expect((await book('A0001', id)).json().code).toBe('RESERVA_DUPLICADA');
    expect((await book('A0002', id)).json().code).toBe('SIN_CUPO');
    expect((await app.inject({ method: 'POST', url: `/api/asesorias/${id}/reservas`, headers: as('asesor-marta') })).statusCode).toBe(403);
    const id2 = await newAdv(3, { startTime: '16:30' }, 'asesor-ana');
    expect((await book('A0001', id2)).json().code).toBe('CRUCE_DE_HORARIO');
    db.prepare(`UPDATE advisories SET starts_at='2026-11-26T11:00', ends_at='2026-11-26T12:00' WHERE id=?`).run(id2);
    expect((await book('A0003', id2)).json().code).toBe('ASESORIA_INICIADA');
  });
  it('cancelar libera el lugar, es idempotente y solo lo hace el dueño', async () => {
    const id = await newAdv(1);
    const bk = (await book('A0001', id)).json();
    expect((await app.inject({ method: 'DELETE', url: `/api/reservas/${bk.id}`, headers: as('A0002') })).statusCode).toBe(403);
    expect((await app.inject({ method: 'DELETE', url: `/api/reservas/${bk.id}`, headers: as('A0001') })).json().status).toBe('CANCELADA');
    expect((await app.inject({ method: 'DELETE', url: `/api/reservas/${bk.id}`, headers: as('A0001') })).statusCode).toBe(200);
    expect((await app.inject({ url: `/api/asesorias/${id}` })).json().seatsLeft).toBe(1);
    expect((await book('A0002', id)).statusCode).toBe(201);
    expect((await book('A0001', id)).json().code).toBe('SIN_CUPO');
  });
  it('idempotencia: el reintento con la misma llave no duplica ni consume otro lugar', async () => {
    const id = await newAdv(3);
    const a = await book('A0001', id, { 'idempotency-key': 'llave-12345678' });
    const b = await book('A0001', id, { 'idempotency-key': 'llave-12345678' });
    expect(a.statusCode).toBe(201);
    expect(b.statusCode).toBe(200);
    expect(b.json().id).toBe(a.json().id);
    expect((await app.inject({ url: `/api/asesorias/${id}` })).json().seatsLeft).toBe(2);
  });
  it('cancelar la asesoría cancela sus reservas y no deja reservar', async () => {
    const id = await newAdv(3);
    await book('A0001', id);
    await app.inject({ method: 'DELETE', url: `/api/asesorias/${id}`, headers: as('asesor-marta') });
    expect((await book('A0002', id)).json().code).toBe('ASESORIA_CANCELADA');
    expect((await app.inject({ url: '/api/mis-reservas', headers: as('A0001') })).json().find((x: any) => x.advisoryId === id).status).toBe('CANCELADA');
  });
  it('concurrencia (misma conexión): 8 alumnos compiten por 3 lugares → exactamente 3 reservas', async () => {
    const id = await newAdv(3);
    const students = ['A0001', 'A0002', 'A0003', 'A0004', 'A0005', 'A0006', 'A0007', 'A0008'];
    const rs = await Promise.all(students.map((s) => book(s, id)));
    expect(rs.filter((r) => r.statusCode === 201)).toHaveLength(3);
    expect(rs.filter((r) => r.json().code === 'SIN_CUPO')).toHaveLength(5);
    const row = db.prepare(`SELECT seats_taken FROM advisories WHERE id=?`).get(id) as { seats_taken: number };
    expect(row.seats_taken).toBe(3);
  });
});

describe('concurrencia real: conexiones independientes (worker_threads) al mismo archivo', () => {
  const dir = mkdtempSync(join(tmpdir(), 'horarios-'));
  afterAll(() => { try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* Windows puede retener el archivo unos instantes; es un directorio temporal */ } });
  it('4 hilos × 4 alumnos compiten por 5 lugares → nunca se sobrepasa el cupo ni hay duplicados', async () => {
    const file = join(dir, 'c.db');
    const dbf = openDb(file);
    seed(dbf, clock, { utm: false });
    const a = buildApp({ db: dbf, clock });
    const id = (await a.inject({ method: 'POST', url: '/api/asesorias', headers: as('asesor-marta'), payload: body({ capacity: 5, date: '2026-12-03' }) })).json().id;
    const all = ['A0001', 'A0002', 'A0003', 'A0004', 'A0005', 'A0006', 'A0007', 'A0008'];
    // El worker se empaqueta a JavaScript plano: no depende de cargadores de TS ni de la versión de Node/SO.
    const workerJs = fileURLToPath(new URL('./.booking-worker.bundle.mjs', import.meta.url)); // junto al proyecto para resolver better-sqlite3
    buildSync({ entryPoints: [fileURLToPath(new URL('./booking-worker.ts', import.meta.url))], bundle: true, platform: 'node', format: 'esm', external: ['better-sqlite3'], outfile: workerJs, logLevel: 'silent' });
    const mk = (students: string[]) =>
      new Promise<Record<string, string>>((ok, ko) => {
        const w = new Worker(workerJs, { workerData: { file, advisoryId: id, students } });
        w.once('message', ok); w.once('error', ko);
      });
    // cada alumno lo intentan 2 hilos a la vez (duplicado) y 8 alumnos compiten por 5 lugares
    const results = await Promise.all([mk(all), mk([...all].reverse()), mk(all.slice(2)), mk(all.slice(0, 6))]);
    const merged = results.flatMap((r) => Object.values(r));
    expect(merged.every((x) => ['OK', 'SIN_CUPO', 'RESERVA_DUPLICADA'].includes(x))).toBe(true);
    const row = dbf.prepare(`SELECT seats_taken FROM advisories WHERE id=?`).get(id) as { seats_taken: number };
    const active = dbf.prepare(`SELECT COUNT(*) n, COUNT(DISTINCT student_id) d FROM bookings WHERE advisory_id=? AND status='ACTIVA'`).get(id) as { n: number; d: number };
    expect(row.seats_taken).toBe(5);
    expect(active).toEqual({ n: 5, d: 5 });
    dbf.close();
    rmSync(workerJs, { force: true });
  }, 60000);
});
