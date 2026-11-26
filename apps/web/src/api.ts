export interface ApiError { status: number; code: string; title: string; detail?: string; [k: string]: unknown }

let currentUser = localStorage.getItem('uid') ?? '';
export const setUser = (id: string) => { currentUser = id; localStorage.setItem('uid', id); };
export const getUser = () => currentUser;

export async function api<T = any>(method: string, url: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
  const r = await fetch(url, {
    method,
    headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(currentUser ? { 'x-user-id': currentUser } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = r.status === 204 ? null : await r.json().catch(() => null);
  if (!r.ok) throw { status: r.status, code: data?.code ?? 'ERROR', title: data?.title ?? 'Error', detail: data?.detail, ...data } as ApiError;
  return data as T;
}
export const errText = (e: unknown): string => {
  const x = e as ApiError;
  return x?.detail && x.detail !== x.title ? `${x.title}: ${x.detail}` : x?.title ?? 'Error inesperado';
};
export const fmt = (iso: string) => {
  const [d, t] = iso.split('T');
  const [y, m, dd] = d.split('-').map(Number);
  const dias = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
  return `${dias[new Date(Date.UTC(y, m - 1, dd)).getUTCDay()]} ${String(dd).padStart(2, '0')}/${String(m).padStart(2, '0')} · ${t}`;
};
