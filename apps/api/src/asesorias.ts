import type { ListAdvisories, PublishAdvisory } from '@horarios/shared';
import { addMinutes, campusNow, isRealDate, type Clock } from './clock';
import { immediate, type Db } from './db';
import { AppError, conflict, forbidden, notFound } from './errors';

export interface AdvisoryRow {
  id: number;
  advisorId: string;
  advisorName: string;
  subject: string;
  topic: string;
  startsAt: string;
  endsAt: string;
  capacity: number;
  seatsTaken: number;
  seatsLeft: number;
  modality: string;
  place: string;
  status: string;
}

const SELECT = `
  SELECT a.id, a.advisor_id AS advisorId, u.name AS advisorName, a.subject, a.topic, a.starts_at AS startsAt, a.ends_at AS endsAt,
         a.capacity, a.seats_taken AS seatsTaken, (a.capacity - a.seats_taken) AS seatsLeft, a.modality, a.place, a.status
  FROM advisories a JOIN users u ON u.id = a.advisor_id`;

export class AsesoriasService {
  constructor(private db: Db, private clock: Clock) {}

  /** F1 · Publicar horario de asesoría */
  publish(advisorId: string, input: PublishAdvisory): AdvisoryRow {
    if (!isRealDate(input.date)) throw new AppError(422, 'FECHA_INVALIDA', 'La fecha no existe');
    const startsAt = `${input.date}T${input.startTime}`;
    const endsAt = addMinutes(startsAt, input.durationMin);
    if (endsAt.slice(0, 10) !== input.date) throw new AppError(422, 'CRUCE_DE_DIA', 'La asesoría debe terminar el mismo día');
    if (startsAt <= campusNow(this.clock)) throw new AppError(422, 'FECHA_PASADA', 'La asesoría debe programarse a futuro');
    const hh = Number(input.startTime.slice(0, 2));
    if (hh < 7 || endsAt.slice(11) > '21:00') throw new AppError(422, 'FUERA_DE_HORARIO', 'El horario de asesorías es de 07:00 a 21:00');

    return immediate(this.db, () => {
      const overlap = this.db
        .prepare(`SELECT id FROM advisories WHERE advisor_id = ? AND status = 'ABIERTA' AND starts_at < ? AND ends_at > ? LIMIT 1`)
        .get(advisorId, endsAt, startsAt) as { id: number } | undefined;
      if (overlap) throw conflict('TRASLAPE_ASESOR', 'Ya tienes una asesoría en ese horario', undefined, { conflictingId: overlap.id });
      const info = this.db
        .prepare(`INSERT INTO advisories (advisor_id, subject, topic, starts_at, ends_at, capacity, modality, place, created_at) VALUES (?,?,?,?,?,?,?,?,?)`)
        .run(advisorId, input.subject, input.topic, startsAt, endsAt, input.capacity, input.modality, input.place, campusNow(this.clock));
      return this.get(Number(info.lastInsertRowid));
    });
  }

  get(id: number): AdvisoryRow {
    const row = this.db.prepare(`${SELECT} WHERE a.id = ?`).get(id) as AdvisoryRow | undefined;
    if (!row) throw notFound('Asesoría');
    return row;
  }

  /** F2 · Consultar asesorías (filtros + paginación; por omisión solo futuras y abiertas) */
  list(f: ListAdvisories): { items: AdvisoryRow[]; total: number; page: number; pageSize: number } {
    const where: string[] = [`a.status = 'ABIERTA'`, `a.starts_at > ?`];
    const params: unknown[] = [campusNow(this.clock)];
    if (f.subject) { where.push(`a.subject = ? COLLATE NOCASE`); params.push(f.subject); }
    if (f.q) { where.push(`(a.subject LIKE ? ESCAPE '\\' OR a.topic LIKE ? ESCAPE '\\' OR u.name LIKE ? ESCAPE '\\')`); const like = `%${f.q.replace(/[\\%_]/g, '\\$&')}%`; params.push(like, like, like); }
    if (f.from) { where.push(`a.starts_at >= ?`); params.push(`${f.from}T00:00`); }
    if (f.to) { where.push(`a.starts_at <= ?`); params.push(`${f.to}T23:59`); }
    if (f.modality) { where.push(`a.modality = ?`); params.push(f.modality); }
    if (f.advisorId) { where.push(`a.advisor_id = ?`); params.push(f.advisorId); }
    if (f.onlyAvailable === 'true') where.push(`a.seats_taken < a.capacity`);
    const w = where.join(' AND ');
    const total = (this.db.prepare(`SELECT COUNT(*) AS n FROM advisories a JOIN users u ON u.id = a.advisor_id WHERE ${w}`).get(...params) as { n: number }).n;
    const items = this.db
      .prepare(`${SELECT} WHERE ${w} ORDER BY a.starts_at, a.id LIMIT ? OFFSET ?`)
      .all(...params, f.pageSize, (f.page - 1) * f.pageSize) as AdvisoryRow[];
    return { items, total, page: f.page, pageSize: f.pageSize };
  }

  subjects(): string[] {
    return (this.db.prepare(`SELECT DISTINCT subject FROM advisories WHERE status='ABIERTA' ORDER BY subject`).all() as { subject: string }[]).map((r) => r.subject);
  }

  mine(advisorId: string): (AdvisoryRow & { attendees: { studentId: string; name: string }[] })[] {
    const rows = this.db.prepare(`${SELECT} WHERE a.advisor_id = ? ORDER BY a.starts_at`).all(advisorId) as AdvisoryRow[];
    const att = this.db.prepare(`SELECT b.student_id AS studentId, u.name FROM bookings b JOIN users u ON u.id = b.student_id WHERE b.advisory_id = ? AND b.status='ACTIVA' ORDER BY b.id`);
    return rows.map((r) => ({ ...r, attendees: att.all(r.id) as { studentId: string; name: string }[] }));
  }

  cancelAdvisory(advisorId: string, id: number): AdvisoryRow {
    return immediate(this.db, () => {
      const a = this.get(id);
      if (a.advisorId !== advisorId) throw forbidden('Solo quien publicó la asesoría puede cancelarla.');
      if (a.status === 'CANCELADA') return a;
      const now = campusNow(this.clock);
      this.db.prepare(`UPDATE advisories SET status='CANCELADA' WHERE id=?`).run(id);
      this.db.prepare(`UPDATE bookings SET status='CANCELADA', cancelled_at=? WHERE advisory_id=? AND status='ACTIVA'`).run(now, id);
      this.db.prepare(`UPDATE advisories SET seats_taken=0 WHERE id=?`).run(id);
      return this.get(id);
    });
  }
}

export interface BookingRow {
  id: number;
  advisoryId: number;
  studentId: string;
  status: string;
  createdAt: string;
}

export class ReservasService {
  constructor(private db: Db, private clock: Clock) {}

  /**
   * F3 · Registrar reserva. Atómico y seguro bajo concurrencia:
   *  1) BEGIN IMMEDIATE (un solo escritor a la vez, entre procesos),
   *  2) validaciones de negocio, 3) UPDATE condicional del cupo (seats_taken < capacity),
   *  4) índice único parcial como última barrera contra duplicados, 5) llave de idempotencia para reintentos.
   */
  book(studentId: string, advisoryId: number, idempotencyKey?: string): { booking: BookingRow; replayed: boolean } {
    return immediate(this.db, () => {
      if (idempotencyKey) {
        const prev = this.db.prepare(`SELECT id, advisory_id AS advisoryId, student_id AS studentId, status, created_at AS createdAt FROM bookings WHERE student_id=? AND idempotency_key=?`).get(studentId, idempotencyKey) as BookingRow | undefined;
        if (prev) {
          if (prev.advisoryId !== advisoryId) throw conflict('LLAVE_REUTILIZADA', 'La llave de idempotencia ya se usó con otra asesoría');
          return { booking: prev, replayed: true };
        }
      }
      const a = this.db.prepare(`SELECT id, advisor_id, starts_at, ends_at, status FROM advisories WHERE id=?`).get(advisoryId) as { id: number; advisor_id: string; starts_at: string; ends_at: string; status: string } | undefined;
      if (!a) throw notFound('Asesoría');
      if (a.status !== 'ABIERTA') throw conflict('ASESORIA_CANCELADA', 'La asesoría fue cancelada');
      if (a.starts_at <= campusNow(this.clock)) throw conflict('ASESORIA_INICIADA', 'La asesoría ya inició o terminó');
      if (a.advisor_id === studentId) throw forbidden('No puedes reservar tu propia asesoría.');
      const dup = this.db.prepare(`SELECT id FROM bookings WHERE advisory_id=? AND student_id=? AND status='ACTIVA'`).get(advisoryId, studentId);
      if (dup) throw conflict('RESERVA_DUPLICADA', 'Ya tienes una reserva en esta asesoría');
      const clash = this.db.prepare(
        `SELECT a2.id FROM bookings b JOIN advisories a2 ON a2.id=b.advisory_id
         WHERE b.student_id=? AND b.status='ACTIVA' AND a2.starts_at < ? AND a2.ends_at > ? LIMIT 1`,
      ).get(studentId, a.ends_at, a.starts_at) as { id: number } | undefined;
      if (clash) throw conflict('CRUCE_DE_HORARIO', 'Ya tienes otra asesoría reservada en ese horario', undefined, { conflictingAdvisoryId: clash.id });
      const upd = this.db.prepare(`UPDATE advisories SET seats_taken = seats_taken + 1 WHERE id=? AND seats_taken < capacity`).run(advisoryId);
      if (upd.changes === 0) throw conflict('SIN_CUPO', 'La asesoría ya no tiene lugares disponibles');
      const info = this.db.prepare(`INSERT INTO bookings (advisory_id, student_id, idempotency_key, created_at) VALUES (?,?,?,?)`).run(advisoryId, studentId, idempotencyKey ?? null, campusNow(this.clock));
      return { booking: this.getRow(Number(info.lastInsertRowid)), replayed: false };
    });
  }

  private getRow(id: number): BookingRow {
    return this.db.prepare(`SELECT id, advisory_id AS advisoryId, student_id AS studentId, status, created_at AS createdAt FROM bookings WHERE id=?`).get(id) as BookingRow;
  }

  cancel(studentId: string, bookingId: number): BookingRow {
    return immediate(this.db, () => {
      const b = this.db.prepare(`SELECT id, advisory_id AS advisoryId, student_id AS studentId, status, created_at AS createdAt FROM bookings WHERE id=?`).get(bookingId) as BookingRow | undefined;
      if (!b) throw notFound('Reserva');
      if (b.studentId !== studentId) throw forbidden('Solo puedes cancelar tus propias reservas.');
      if (b.status === 'CANCELADA') return b;
      const a = this.db.prepare(`SELECT starts_at FROM advisories WHERE id=?`).get(b.advisoryId) as { starts_at: string };
      if (a.starts_at <= campusNow(this.clock)) throw conflict('ASESORIA_INICIADA', 'No se puede cancelar una asesoría que ya inició');
      this.db.prepare(`UPDATE bookings SET status='CANCELADA', cancelled_at=? WHERE id=?`).run(campusNow(this.clock), bookingId);
      this.db.prepare(`UPDATE advisories SET seats_taken = seats_taken - 1 WHERE id=? AND seats_taken > 0`).run(b.advisoryId);
      return this.getRow(bookingId);
    });
  }

  mine(studentId: string) {
    return this.db.prepare(
      `SELECT b.id AS bookingId, b.status, b.created_at AS createdAt, a.id AS advisoryId, a.subject, a.topic, a.starts_at AS startsAt, a.ends_at AS endsAt,
              a.modality, a.place, u.name AS advisorName
       FROM bookings b JOIN advisories a ON a.id=b.advisory_id JOIN users u ON u.id=a.advisor_id
       WHERE b.student_id=? ORDER BY a.starts_at`,
    ).all(studentId);
  }
}
