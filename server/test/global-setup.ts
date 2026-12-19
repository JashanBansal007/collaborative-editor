import { spawn, type ChildProcess } from 'node:child_process';
import { rm } from 'node:fs/promises';
import { createConnection } from 'node:net';

const PORT = 55432;
const DATA_DIR = `/tmp/pglite-test-${process.pid}`;

async function waitForPort(port: number, timeoutMs = 30_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const ok = await new Promise<boolean>((resolve) => {
      const socket = createConnection({ port, host: '127.0.0.1' });
      socket.once('connect', () => {
        socket.destroy();
        resolve(true);
      });
      socket.once('error', () => resolve(false));
    });
    if (ok) return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`nothing listening on ${port}`);
}

/**
 * The tests run against real Postgres semantics, not a mock: PGlite is Postgres
 * compiled to WebAssembly, exposed over the Postgres wire protocol, so the app
 * connects to it with the ordinary pg driver and the same SQL runs in CI.
 */
export async function setup(): Promise<void> {
  await rm(DATA_DIR, { recursive: true, force: true });
  const child: ChildProcess = spawn(
    'node',
    ['node_modules/@electric-sql/pglite-socket/dist/scripts/server.js', `--db=${DATA_DIR}`, `--port=${PORT}`],
    { stdio: 'ignore', detached: false },
  );
  (globalThis as { __pglite?: ChildProcess }).__pglite = child;
  await waitForPort(PORT);
}

export async function teardown(): Promise<void> {
  const child = (globalThis as { __pglite?: ChildProcess }).__pglite;
  child?.kill('SIGKILL');
}
