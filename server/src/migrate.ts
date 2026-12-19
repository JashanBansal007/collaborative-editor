import { readdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { closePool, withTransaction } from './db.js';

const here = dirname(fileURLToPath(import.meta.url));

// Migrations live next to the compiled output as well as the source, so resolve
// both layouts: dist/migrate.js -> ../migrations, src/migrate.ts -> ../migrations
const migrationsDir = join(here, '..', 'migrations');

export async function migrate(): Promise<string[]> {
  const files = (await readdir(migrationsDir)).filter((f) => f.endsWith('.sql')).sort();
  const applied: string[] = [];
  await withTransaction(async (client) => {
    await client.query(
      'CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())',
    );
    for (const file of files) {
      const { rows } = await client.query<{ name: string }>(
        'SELECT name FROM schema_migrations WHERE name = $1',
        [file],
      );
      if (rows.length > 0) continue;
      const sql = await readFile(join(migrationsDir, file), 'utf8');
      await client.query(sql);
      await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
      applied.push(file);
    }
  });
  return applied;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  migrate()
    .then((applied) => {
      console.log(applied.length ? `applied: ${applied.join(', ')}` : 'already up to date');
      return closePool();
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
