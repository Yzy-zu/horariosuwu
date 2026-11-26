import { parentPort, workerData } from 'node:worker_threads';
import { openDb } from '../src/db';
import { ReservasService } from '../src/asesorias';

const { file, advisoryId, students } = workerData as { file: string; advisoryId: number; students: string[] };
const db = openDb(file);
const svc = new ReservasService(db, () => new Date('2026-11-26T18:00:00Z'));
const out: Record<string, string> = {};
for (const s of students) {
  try { svc.book(s, advisoryId); out[s] = 'OK'; } catch (e) { out[s] = (e as { code?: string }).code ?? 'ERR'; }
}
db.close();
parentPort!.postMessage(out);
