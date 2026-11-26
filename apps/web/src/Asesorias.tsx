import { useCallback, useEffect, useState } from 'react';
import { api, errText, fmt, getUser } from './api';

export function Asesorias({ toast, role }: { toast: (m: string) => void; role: string }) {
  const [f, setF] = useState({ q: '', subject: '', modality: '', from: '', to: '', onlyAvailable: false });
  const [page, setPage] = useState(1);
  const [data, setData] = useState<{ items: any[]; total: number; pageSize: number } | null>(null);
  const [subjects, setSubjects] = useState<string[]>([]);
  const [err, setErr] = useState('');

  const load = useCallback(async () => {
    const p = new URLSearchParams({ page: String(page), pageSize: '8' });
    if (f.q) p.set('q', f.q); if (f.subject) p.set('subject', f.subject); if (f.modality) p.set('modality', f.modality);
    if (f.from) p.set('from', f.from); if (f.to) p.set('to', f.to); if (f.onlyAvailable) p.set('onlyAvailable', 'true');
    try { setData(await api('GET', `/api/asesorias?${p}`)); setErr(''); } catch (e) { setErr(errText(e)); }
  }, [f, page]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { api('GET', '/api/asesorias/materias').then(setSubjects).catch(() => {}); }, []);

  const reservar = async (id: number) => {
    try {
      await api('POST', `/api/asesorias/${id}/reservas`, undefined, { 'idempotency-key': crypto.randomUUID() });
      toast('Reserva registrada ✔'); void load();
    } catch (e) { toast(errText(e)); void load(); }
  };
  const set = (k: string, v: unknown) => { setPage(1); setF({ ...f, [k]: v }); };
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <>
      <h1>Consultar asesorías</h1>
      <p className="muted">Asesorías entre estudiantes (ODS 4 · Educación de calidad). Filtra y reserva tu lugar.</p>
      <div className="card row">
        <div className="grow"><label>Buscar</label><input value={f.q} onChange={(e) => set('q', e.target.value)} placeholder="Materia, tema o asesor" /></div>
        <div className="grow"><label>Materia</label><select value={f.subject} onChange={(e) => set('subject', e.target.value)}><option value="">Todas</option>{subjects.map((s) => <option key={s}>{s}</option>)}</select></div>
        <div><label>Modalidad</label><select value={f.modality} onChange={(e) => set('modality', e.target.value)}><option value="">Todas</option><option>PRESENCIAL</option><option>VIRTUAL</option></select></div>
        <div><label>Desde</label><input type="date" value={f.from} onChange={(e) => set('from', e.target.value)} /></div>
        <div><label>Hasta</label><input type="date" value={f.to} onChange={(e) => set('to', e.target.value)} /></div>
        <label className="chk" style={{ marginBottom: 0 }}><input type="checkbox" checked={f.onlyAvailable} onChange={(e) => set('onlyAvailable', e.target.checked)} /> Solo con lugar</label>
      </div>
      {err && <div className="alert bad">{err}</div>}
      <div className="list">
        {data?.items.map((a) => (
          <div className="item" key={a.id}>
            <div>
              <b style={{ color: 'var(--ink)' }}>{a.subject}</b> — {a.topic}
              <div className="meta">{fmt(a.startsAt)}–{a.endsAt.slice(11)} · {a.advisorName} · {a.place} · <span className="badge gray">{a.modality}</span></div>
            </div>
            <div className="row" style={{ alignItems: 'center' }}>
              <span className={`badge ${a.seatsLeft === 0 ? 'bad' : a.seatsLeft === 1 ? 'warn' : 'ok'}`}>{a.seatsLeft === 0 ? 'Llena' : `${a.seatsLeft} de ${a.capacity} lugares`}</span>
              <button className="btn sm" disabled={a.seatsLeft === 0 || role !== 'ESTUDIANTE'} title={role !== 'ESTUDIANTE' ? 'Entra como estudiante para reservar' : ''} onClick={() => reservar(a.id)}>Reservar</button>
            </div>
          </div>
        ))}
        {data && data.items.length === 0 && <div className="card muted">No hay asesorías con esos filtros.</div>}
      </div>
      {data && <div className="row" style={{ marginTop: 12, alignItems: 'center' }}>
        <button className="btn ghost sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>← Anterior</button>
        <span className="muted small">Página {page} de {pages} · {data.total} resultados</span>
        <button className="btn ghost sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>Siguiente →</button>
      </div>}
      <span hidden>{getUser()}</span>
    </>
  );
}

export function Publicar({ toast }: { toast: (m: string) => void }) {
  const [v, setV] = useState({ subject: '', topic: '', date: '', startTime: '16:00', durationMin: 60, capacity: 3, modality: 'PRESENCIAL', place: '' });
  const [mine, setMine] = useState<any[]>([]);
  const [err, setErr] = useState('');
  const load = () => api('GET', '/api/mis-asesorias').then(setMine).catch(() => setMine([]));
  useEffect(() => { void load(); }, []);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    try { await api('POST', '/api/asesorias', { ...v, durationMin: +v.durationMin, capacity: +v.capacity }); toast('Horario publicado ✔'); setErr(''); void load(); }
    catch (x) { setErr(errText(x)); }
  };
  const cancel = async (id: number) => { try { await api('DELETE', `/api/asesorias/${id}`); toast('Asesoría cancelada'); void load(); } catch (x) { toast(errText(x)); } };
  const up = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setV({ ...v, [k]: e.target.value });
  return (
    <>
      <h1>Publicar horario de asesoría</h1>
      <form className="card" onSubmit={submit}>
        <div className="row">
          <div className="grow"><label>Materia</label><input required value={v.subject} onChange={up('subject')} /></div>
          <div className="grow"><label>Tema</label><input required value={v.topic} onChange={up('topic')} /></div>
        </div>
        <div className="row" style={{ marginTop: 10 }}>
          <div><label>Fecha</label><input required type="date" value={v.date} onChange={up('date')} /></div>
          <div><label>Inicio</label><input required type="time" value={v.startTime} onChange={up('startTime')} /></div>
          <div><label>Duración (min)</label><select value={v.durationMin} onChange={up('durationMin')}>{[30, 45, 60, 90, 120].map((n) => <option key={n}>{n}</option>)}</select></div>
          <div><label>Cupo</label><input type="number" min={1} max={10} value={v.capacity} onChange={up('capacity')} /></div>
          <div><label>Modalidad</label><select value={v.modality} onChange={up('modality')}><option>PRESENCIAL</option><option>VIRTUAL</option></select></div>
          <div className="grow"><label>Lugar o enlace</label><input required value={v.place} onChange={up('place')} /></div>
        </div>
        {err && <div className="alert bad">{err}</div>}
        <div style={{ marginTop: 12 }}><button className="btn">Publicar</button></div>
      </form>
      <h2>Mis asesorías</h2>
      <div className="list">
        {mine.map((a) => (
          <div className="item" key={a.id}>
            <div><b style={{ color: 'var(--ink)' }}>{a.subject}</b> — {a.topic}<div className="meta">{fmt(a.startsAt)} · {a.seatsTaken}/{a.capacity} reservas {a.attendees.length > 0 && `(${a.attendees.map((x: any) => x.name).join(', ')})`}</div></div>
            <div>{a.status === 'CANCELADA' ? <span className="badge bad">Cancelada</span> : <button className="btn danger sm" onClick={() => cancel(a.id)}>Cancelar</button>}</div>
          </div>
        ))}
        {mine.length === 0 && <div className="card muted">Aún no has publicado asesorías.</div>}
      </div>
    </>
  );
}

export function MisReservas({ toast }: { toast: (m: string) => void }) {
  const [rows, setRows] = useState<any[]>([]);
  const load = () => api('GET', '/api/mis-reservas').then(setRows).catch(() => setRows([]));
  useEffect(() => { void load(); }, []);
  const cancel = async (id: number) => { try { await api('DELETE', `/api/reservas/${id}`); toast('Reserva cancelada'); void load(); } catch (x) { toast(errText(x)); } };
  return (
    <>
      <h1>Mis reservas</h1>
      <div className="list">
        {rows.map((r) => (
          <div className="item" key={r.bookingId}>
            <div><b style={{ color: 'var(--ink)' }}>{r.subject}</b> — {r.topic}<div className="meta">{fmt(r.startsAt)}–{r.endsAt.slice(11)} · {r.advisorName} · {r.place}</div></div>
            <div>{r.status === 'ACTIVA' ? <button className="btn ghost sm" onClick={() => cancel(r.bookingId)}>Cancelar reserva</button> : <span className="badge gray">Cancelada</span>}</div>
          </div>
        ))}
        {rows.length === 0 && <div className="card muted">No tienes reservas.</div>}
      </div>
    </>
  );
}
