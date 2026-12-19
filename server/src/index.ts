import http from 'node:http';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import express from 'express';
import { WebSocketServer } from 'ws';
import { config } from './config.js';
import { closePool } from './db.js';
import { apiRouter } from './http/api.js';
import { migrate } from './migrate.js';
import { isValidSlug } from './repository.js';
import { rooms } from './ws/manager.js';
import { startEmbeddedPostgres } from './embedded-db.js';
import { CLOSE_DOCUMENT_RESET } from './ws/protocol.js';

const WS_PATH = /^\/ws\/([a-z0-9][a-z0-9-]{0,63})$/;

export function createApp(): express.Express {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));
  app.use('/api', apiRouter(rooms));

  if (config.staticDir && existsSync(config.staticDir)) {
    app.use(express.static(config.staticDir, { index: 'index.html', extensions: ['html'] }));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api') || req.path.startsWith('/ws')) return next();
      res.sendFile(join(config.staticDir, 'index.html'));
    });
  }
  return app;
}

export function createServer() {
  const app = createApp();
  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true, maxPayload: config.maxMessageBytes });

  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const match = WS_PATH.exec(url.pathname);
    if (!match) {
      socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
      socket.destroy();
      return;
    }
    const slug = match[1];
    const requestedGeneration = Number.parseInt(url.searchParams.get('gen') ?? '0', 10);
    if (!isValidSlug(slug)) {
      socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
      socket.destroy();
      return;
    }
    rooms
      .get(slug)
      .then((room) => {
        wss.handleUpgrade(req, socket, head, (ws) => {
          // A client from before a restore would push its stale copy back in, so
          // it is closed with the reset code and rebuilds from scratch instead.
          if (requestedGeneration !== room.generation) {
            ws.close(CLOSE_DOCUMENT_RESET, 'stale generation');
            return;
          }
          room.connect(ws);
          ws.on('close', () => rooms.scheduleEviction(slug));
        });
      })
      .catch(() => {
        socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
        socket.destroy();
      });
  });

  return { server, wss };
}

async function main(): Promise<void> {
  if (!process.env.DATABASE_URL) {
    await startEmbeddedPostgres();
  }
  const applied = await migrate();
  if (applied.length > 0) console.log(`[db] applied migrations: ${applied.join(', ')}`);

  const { server } = createServer();
  server.listen(config.port, () => {
    console.log(`[server] listening on :${config.port}`);
  });

  const shutdown = async (signal: string) => {
    console.log(`[server] ${signal} received, shutting down`);
    server.close();
    await rooms.closeAll();
    await closePool();
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

if (process.argv[1]?.endsWith('index.js') || process.argv[1]?.endsWith('index.ts')) {
  main().catch((err) => {
    console.error('[server] failed to start', err);
    process.exit(1);
  });
}
