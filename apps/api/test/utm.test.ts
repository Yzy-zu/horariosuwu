import { beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import { openDb } from '../src/db';
import { seed } from '../src/seed';

const clock = () => new Date('2026-11-26T18:00:00Z');
const as = (id: string) => ({ 'x-user-id': id });
const db = openDb(':memory:');
const app = buildApp({ db, clock });
beforeAll(() => seed(db, clock));

const newReq = async () => {
  const cat = (await app.inject({ url: '/api/utm/catalogo' })).json();
  const g = cat.groups[0];
  return {
    cat,
    request: { group: { ...g, id: 'NUEVO1', name: '9Z', size: 24 }, courses: cat.courses[g.id].map((c: any) => ({ subjectId: c.subjectId, teacherId: null })) },
  };
};

describe('motor UTM vía API', () => {
  it('resumen coherente: sin violaciones de reglas duras', async () => {
    const r = (await app.inject({ url: '/api/utm/resumen' })).json();
    expect(r.violations).toBe(0);
    expect(r.groups).toBeGreaterThanOrEqual(10);
    expect(r.students).toBe(60);
  });
  it('solo la coordinación propone; propone, calcula impacto y aplica con versión', async () => {
    const { request } = await newReq();
    expect((await app.inject({ method: 'POST', url: '/api/utm/propuestas', headers: as('A0001'), payload: { request } })).statusCode).toBe(403);
    const p = (await app.inject({ method: 'POST', url: '/api/utm/propuestas', headers: as('coord-1'), payload: { request } })).json();
    expect(p.mode).not.toBe('SIN_SOLUCION');
    const proposal = p.proposals[0];
    const imp = (await app.inject({ method: 'POST', url: '/api/utm/propuestas/impacto', headers: as('coord-1'), payload: { request, proposal } })).json();
    expect(imp.reviewed).toBe(60);
    const ok = await app.inject({ method: 'POST', url: '/api/utm/propuestas/aplicar', headers: as('coord-1'), payload: { request, proposal, expectedVersion: p.version } });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().version).toBe(p.version + 1);
    expect((await app.inject({ url: '/api/utm/resumen' })).json().violations).toBe(0);
    // reaplicar con versión vieja → 409; mismo grupo ya existe → 422
    const stale = await app.inject({ method: 'POST', url: '/api/utm/propuestas/aplicar', headers: as('coord-1'), payload: { request, proposal, expectedVersion: p.version } });
    expect(stale.statusCode).toBe(409);
    expect(stale.json().code).toBe('VERSION_DESACTUALIZADA');
    const dup = await app.inject({ method: 'POST', url: '/api/utm/propuestas/aplicar', headers: as('coord-1'), payload: { request, proposal, expectedVersion: ok.json().version } });
    expect(dup.statusCode).toBe(422);
  });
  it('rechaza una propuesta manipulada que viola reglas duras', async () => {
    const { request } = await newReq();
    const req2 = { ...request, group: { ...request.group, id: 'NUEVO2', name: '9Y' } };
    const p = (await app.inject({ method: 'POST', url: '/api/utm/propuestas', headers: as('coord-1'), payload: { request: req2 } })).json();
    const bad = structuredClone(p.proposals[0]);
    bad.newBlocks[1] = { ...bad.newBlocks[1], day: bad.newBlocks[0].day, start: bad.newBlocks[0].start }; // choque del grupo consigo mismo
    const r = await app.inject({ method: 'POST', url: '/api/utm/propuestas/aplicar', headers: as('coord-1'), payload: { request: req2, proposal: bad, expectedVersion: p.version } });
    expect(r.statusCode).toBe(422);
    expect(r.json().code).toBe('REGLAS_VIOLADAS');
    expect((await app.inject({ url: '/api/utm/resumen' })).json().violations).toBe(0);
  });
  it('explica por qué no hay solución cuando la solicitud es imposible', async () => {
    const { request } = await newReq();
    const imposible = { ...request, group: { ...request.group, id: 'NUEVO3', windowFrom: 0, windowTo: 1 } };
    const p = (await app.inject({ method: 'POST', url: '/api/utm/propuestas', headers: as('coord-1'), payload: { request: imposible } })).json();
    expect(p.mode).toBe('SIN_SOLUCION');
    expect(p.diagnostics.length).toBeGreaterThan(0);
  });
  it('alumno: valida choques, sugiere alternativa y confirma solo sin choques', async () => {
    const cat = (await app.inject({ url: '/api/utm/catalogo' })).json();
    const tt = (await app.inject({ url: '/api/utm/alumnos/A0001/horario', headers: as('A0001') })).json().blocks;
    expect(tt.length).toBeGreaterThan(5);
    expect((await app.inject({ url: '/api/utm/alumnos/A0002/horario', headers: as('A0001') })).statusCode).toBe(403);
    const sel = cat.courses[cat.groups[0].id].map((c: any) => ({ subjectId: c.subjectId, groupId: cat.groups[0].id }));
    const ok = (await app.inject({ method: 'POST', url: '/api/utm/seleccion/validar', payload: { selection: sel } })).json();
    expect(ok.canConfirm).toBe(true);
    const put = await app.inject({ method: 'PUT', url: '/api/utm/alumnos/A0003/inscripcion', headers: as('A0003'), payload: { selection: sel } });
    expect(put.statusCode).toBe(200);
    expect((await app.inject({ method: 'PUT', url: '/api/utm/alumnos/A0004/inscripcion', headers: as('A0003'), payload: { selection: sel } })).statusCode).toBe(403);
  });
});
