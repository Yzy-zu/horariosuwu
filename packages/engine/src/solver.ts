import type { EngineConfig } from './config';
import { cell } from './grid';
import { Occupancy } from './occupancy';
import { groupPenalty, totalPenalty } from './scoring';
import type { Block, Group, Room, RoomKind, ScheduleState, Subject, Teacher } from './types';

/** Reparte las horas semanales de una materia en sesiones de 1 a 3 horas (determinista). */
export function splitHours(hours: number): number[] {
  const out: number[] = [];
  let n = hours;
  while (n > 0) {
    const take = n >= 5 ? 3 : n >= 2 ? 2 : 1;
    out.push(take);
    n -= take;
  }
  return out;
}

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface Var {
  id: string;
  groupId: string;
  subjectId: string;
  len: number;
  /** Profesor fijo, o null si el motor puede elegir entre los elegibles. */
  teacherId: string | null;
  /** Bloque existente que fue expulsado y debe recolocarse en otro lugar. */
  origin?: Block;
}

interface Cand {
  day: number;
  start: number;
  teacherId: string;
  roomId: string;
  evict: number[];
  cost: number;
}

export interface SearchContext {
  state: ScheduleState;
  cfg: EngineConfig;
  groupById: Map<string, Group>;
  teacherById: Map<string, Teacher>;
  subjectById: Map<string, Subject>;
  roomsByKind: Record<RoomKind, Room[]>;
  teachersBySubject: Map<string, Teacher[]>;
  blocked: Map<string, Uint8Array>;
}

export function buildContext(state: ScheduleState, cfg: EngineConfig, extraGroups: Group[] = []): SearchContext {
  const groupById = new Map([...state.groups, ...extraGroups].map((g) => [g.id, g]));
  const teacherById = new Map(state.teachers.map((t) => [t.id, t]));
  const subjectById = new Map(state.subjects.map((s) => [s.id, s]));
  const roomsByKind: Record<RoomKind, Room[]> = { AULA: [], LAB: [] };
  for (const r of state.rooms) roomsByKind[r.kind].push(r);
  for (const k of ['AULA', 'LAB'] as const) roomsByKind[k].sort((a, b) => a.capacity - b.capacity || a.id.localeCompare(b.id));
  const teachersBySubject = new Map<string, Teacher[]>();
  for (const t of state.teachers) for (const s of t.subjectIds) (teachersBySubject.get(s) ?? teachersBySubject.set(s, []).get(s)!).push(t);
  const blocked = new Map<string, Uint8Array>();
  for (const t of state.teachers) {
    const a = new Uint8Array(65);
    for (const c of t.unavailable ?? []) a[c] = 1;
    blocked.set(t.id, a);
  }
  return { state, cfg, groupById, teacherById, subjectById, roomsByKind, teachersBySubject, blocked };
}

export interface Solution {
  newBlocks: Block[];
  /** Bloques existentes movidos (con su nueva posición). */
  moved: Block[];
  nodes: number;
}

export interface SearchOptions {
  maxEvictions: number;
  noise: number;
  rng: () => number;
  nodeLimit: number;
  deadline: number;
}

/**
 * Búsqueda con retroceso (CSP): variable = sesión por colocar; dominio = (día, hora, profesor, aula).
 * Heurística MRV (la sesión con menos opciones primero) + orden de valores por penalización de reglas suaves.
 * Con maxEvictions > 0 permite expulsar bloques existentes (no bloqueados) y los recoloca como nuevas variables.
 */
export class Search {
  nodes = 0;
  aborted = false;
  private vars: Var[];
  private done: boolean[];
  private evictedCount = 0;
  private protectedIdx = new Set<number>();
  private placed: { var: number; blockIdx: number }[] = [];
  private movedFrom = new Map<string, Block>();

  constructor(
    private ctx: SearchContext,
    private occ: Occupancy,
    vars: Var[],
    private opt: SearchOptions,
  ) {
    this.vars = [...vars];
    this.done = this.vars.map(() => false);
  }

  run(): Solution | null {
    const ok = this.rec();
    if (!ok) return null;
    const newBlocks: Block[] = [];
    const moved: Block[] = [];
    for (const p of this.placed) {
      const b = this.occ.store[p.blockIdx];
      if (this.vars[p.var].origin) moved.push(b);
      else newBlocks.push(b);
    }
    return { newBlocks, moved, nodes: this.nodes };
  }

  /** Deshace todas las colocaciones y expulsiones (el índice queda como al inicio). */
  private rec(): boolean {
    if (this.nodes++ > this.opt.nodeLimit || (this.nodes % 64 === 0 && Date.now() > this.opt.deadline)) {
      this.aborted = true;
      return false;
    }
    let pick = -1;
    let pickCands: Cand[] = [];
    let bestN = Infinity;
    let remaining = 0;
    for (let i = 0; i < this.vars.length; i++) {
      if (this.done[i]) continue;
      remaining++;
      let cands = this.candidates(this.vars[i], false);
      if (cands.length === 0 && this.evictedCount < this.opt.maxEvictions) cands = this.candidates(this.vars[i], true);
      if (cands.length === 0) return false; // callejón sin salida (forward checking)
      if (cands.length < bestN || (cands.length === bestN && this.vars[i].len > this.vars[pick].len)) {
        bestN = cands.length;
        pick = i;
        pickCands = cands;
      }
    }
    if (pick < 0) return true; // todas colocadas
    void remaining;
    const v = this.vars[pick];
    // Valores: sin expulsión primero, luego por costo (+ ruido para generar variantes)
    const noise = this.opt.noise;
    const scored = pickCands
      .map((c) => ({ c, k: c.cost + (noise > 0 ? this.opt.rng() * noise : 0) + c.evict.length * 1000 }))
      .sort((a, b) => a.k - b.k);
    const limit = Math.min(scored.length, 16);
    for (let n = 0; n < limit; n++) {
      const c = scored[n].c;
      const undo = this.apply(pick, v, c);
      if (this.rec()) return true;
      this.undo(undo);
      if (this.aborted) return false;
    }
    return false;
  }

  private apply(varIdx: number, v: Var, c: Cand) {
    const evicted: { idx: number; block: Block; varIdx: number }[] = [];
    for (const i of c.evict) {
      const b = this.occ.store[i];
      this.occ.release(i);
      this.vars.push({ id: b.id, groupId: b.groupId, subjectId: b.subjectId, len: b.len, teacherId: b.teacherId, origin: b });
      this.done.push(false);
      evicted.push({ idx: i, block: b, varIdx: this.vars.length - 1 });
      this.movedFrom.set(b.id, b);
      this.evictedCount++;
    }
    const block: Block = { id: v.id, groupId: v.groupId, subjectId: v.subjectId, teacherId: c.teacherId, roomId: c.roomId, day: c.day, start: c.start, len: v.len };
    const blockIdx = this.occ.add(block);
    this.protectedIdx.add(blockIdx);
    this.done[varIdx] = true;
    this.placed.push({ var: varIdx, blockIdx });
    return { varIdx, evicted, blockIdx };
  }

  private undo(u: { varIdx: number; evicted: { idx: number; block: Block; varIdx: number }[]; blockIdx: number }) {
    this.placed.pop();
    this.done[u.varIdx] = false;
    this.protectedIdx.delete(u.blockIdx);
    this.occ.pop();
    for (let k = u.evicted.length - 1; k >= 0; k--) {
      const e = u.evicted[k];
      this.vars.pop();
      this.done.pop();
      this.occ.restore(e.idx);
      this.movedFrom.delete(e.block.id);
      this.evictedCount--;
    }
  }

  private candidates(v: Var, allowEvict: boolean): Cand[] {
    const { ctx, occ } = this;
    const group = ctx.groupById.get(v.groupId)!;
    const subject = ctx.subjectById.get(v.subjectId)!;
    let teachers: Teacher[];
    if (v.teacherId) {
      const t = ctx.teacherById.get(v.teacherId);
      teachers = t ? [t] : [];
    } else {
      teachers = [...(ctx.teachersBySubject.get(v.subjectId) ?? [])]
        .sort((a, b) => occ.teacherLoad(a.id) - occ.teacherLoad(b.id) || a.id.localeCompare(b.id))
        .slice(0, 4);
    }
    const rooms = ctx.roomsByKind[subject.roomKind].filter((r) => r.capacity >= group.size);
    const groupKey = `g:${group.id}`;
    const groupBlocks = occ.groupBlocks(group.id);
    const out: Cand[] = [];
    const budget = this.opt.maxEvictions - this.evictedCount;
    const basePenalty = totalPenalty(groupPenalty(groupBlocks, group, ctx.cfg));
    for (let day = 0; day < 5; day++) {
      if (group.freeDay === day) continue;
      for (let start = group.windowFrom; start + v.len <= group.windowTo; start++) {
        if (v.origin && v.origin.day === day && v.origin.start === start) continue;
        const base = cell(day, start);
        if (!occ.isFree(groupKey, base, v.len)) continue;
        for (const t of teachers) {
          const bl = ctx.blocked.get(t.id)!;
          let ok = true;
          for (let k = 0; k < v.len; k++) if (bl[base + k]) { ok = false; break; }
          if (!ok) continue;
          if (t.maxWeeklyHours !== undefined && occ.teacherLoad(t.id) + v.len > t.maxWeeklyHours) continue;
          const tOwners = new Set<number>();
          occ.owners(`t:${t.id}`, base, v.len, tOwners);
          if (tOwners.size > 0 && !allowEvict) continue;
          let strictTaken = 0;
          let evictTaken = 0;
          for (const r of rooms) {
            const owners = new Set<number>(tOwners);
            occ.owners(`r:${r.id}`, base, v.len, owners);
            if (owners.size === 0) {
              if (strictTaken >= 2) continue;
              strictTaken++;
            } else {
              if (!allowEvict || evictTaken >= 1 || owners.size > budget) continue;
              let evictable = true;
              for (const i of owners) {
                const b = occ.store[i];
                if (b.locked || this.protectedIdx.has(i) || b.groupId === v.groupId) { evictable = false; break; }
              }
              if (!evictable) continue;
              evictTaken++;
            }
            out.push({ day, start, teacherId: t.id, roomId: r.id, evict: [...owners], cost: 0 });
          }
        }
      }
    }
    // costo de reglas suaves (solo para candidatos; delta de penalización del grupo + movimientos + balance de carga)
    const w = ctx.cfg.weights;
    for (const c of out) {
      const trial: Block = { id: v.id, groupId: v.groupId, subjectId: v.subjectId, teacherId: c.teacherId, roomId: c.roomId, day: c.day, start: c.start, len: v.len };
      const p = totalPenalty(groupPenalty([...groupBlocks, trial], group, ctx.cfg));
      c.cost = p - basePenalty + c.evict.length * w.moves + occ.teacherLoad(c.teacherId) * w.load;
    }
    return out;
  }
}

/** Explica en lenguaje claro por qué una sesión no tiene dónde colocarse. */
export function explainVar(ctx: SearchContext, occ: Occupancy, v: Var): string {
  const group = ctx.groupById.get(v.groupId)!;
  const subject = ctx.subjectById.get(v.subjectId)!;
  const teachers = v.teacherId ? [ctx.teacherById.get(v.teacherId)].filter(Boolean) as Teacher[] : ctx.teachersBySubject.get(v.subjectId) ?? [];
  if (teachers.length === 0) return `No hay profesor que imparta ${subject.name}${v.teacherId ? ` (${v.teacherId} no existe)` : ''}.`;
  const rooms = ctx.roomsByKind[subject.roomKind].filter((r) => r.capacity >= group.size);
  if (rooms.length === 0) return `No hay ${subject.roomKind === 'LAB' ? 'laboratorio' : 'aula'} con capacidad para ${group.size} alumnos (${subject.name}).`;
  const tally = { grupo: 0, profesor: 0, aula: 0, ventana: 0 };
  for (let day = 0; day < 5; day++) {
    for (let start = 0; start + v.len <= 13; start++) {
      if (group.freeDay === day || start < group.windowFrom || start + v.len > group.windowTo) { tally.ventana++; continue; }
      const base = cell(day, start);
      if (!occ.isFree(`g:${group.id}`, base, v.len)) { tally.grupo++; continue; }
      const tFree = teachers.some((t) => occ.isFree(`t:${t.id}`, base, v.len) && !(t.unavailable ?? []).some((c) => c >= base && c < base + v.len));
      if (!tFree) { tally.profesor++; continue; }
      tally.aula++;
    }
  }
  const worst = (Object.entries(tally) as [keyof typeof tally, number][]).sort((a, b) => b[1] - a[1])[0][0];
  const who = teachers.length === 1 ? teachers[0].name : `los profesores de ${subject.name}`;
  const msg: Record<typeof worst, string> = {
    ventana: `La ventana horaria de ${group.name} es demasiado estrecha para ${v.len} h de ${subject.name}.`,
    grupo: `${group.name} ya no tiene ${v.len} h seguidas libres para ${subject.name}.`,
    profesor: `${who} no tiene ${v.len} h seguidas libres dentro de la ventana permitida de ${group.name}.`,
    aula: `No queda ${subject.roomKind === 'LAB' ? 'laboratorio' : 'aula'} libre en los horarios disponibles para ${subject.name}.`,
  };
  return msg[worst];
}
