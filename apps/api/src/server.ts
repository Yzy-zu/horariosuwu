import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from './app';
import { openDb } from './db';
import { seedIfEmpty } from './seed';

const here = dirname(fileURLToPath(import.meta.url));
const dbFile = process.env.DB_FILE ?? resolve(here, '../../../data/horarios.db');
const db = openDb(dbFile);
seedIfEmpty(db);
const app = buildApp({ db, staticDir: resolve(here, '../../web/dist'), logger: true });
const port = Number(process.env.PORT ?? 3000);
app.listen({ port, host: process.env.HOST ?? '0.0.0.0' }).then(() => console.log(`Horarios UwU en http://localhost:${port}  (BD: ${dbFile})`));
for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => app.close().then(() => { db.close(); process.exit(0); }));
