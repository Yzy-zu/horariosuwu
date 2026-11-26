import { useEffect, useState } from 'react';
import { api, getUser, setUser } from './api';
import { Asesorias, MisReservas, Publicar } from './Asesorias';
import { UtmAlumno, UtmNuevo, UtmPanel } from './Utm';

interface U { id: string; name: string; role: string }
const TABS: Record<string, { id: string; label: string }[]> = {
  ESTUDIANTE: [{ id: 'asesorias', label: 'Asesorías' }, { id: 'reservas', label: 'Mis reservas' }, { id: 'alumno', label: 'Mi horario UTM' }, { id: 'panel', label: 'Panel UTM' }],
  ASESOR: [{ id: 'asesorias', label: 'Asesorías' }, { id: 'publicar', label: 'Publicar horario' }, { id: 'panel', label: 'Panel UTM' }],
  COORDINADOR: [{ id: 'asesorias', label: 'Asesorías' }, { id: 'panel', label: 'Panel UTM' }, { id: 'nuevo', label: 'Nuevo grupo' }],
};

export function App() {
  const [users, setUsers] = useState<U[]>([]);
  const [uid, setUid] = useState(getUser());
  const [tab, setTab] = useState('asesorias');
  const [msg, setMsg] = useState('');
  useEffect(() => { api('GET', '/api/usuarios-demo').then((u: U[]) => { setUsers(u); if (!u.some((x) => x.id === getUser())) { setUser(u.find((x) => x.role === 'ESTUDIANTE')!.id); setUid(getUser()); } }); }, []);
  const me = users.find((u) => u.id === uid);
  const toast = (m: string) => { setMsg(m); setTimeout(() => setMsg(''), 3500); };
  const tabs = TABS[me?.role ?? 'ESTUDIANTE'];
  const cur = tabs.some((t) => t.id === tab) ? tab : 'asesorias';
  if (!me) return <main>Cargando…</main>;
  return (
    <>
      <header className="top">
        <div className="brand">Horarios <span>UwU</span></div>
        <nav>{tabs.map((t) => <button key={t.id} className={cur === t.id ? 'on' : ''} onClick={() => setTab(t.id)}>{t.label}</button>)}</nav>
        <div><label style={{ display: 'inline', marginRight: 6 }}>Usuario demo</label>
          <select style={{ width: 'auto' }} value={uid} onChange={(e) => { setUser(e.target.value); setUid(e.target.value); }}>
            {users.map((u) => <option key={u.id} value={u.id}>{u.name} · {u.role.toLowerCase()}</option>)}
          </select></div>
      </header>
      <main key={uid + cur}>
        {cur === 'asesorias' && <Asesorias toast={toast} role={me.role} />}
        {cur === 'publicar' && <Publicar toast={toast} />}
        {cur === 'reservas' && <MisReservas toast={toast} />}
        {cur === 'panel' && <UtmPanel />}
        {cur === 'nuevo' && <UtmNuevo toast={toast} />}
        {cur === 'alumno' && <UtmAlumno toast={toast} uid={uid} />}
      </main>
      {msg && <div className="toast" role="status">{msg}</div>}
    </>
  );
}
