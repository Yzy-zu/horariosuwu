import Database from 'better-sqlite3';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export type Db = Database.Database;

const MIGRATIONS: string[] = [
  /* 1 · asesorías (F1, F2, F3) */
  `
  CREATE TABLE users (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('ESTUDIANTE','ASESOR','COORDINADOR')),
    program TEXT NOT NULL DEFAULT ''
  );
  CREATE TABLE advisories (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    advisor_id TEXT NOT NULL REFERENCES users(id),
    subject TEXT NOT NULL,
    topic TEXT NOT NULL,
    starts_at TEXT NOT NULL,           -- 'AAAA-MM-DDTHH:MM' hora del campus
    ends_at TEXT NOT NULL,
    capacity INTEGER NOT NULL CHECK (capacity BETWEEN 1 AND 10),
    seats_taken INTEGER NOT NULL DEFAULT 0,
    modality TEXT NOT NULL CHECK (modality IN ('PRESENCIAL','VIRTUAL')),
    place TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'ABIERTA' CHECK (status IN ('ABIERTA','CANCELADA')),
    created_at TEXT NOT NULL,
    CHECK (seats_taken BETWEEN 0 AND capacity),
    CHECK (ends_at > starts_at)
  );
  CREATE INDEX idx_adv_starts ON advisories(starts_at);
  CREATE INDEX idx_adv_subject ON advisories(subject);
  CREATE INDEX idx_adv_advisor ON advisories(advisor_id, starts_at);
  CREATE TABLE bookings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    advisory_id INTEGER NOT NULL REFERENCES advisories(id),
    student_id TEXT NOT NULL REFERENCES users(id),
    status TEXT NOT NULL DEFAULT 'ACTIVA' CHECK (status IN ('ACTIVA','CANCELADA')),
    idempotency_key TEXT,
    created_at TEXT NOT NULL,
    cancelled_at TEXT
  );
  -- Un alumno no puede tener dos reservas ACTIVAS en la misma asesoría (garantía a nivel de BD)
  CREATE UNIQUE INDEX uq_booking_active ON bookings(advisory_id, student_id) WHERE status = 'ACTIVA';
  CREATE UNIQUE INDEX uq_booking_idem ON bookings(student_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
  CREATE INDEX idx_booking_student ON bookings(student_id, status);
  `,
  /* 2 · motor de asignación UTM */
  `
  CREATE TABLE utm_subjects (id TEXT PRIMARY KEY, name TEXT NOT NULL, weekly_hours INTEGER NOT NULL CHECK (weekly_hours BETWEEN 1 AND 15), room_kind TEXT NOT NULL CHECK (room_kind IN ('AULA','LAB')));
  CREATE TABLE utm_teachers (id TEXT PRIMARY KEY, name TEXT NOT NULL, subject_ids TEXT NOT NULL, unavailable TEXT NOT NULL DEFAULT '[]', max_weekly_hours INTEGER);
  CREATE TABLE utm_rooms (id TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('AULA','LAB')), capacity INTEGER NOT NULL CHECK (capacity > 0));
  CREATE TABLE utm_groups (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, career TEXT NOT NULL, term INTEGER NOT NULL, size INTEGER NOT NULL,
    shift TEXT NOT NULL CHECK (shift IN ('MATUTINO','VESPERTINO')), window_from INTEGER NOT NULL, window_to INTEGER NOT NULL, free_day INTEGER
  );
  CREATE TABLE utm_courses (group_id TEXT NOT NULL REFERENCES utm_groups(id), subject_id TEXT NOT NULL REFERENCES utm_subjects(id), teacher_id TEXT, PRIMARY KEY (group_id, subject_id));
  CREATE TABLE utm_blocks (
    id TEXT PRIMARY KEY, group_id TEXT NOT NULL REFERENCES utm_groups(id), subject_id TEXT NOT NULL, teacher_id TEXT NOT NULL,
    room_id TEXT NOT NULL, day INTEGER NOT NULL CHECK (day BETWEEN 0 AND 4), start INTEGER NOT NULL CHECK (start BETWEEN 0 AND 12),
    len INTEGER NOT NULL CHECK (len BETWEEN 1 AND 6), locked INTEGER NOT NULL DEFAULT 0,
    CHECK (start + len <= 13)
  );
  CREATE INDEX idx_blk_group ON utm_blocks(group_id);
  CREATE INDEX idx_blk_teacher ON utm_blocks(teacher_id, day, start);
  CREATE INDEX idx_blk_room ON utm_blocks(room_id, day, start);
  CREATE TABLE utm_enrollments (student_id TEXT NOT NULL, subject_id TEXT NOT NULL, group_id TEXT NOT NULL, PRIMARY KEY (student_id, subject_id));
  CREATE INDEX idx_enr_group ON utm_enrollments(group_id, subject_id);
  CREATE TABLE utm_meta (id INTEGER PRIMARY KEY CHECK (id = 1), schedule_version INTEGER NOT NULL);
  INSERT INTO utm_meta (id, schedule_version) VALUES (1, 1);
  CREATE TABLE utm_audit (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL, detail TEXT NOT NULL);
  `,
];

export function openDb(file: string): Db {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  db.pragma('synchronous = NORMAL');
  migrate(db);
  return db;
}

export function migrate(db: Db): void {
  const v = db.pragma('user_version', { simple: true }) as number;
  for (let i = v; i < MIGRATIONS.length; i++) {
    db.transaction(() => {
      db.exec(MIGRATIONS[i]);
      db.pragma(`user_version = ${i + 1}`);
    })();
  }
}

/** Transacción de escritura que toma el candado desde el inicio (evita deadlocks entre conexiones). */
export function immediate<T>(db: Db, fn: () => T): T {
  return db.transaction(fn).immediate();
}
