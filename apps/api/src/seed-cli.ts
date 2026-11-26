import { rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from './db';
import { seed } from './seed';

const here = dirname(fileURLToPath(import.meta.url));
const file = process.env.DB_FILE ?? resolve(here, '../../../data/horarios.db');
for (const s of ['', '-wal', '-shm']) rmSync(file + s, { force: true });
const db = openDb(file);
seed(db);
console.log(`Base de datos reiniciada con datos de demostración en ${file}`);
db.close();
