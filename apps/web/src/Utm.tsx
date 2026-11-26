import { useEffect, useMemo, useState } from 'react';
import { CELLS, DAY_NAMES, hourLabel } from '@horarios/engine';
import { api, errText } from './api';
import { Grid, type GridBlock } from './Grid';

const hh = (n: number) => `${String(7 + n).padStart(2, '0')}:00`;

export function UtmPanel() {
  const [sum, setSum] = useState<any>(null);
  const [cat, setCat] = useState<any>(null);
  const [view, setView] = useState({ kind: 'groupId', id: '' });
  const [blocks, setBlocks] = useState<any[]>([]);
  const [rules, setRules] = useState<any>(null);
  useEffect(() => {
    api('GET', '/api/utm/resumen').then(setSum);
    api('GET', '/api/utm/catalogo').then((c) => { setCat(c); setView({ kind: 'groupId', id: c.groups[0]?.id ?? '' }); });
    api('GET', '/api/utm/reglas').then(setRules);
  }, []);
  useEffect(() => { if (view.id) api('GET', `/api/utm/horario?${view.kind}=${view.id}`).then((r) => setBlocks(r.blocks)); }, [view]);
  const subj = useMemo(() => new Map<string, any>((cat?.subjects ?? []).map((s: any) => [s.id, s])), [cat]);
  const grid: GridBlock[] = blocks.map((b) => ({ ...b, label: subj.get(b.subjectId)?.name ?? b.subjectId, sub: view.kind === 'groupId' ? `${b.teacherId} · ${b.roomId}` : b.groupId }));
  const options = !cat ? [] : view.kind === 'groupId' ? cat.groups.map((g: any) => [g.id, g.name + ' · ' + g.career]) : view.kind === 'teacherId' ? cat.teachers.map((t: any) => [t.id, t.name]) : cat.rooms.map((r: any) => [r.id, r.name]);
  return (
    <>
      <h1>Panel de horarios UTM</h1>
      {sum && <div className="grid3" style={{ marginBottom: 16 }}>
        {[['Grupos', sum.groups], ['Profesores', sum.teachers], ['Aulas y labs', sum.rooms], ['Bloques', sum.blocks], ['Alumnos', sum.students], ['Violaciones', sum.violations]].map(([k, v]) => <div className="kpi" key={String(k)}><span className="muted small">{k}</span><b style={{ color: k === 'Violaciones' && v === 0 ? 'var(--ok)' : undefined }}>{v}</b></div>)}
      </div>}
      <div className="card">
        <div className="row">
          <div><label>Ver horario por</label><select value={view.kind} onChange={(e) => setView({ kind: e.target.value, id: '' })}><option value="groupId">Grupo</option><option value="teacherId">Profesor</option><option value="roomId">Aula</option></select></div>
          <div className="grow"><label>Selección</label><select value={view.id} onChange={(e) => setView({ ...view, id: e.target.value })}><option value="">— elegir —</option>{options.map(([id, n]: string[]) => <option key={id} value={id}>{n}</option>)}</select></div>
        </div>
        <div style={{ marginTop: 12 }}><Grid blocks={grid} /></div>
      </div>
      {rules && <div className="card"><h2>Reglas que respeta el motor</h2>
        <div className="grid3">{rules.rules.map((r: any) => <div key={r.id}><span className={`badge ${r.kind === 'dura' ? 'bad' : 'ok'}`}>{r.id} · {r.kind}</span><div><b style={{ color: 'var(--ink)' }}>{r.title}</b></div><div className="muted small">{r.text}</div></div>)}</div></div>}
    </>
  );
}

export function UtmNuevo({ toast }: { toast: (m: string) => void }) {
  const [cat, setCat] = useState<any>(null);
  const [g, setG] = useState({ id: '', name: '', career: 'Tecnologías de la Información', term: 1, size: 25, shift: 'MATUTINO', windowFrom: 0, windowTo: 9, freeDay: '' });
  const [chosen, setChosen] = useState<Record<string, string>>({});
  const [res, setRes] = useState<any>(null);
  const [sel, setSel] = useState(0);
  const [impact, setImpact] = useState<any>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { api('GET', '/api/utm/catalogo').then(setCat); }, []);
  const subj = useMemo(() => new Map<string, any>((cat?.subjects ?? []).map((s: any) => [s.id, s])), [cat]);
  const request = () => ({
    group: { ...g, id: g.id || `G-${g.name}`.replace(/\s/g, ''), term: +g.term, size: +g.size, windowFrom: +g.windowFrom, windowTo: +g.windowTo, freeDay: g.freeDay === '' ? null : +g.freeDay },
    courses: Object.entries(chosen).map(([subjectId, teacherId]) => ({ subjectId, teacherId: teacherId || null })),
  });
  const calcular = async () => {
    setBusy(true); setErr(''); setImpact(null); setRes(null);
    try { const r = await api('POST', '/api/utm/propuestas', { request: request() }); setRes(r); setSel(0); } catch (e) { setErr(errText(e)); }
    setBusy(false);
  };
  const prop = res?.proposals?.[sel];
  const verImpacto = async () => { try { setImpact(await api('POST', '/api/utm/propuestas/impacto', { request: request(), proposal: prop })); } catch (e) { setErr(errText(e)); } };
  const aplicar = async () => {
    try { const r = await api('POST', '/api/utm/propuestas/aplicar', { request: request(), proposal: prop, expectedVersion: res.version }); toast(`Propuesta ${prop.id} aplicada · versión ${r.version}`); setRes(null); setImpact(null); }
    catch (e: any) { setErr(errText(e)); if (e?.code === 'VERSION_DESACTUALIZADA') setRes(null); }
  };
  const gridBlocks: GridBlock[] = prop ? [
    ...prop.newBlocks.map((b: any) => ({ ...b, label: subj.get(b.subjectId)?.name, sub: `${b.teacherId} · ${b.roomId}`, mark: 'new' as const })),
  ] : [];
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setG({ ...g, [k]: e.target.value });
  const teachersFor = (sid: string) => (cat?.teachers ?? []).filter((t: any) => t.subjectIds.includes(sid));
  return (
    <>
      <h1>Nuevo grupo · asignación inteligente</h1>
      <p className="muted">El motor acomoda el grupo sin cruces de profesor, aula ni grupo. Si hace falta, mueve el mínimo de bloques existentes y te muestra a quién afecta antes de aplicar.</p>
      <div className="card">
        <div className="row">
          <div><label>Nombre</label><input value={g.name} onChange={set('name')} placeholder="7C" /></div>
          <div className="grow"><label>Carrera</label><input value={g.career} onChange={set('career')} /></div>
          <div><label>Cuatrimestre</label><input type="number" min={1} max={12} value={g.term} onChange={set('term')} /></div>
          <div><label>Alumnos</label><input type="number" min={1} max={80} value={g.size} onChange={set('size')} /></div>
          <div><label>Turno</label><select value={g.shift} onChange={(e) => setG({ ...g, shift: e.target.value, windowFrom: e.target.value === 'MATUTINO' ? 0 : 4, windowTo: e.target.value === 'MATUTINO' ? 9 : 13 })}><option>MATUTINO</option><option>VESPERTINO</option></select></div>
          <div><label>Desde</label><select value={g.windowFrom} onChange={set('windowFrom')}>{Array.from({ length: 12 }, (_, i) => <option key={i} value={i}>{hh(i)}</option>)}</select></div>
          <div><label>Hasta</label><select value={g.windowTo} onChange={set('windowTo')}>{Array.from({ length: 13 }, (_, i) => i + 1).map((i) => <option key={i} value={i}>{hh(i)}</option>)}</select></div>
          <div><label>Día libre</label><select value={g.freeDay} onChange={set('freeDay')}><option value="">Ninguno</option>{DAY_NAMES.map((d, i) => <option key={d} value={i}>{d}</option>)}</select></div>
        </div>
        <h3 style={{ marginTop: 14 }}>Materias (y profesor opcional)</h3>
        <div className="grid3">
          {cat?.subjects.map((s: any) => (
            <label className="chk" key={s.id} style={{ marginBottom: 0 }}>
              <input type="checkbox" checked={s.id in chosen} onChange={(e) => { const c = { ...chosen }; if (e.target.checked) c[s.id] = ''; else delete c[s.id]; setChosen(c); }} />
              <span>{s.name} <span className="muted small">{s.weeklyHours} h{s.roomKind === 'LAB' ? ' · lab' : ''}</span></span>
              {s.id in chosen && <select value={chosen[s.id]} onChange={(e) => setChosen({ ...chosen, [s.id]: e.target.value })}><option value="">Auto</option>{teachersFor(s.id).map((t: any) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>}
            </label>
          ))}
        </div>
        <div style={{ marginTop: 12 }}><button className="btn" disabled={busy || !g.name || !Object.keys(chosen).length} onClick={calcular}>{busy ? 'Calculando…' : 'Calcular propuestas'}</button></div>
      </div>
      {err && <div className="alert bad">{err}</div>}
      {res && res.mode === 'SIN_SOLUCION' && <div className="alert warn"><b>Sin solución con las restricciones actuales.</b><ul>{res.diagnostics.map((d: string) => <li key={d}>{d}</li>)}</ul></div>}
      {prop && (
        <div className="card">
          <div className={`alert ${res.mode === 'SIN_MOVER' ? 'ok' : 'warn'}`}>{res.mode === 'SIN_MOVER' ? 'Se acomodó sin mover ningún grupo existente.' : `Para acomodarlo se mueven ${prop.moves.length} bloque(s) de otros grupos.`}</div>
          <div className="tabs">{res.proposals.map((p: any, i: number) => <button key={p.id} className={i === sel ? 'on' : ''} onClick={() => { setSel(i); setImpact(null); }}>Propuesta {p.id} · {p.score}</button>)}</div>
          <div className="row small muted" style={{ marginBottom: 8 }}>
            <span>Huecos: <b>{prop.stats.gapHours} h</b></span><span>Bloques movidos: <b>{prop.stats.movedBlocks}</b></span><span>Días: <b>{prop.stats.days.map((d: number) => DAY_NAMES[d]).join(', ')}</b></span>
          </div>
          <Grid blocks={gridBlocks} />
          {prop.moves.length > 0 && <><h3 style={{ marginTop: 12 }}>Movimientos</h3><ul>{prop.moves.map((m: any) => <li key={m.blockId}>{m.groupId} · {subj.get(m.subjectId)?.name}: {DAY_NAMES[m.from.day]} {hourLabel(m.from.start)} ({m.from.roomId}) → {DAY_NAMES[m.to.day]} {hourLabel(m.to.start)} ({m.to.roomId})</li>)}</ul></>}
          <div className="row" style={{ marginTop: 12 }}>
            <button className="btn ghost" onClick={verImpacto}>Ver impacto en alumnos</button>
            <button className="btn" onClick={aplicar}>Aplicar propuesta {prop.id}</button>
          </div>
          {impact && <div className="grid3" style={{ marginTop: 12 }}>
            <div className="kpi"><span className="muted small">Alumnos revisados</span><b>{impact.reviewed}</b></div>
            <div className="kpi"><span className="muted small">Sin cambios</span><b>{impact.unchanged}</b></div>
            <div className="kpi"><span className="muted small">Se resuelve solo</span><b style={{ color: 'var(--ok)' }}>{impact.autoResolved}</b></div>
            <div className="kpi"><span className="muted small">Requiere decisión</span><b style={{ color: impact.needsDecision ? 'var(--warn)' : undefined }}>{impact.needsDecision}</b></div>
          </div>}
        </div>
      )}
      <span hidden>{CELLS}</span>
    </>
  );
}

export function UtmAlumno({ toast, uid }: { toast: (m: string) => void; uid: string }) {
  const [cat, setCat] = useState<any>(null);
  const [byS, setByS] = useState<Record<string, Set<string>>>({});
  const [blocks, setBlocks] = useState<any[]>([]);
  const [sel, setSel] = useState<Record<string, string>>({});
  const [rep, setRep] = useState<any>(null);
  useEffect(() => {
    (async () => {
      const [c, all] = await Promise.all([api('GET', '/api/utm/catalogo'), api('GET', '/api/utm/horario')]);
      setCat(c); setBlocks(all.blocks);
      const m: Record<string, Set<string>> = {};
      for (const b of all.blocks) (m[b.subjectId] ??= new Set()).add(b.groupId);
      setByS(m);
      try { const mine = await api('GET', `/api/utm/alumnos/${uid}/horario`); const s: Record<string, string> = {}; for (const b of mine.blocks) s[b.subjectId] = b.groupId; setSel(s); } catch { /* sin inscripción */ }
    })().catch(() => {});
  }, [uid]);
  const selection = Object.entries(sel).filter(([, g]) => g).map(([subjectId, groupId]) => ({ subjectId, groupId }));
  useEffect(() => { if (selection.length) api('POST', '/api/utm/seleccion/validar', { selection }).then(setRep).catch(() => {}); else setRep(null); }, [JSON.stringify(selection)]); // eslint-disable-line
  const subj = useMemo(() => new Map<string, any>((cat?.subjects ?? []).map((s: any) => [s.id, s])), [cat]);
  const grid: GridBlock[] = blocks.filter((b) => sel[b.subjectId] === b.groupId).map((b) => ({ ...b, label: subj.get(b.subjectId)?.name, sub: `${b.groupId} · ${b.roomId}`, mark: rep?.conflictingSubjects.includes(b.subjectId) ? 'moved' as const : undefined }));
  const confirmar = async () => { try { await api('PUT', `/api/utm/alumnos/${uid}/inscripcion`, { selection }); toast('Inscripción confirmada ✔'); } catch (e) { toast(errText(e)); } };
  return (
    <>
      <h1>Mi horario · elegir grupos</h1>
      <p className="muted">Si dos materias chocan, te avisamos al instante y te sugerimos un grupo alternativo.</p>
      <div className="card"><div className="grid3">
        {Object.keys(byS).sort().map((sid) => (
          <div key={sid}><label>{subj.get(sid)?.name ?? sid}</label>
            <select value={sel[sid] ?? ''} onChange={(e) => setSel({ ...sel, [sid]: e.target.value })}><option value="">No cursar</option>{[...byS[sid]].sort().map((gid) => <option key={gid} value={gid}>Grupo {gid}</option>)}</select></div>
        ))}
      </div></div>
      {rep && rep.conflicts.length > 0 && <div className="alert bad"><b>Hay choques de horario:</b><ul>{rep.conflicts.map((c: any, i: number) => <li key={i}>{subj.get(c.subjectIds[0])?.name} y {subj.get(c.subjectIds[1])?.name} · {DAY_NAMES[c.day]} {hourLabel(c.start)} ({c.len} h)</li>)}</ul>
        {rep.suggestions.map((s: any) => <button key={s.subjectId} className="btn ghost sm" onClick={() => setSel({ ...sel, [s.subjectId]: s.toGroupId })}>Cambiar {subj.get(s.subjectId)?.name} al grupo {s.toGroupId}</button>)}</div>}
      {rep?.canConfirm && <div className="alert ok">Sin choques. Puedes confirmar.</div>}
      <div className="card"><Grid blocks={grid} /><div style={{ marginTop: 12 }}><button className="btn" disabled={!rep?.canConfirm} onClick={confirmar}>Confirmar inscripción</button></div></div>
    </>
  );
}
