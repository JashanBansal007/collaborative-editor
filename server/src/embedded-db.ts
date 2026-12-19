/**
 * Demo mode: run Postgres inside this process.
 *
 * PGlite is Postgres compiled to WebAssembly. It is served over the Postgres
 * wire protocol on a loopback port, so the rest of the app keeps using the
 * ordinary pg driver and the exact same SQL. Data lives on the local disk, which
 * on a free host is ephemeral: set DATABASE_URL (Neon, Render, RDS) for anything
 * that has to survive a restart.
 */
export async function startEmbeddedPostgres(): Promise<string> {
  const { PGlite } = await import('@electric-sql/pglite');
  const { PGLiteSocketServer } = await import('@electric-sql/pglite-socket');

  const port = 57000 + Math.floor(Math.random() * 1000);
  const dataDir = process.env.PGLITE_DIR ?? '/tmp/collab-editor-pg';
  const db = await PGlite.create(dataDir);
  const server = new PGLiteSocketServer({ db, port, host: '127.0.0.1' });
  await server.start();

  const url = `postgres://postgres:postgres@127.0.0.1:${port}/postgres`;
  process.env.DATABASE_URL = url;
  // One connection only: PGlite serialises queries.
  process.env.PG_POOL_MAX = process.env.PG_POOL_MAX ?? '1';
  console.log(`[db] embedded Postgres on ${url} (data in ${dataDir})`);
  return url;
}
