import { DEFAULT_CONFIG, type EngineConfig } from './config';
import { Occupancy } from './occupancy';
import { gapHours, groupPenalty, toScore, totalPenalty } from './scoring';
import { Search, buildContext, explainVar, mulberry32, splitHours, type SearchContext, type Solution, type Var } from './solver';
import type { Block, GroupRequest, Move, Proposal, ProposeResult, ScheduleState, ScoreBreakdown } from './types';
import { validateSchedule } from './validate';

export type PartialConfig = Partial<Omit<EngineConfig, 'weights'>> & { weights?: Partial<EngineConfig['weights']> };

export function resolveConfig(p?: PartialConfig): EngineConfig {
  return { ...DEFAULT_CONFIG, ...p, weights: { ...DEFAULT_CONFIG.weights, ...(p?.weights ?? {}) } };
}

/** Comprobaciones previas: devuelve mensajes claros en vez de fallar dentro de la búsqueda. */
export function checkRequest(state: ScheduleState, req: GroupRequest): string[] {
  const msgs: string[] = [];
  const { group, courses } = req;
  if (state.groups.some((g) => g.id === group.id)) msgs.push(`Ya existe un grupo con identificador ${group.id}.`);
  if (group.windowFrom < 0 || group.windowTo > 13 || group.windowFrom >= group.windowTo) msgs.push('La ventana horaria del grupo no es válida.');
  if (group.size < 1) msgs.push('El grupo debe tener al menos un alumno.');
  const seen = new Set<string>();
  const subjects = new Map(state.subjects.map((s) => [s.id, s]));
  const teachers = new Map(state.teachers.map((t) => [t.id, t]));
  for (const c of courses) {
    const s = subjects.get(c.subjectId);
    if (!s) { msgs.push(`La materia ${c.subjectId} no existe en el catálogo.`); continue; }
    if (seen.has(c.subjectId)) msgs.push(`La materia ${s.name} está repetida.`);
    seen.add(c.subjectId);
    if (c.teacherId) {
      const t = teachers.get(c.teacherId);
      if (!t) msgs.push(`El profesor ${c.teacherId} no existe.`);
      else if (!t.subjectIds.includes(c.subjectId)) msgs.push(`${t.name} no imparte ${s.name}.`);
    }
  }
  if (courses.length === 0) msgs.push('Agrega al menos una materia al grupo.');
  const window = group.windowTo - group.windowFrom;
  const need = courses.reduce((n, c) => n + (subjects.get(c.subjectId)?.weeklyHours ?? 0), 0);
  const days = 5 - (group.freeDay === null ? 0 : 1);
  if (window > 0 && need > window * days) msgs.push(`Las ${need} h semanales no caben en la ventana (${window * days} h disponibles).`);
  return msgs;
}

const signature = (blocks: Block[]): string =>
  blocks
    .map((b) => `${b.id}@${b.day}.${b.start}.${b.roomId}.${b.teacherId}`)
    .sort()
    .join('|');

function buildVars(state: ScheduleState, req: GroupRequest): Var[] {
  const subjects = new Map(state.subjects.map((s) => [s.id, s]));
  const vars: Var[] = [];
  for (const c of req.courses) {
    const s = subjects.get(c.subjectId);
    if (!s) continue;
    splitHours(s.weeklyHours).forEach((len, k) =>
      vars.push({ id: `${req.group.id}-${c.subjectId}-${k + 1}`, groupId: req.group.id, subjectId: c.subjectId, len, teacherId: c.teacherId }),
    );
  }
  return vars;
}

/** Estado resultante de aplicar una propuesta (función pura). */
export function applyProposal(state: ScheduleState, req: GroupRequest, p: Proposal): ScheduleState {
  const moved = new Map(p.moves.map((m) => [m.blockId, m]));
  const blocks = state.blocks.map((b) => {
    const m = moved.get(b.id);
    return m ? { ...b, day: m.to.day, start: m.to.start, roomId: m.to.roomId, teacherId: m.to.teacherId } : b;
  });
  return {
    ...state,
    groups: [...state.groups, req.group],
    blocks: [...blocks, ...p.newBlocks],
    courses: { ...state.courses, [req.group.id]: req.courses },
  };
}

function toProposal(state: ScheduleState, req: GroupRequest, sol: Solution, cfg: EngineConfig, baseline: Set<string>): Proposal | null {
  const movedById = new Map(sol.moved.map((b) => [b.id, b]));
  const moves: Move[] = [];
  for (const b of state.blocks) {
    const m = movedById.get(b.id);
    if (!m) continue;
    moves.push({
      blockId: b.id,
      groupId: b.groupId,
      subjectId: b.subjectId,
      from: { day: b.day, start: b.start, roomId: b.roomId, teacherId: b.teacherId },
      to: { day: m.day, start: m.start, roomId: m.roomId, teacherId: m.teacherId },
    });
  }
  const draft: Proposal = { id: '?', score: 0, breakdown: { gaps: 0, shift: 0, longRun: 0, sameDay: 0, spread: 0, moves: 0 }, newBlocks: sol.newBlocks, moves, stats: { gapHours: 0, movedBlocks: moves.length, days: [] } };
  const next = applyProposal(state, req, draft);
  // Defensa en profundidad: el validador independiente no debe encontrar nada nuevo.
  const introduced = validateSchedule(next).filter((v) => !baseline.has(v.message));
  if (introduced.length > 0) return null;

  const bd: ScoreBreakdown = { ...groupPenalty(sol.newBlocks, req.group, cfg) };
  let moveCost = moves.length * cfg.weights.moves;
  const groupsById = new Map(next.groups.map((g) => [g.id, g]));
  for (const gid of new Set(moves.map((m) => m.groupId))) {
    const g = groupsById.get(gid)!;
    const before = totalPenalty(groupPenalty(state.blocks.filter((b) => b.groupId === gid), g, cfg));
    const after = totalPenalty(groupPenalty(next.blocks.filter((b) => b.groupId === gid), g, cfg));
    moveCost += Math.max(0, after - before);
  }
  bd.moves = moveCost;
  const days = [...new Set(sol.newBlocks.map((b) => b.day))].sort();
  return {
    ...draft,
    score: toScore(totalPenalty(bd)),
    breakdown: bd,
    stats: { gapHours: gapHours(sol.newBlocks), movedBlocks: moves.length, days },
  };
}

function pickDiverse(all: Proposal[]): Proposal[] {
  const sorted = [...all].sort((a, b) => b.score - a.score || a.stats.movedBlocks - b.stats.movedBlocks);
  const chosen: Proposal[] = [];
  const diff = (a: Proposal, b: Proposal): number => {
    const m = new Map(b.newBlocks.map((x) => [x.id, x]));
    return a.newBlocks.filter((x) => { const y = m.get(x.id); return !y || y.day !== x.day || y.start !== x.start; }).length;
  };
  for (const p of sorted) {
    if (chosen.length === 0 || chosen.every((c) => diff(p, c) >= 2)) chosen.push(p);
    if (chosen.length === 3) break;
  }
  for (const p of sorted) {
    if (chosen.length === 3) break;
    if (!chosen.includes(p)) chosen.push(p);
  }
  return chosen.map((p, i) => ({ ...p, id: 'ABC'[i] }));
}

/**
 * Propone cómo acomodar un grupo nuevo: primero sin tocar nada; si no cabe, mueve el mínimo de
 * bloques existentes (hasta cfg.maxMoves) y siempre devuelve variantes verificadas.
 */
export function propose(state: ScheduleState, req: GroupRequest, partial?: PartialConfig): ProposeResult {
  const cfg = resolveConfig(partial);
  const problems = checkRequest(state, req);
  if (problems.length) return { mode: 'SIN_SOLUCION', proposals: [], diagnostics: problems, searchedNodes: 0 };

  const ctx: SearchContext = buildContext(state, cfg, [req.group]);
  const baseline = new Set(validateSchedule(state).map((v) => v.message));
  const vars = buildVars(state, req);
  const deadline = Date.now() + cfg.timeBudgetMs;
  let nodes = 0;

  for (let m = 0; m <= cfg.maxMoves; m++) {
    const found = new Map<string, Proposal>();
    for (let pass = 0; pass < cfg.passes && Date.now() < deadline; pass++) {
      const occ = new Occupancy(state.blocks);
      const search = new Search(ctx, occ, vars, {
        maxEvictions: m,
        noise: pass === 0 ? 0 : 2 + pass * 1.5,
        rng: mulberry32(cfg.seed + pass * 7919 + m),
        nodeLimit: cfg.nodeLimit,
        deadline,
      });
      const sol = search.run();
      nodes += search.nodes;
      if (!sol) {
        if (pass === 0 && !search.aborted) break; // sin solución con este presupuesto: no tiene sentido repetir
        continue;
      }
      const key = signature([...sol.newBlocks, ...sol.moved]);
      if (found.has(key)) continue;
      const prop = toProposal(state, req, sol, cfg, baseline);
      if (prop) found.set(key, prop);
    }
    if (found.size > 0) {
      return { mode: m === 0 ? 'SIN_MOVER' : 'CON_MOVIMIENTOS', proposals: pickDiverse([...found.values()]), diagnostics: [], searchedNodes: nodes };
    }
    if (Date.now() >= deadline) break;
  }
  // Sin solución: explicar de forma clara
  const occ = new Occupancy(state.blocks);
  const diagnostics = vars.map((v) => explainVar(ctx, occ, v)).filter((x, i, a) => a.indexOf(x) === i);
  const timeout = Date.now() >= deadline;
  return {
    mode: 'SIN_SOLUCION',
    proposals: [],
    diagnostics: [...(timeout ? ['Se agotó el tiempo de búsqueda; relaja restricciones e inténtalo de nuevo.'] : []), ...diagnostics.slice(0, 6)],
    searchedNodes: nodes,
  };
}
