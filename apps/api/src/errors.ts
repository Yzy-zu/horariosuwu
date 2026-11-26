import type { FastifyInstance } from 'fastify';
import { ZodError } from 'zod';

/** Error de dominio con formato RFC 7807 (problem+json). */
export class AppError extends Error {
  constructor(
    public status: number,
    public code: string,
    public title: string,
    detail?: string,
    public extra?: Record<string, unknown>,
  ) {
    super(detail ?? title);
  }
}
export const notFound = (what: string) => new AppError(404, 'NO_ENCONTRADO', `${what} no encontrado`);
export const conflict = (code: string, title: string, detail?: string, extra?: Record<string, unknown>) => new AppError(409, code, title, detail, extra);
export const forbidden = (detail: string) => new AppError(403, 'PROHIBIDO', 'Acción no permitida', detail);

export function registerErrorHandler(app: FastifyInstance): void {
  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof ZodError) {
      return reply.status(400).type('application/problem+json').send({
        type: 'about:blank', title: 'Datos inválidos', status: 400, code: 'VALIDACION',
        detail: err.issues.map((i) => `${i.path.join('.') || 'cuerpo'}: ${i.message}`).join('; '),
        issues: err.issues,
      });
    }
    if (err instanceof AppError) {
      return reply.status(err.status).type('application/problem+json').send({
        type: 'about:blank', title: err.title, status: err.status, code: err.code, detail: err.message, ...err.extra,
      });
    }
    const status = (err as { statusCode?: number }).statusCode ?? 500;
    if (status >= 500) app.log.error(err);
    return reply.status(status).type('application/problem+json').send({
      type: 'about:blank', title: status >= 500 ? 'Error interno' : 'Solicitud incorrecta', status, code: status >= 500 ? 'INTERNO' : 'SOLICITUD',
      detail: status >= 500 ? 'Ocurrió un error inesperado.' : (err as Error).message,
    });
  });
}
