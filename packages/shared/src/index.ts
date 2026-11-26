import { z } from 'zod';

export const ROLES = ['ESTUDIANTE', 'ASESOR', 'COORDINADOR'] as const;
export type Role = (typeof ROLES)[number];

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Usa el formato AAAA-MM-DD');
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Usa el formato HH:MM');

/** F1 · Publicar horario de asesoría */
export const PublishAdvisorySchema = z.object({
  subject: z.string().trim().min(2).max(80),
  topic: z.string().trim().min(3).max(160),
  date,
  startTime: time,
  durationMin: z.number().int().min(30).max(120).multipleOf(15),
  capacity: z.number().int().min(1).max(10),
  modality: z.enum(['PRESENCIAL', 'VIRTUAL']),
  place: z.string().trim().min(2).max(80),
});
export type PublishAdvisory = z.infer<typeof PublishAdvisorySchema>;

/** F2 · Consultar asesorías */
export const ListAdvisoriesSchema = z.object({
  subject: z.string().trim().max(80).optional(),
  q: z.string().trim().max(80).optional(),
  from: date.optional(),
  to: date.optional(),
  modality: z.enum(['PRESENCIAL', 'VIRTUAL']).optional(),
  onlyAvailable: z.enum(['true', 'false']).optional(),
  advisorId: z.string().max(40).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(10),
});
export type ListAdvisories = z.infer<typeof ListAdvisoriesSchema>;

/** Motor UTM */
const group = z.object({
  id: z.string().min(1).max(20),
  name: z.string().min(1).max(30),
  career: z.string().min(1).max(80),
  term: z.number().int().min(1).max(12),
  size: z.number().int().min(1).max(80),
  shift: z.enum(['MATUTINO', 'VESPERTINO']),
  windowFrom: z.number().int().min(0).max(12),
  windowTo: z.number().int().min(1).max(13),
  freeDay: z.number().int().min(0).max(4).nullable(),
});
export const GroupRequestSchema = z.object({
  group,
  courses: z.array(z.object({ subjectId: z.string().min(1), teacherId: z.string().nullable() })).min(1).max(12),
});
export const ConfigSchema = z
  .object({ maxMoves: z.number().int().min(0).max(5), timeBudgetMs: z.number().int().min(200).max(10000) })
  .partial();
export const ProposeBodySchema = z.object({ request: GroupRequestSchema, config: ConfigSchema.optional() });

const placement = z.object({ day: z.number().int().min(0).max(4), start: z.number().int().min(0).max(12), roomId: z.string(), teacherId: z.string() });
const block = z.object({
  id: z.string(), groupId: z.string(), subjectId: z.string(), teacherId: z.string(), roomId: z.string(),
  day: z.number().int(), start: z.number().int(), len: z.number().int(), locked: z.boolean().optional(),
});
export const ProposalSchema = z.object({
  id: z.string(),
  score: z.number(),
  breakdown: z.object({ gaps: z.number(), shift: z.number(), longRun: z.number(), sameDay: z.number(), spread: z.number(), moves: z.number() }),
  newBlocks: z.array(block),
  moves: z.array(z.object({ blockId: z.string(), groupId: z.string(), subjectId: z.string(), from: placement, to: placement })),
  stats: z.object({ gapHours: z.number(), movedBlocks: z.number(), days: z.array(z.number()) }),
});
export const ApplyBodySchema = z.object({
  request: GroupRequestSchema,
  proposal: ProposalSchema,
  expectedVersion: z.number().int().min(0),
});
export const ImpactBodySchema = z.object({ request: GroupRequestSchema, proposal: ProposalSchema });
export const SelectionSchema = z.object({
  selection: z.array(z.object({ subjectId: z.string(), groupId: z.string() })).min(1).max(12),
});
