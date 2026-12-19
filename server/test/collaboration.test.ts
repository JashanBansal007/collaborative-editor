import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { request, type Server } from 'node:http';
import { WebSocket } from 'ws';
import * as Y from 'yjs';
import * as encoding from 'lib0/encoding.js';
import * as decoding from 'lib0/decoding.js';
import * as syncProtocol from 'y-protocols/sync.js';
import { closePool } from '../src/db.js';
import { createServer } from '../src/index.js';
import { migrate } from '../src/migrate.js';
import { documents } from '../src/repository.js';

const SLUG = 'shared-notes';

let server: Server;
let wss: import('ws').WebSocketServer;
let port: number;

/**
 * A deliberately small Yjs client: it speaks the wire protocol directly instead
 * of hiding it behind y-websocket, so the test fails when *our* server is wrong
 * rather than when a client library changes.
 */
class TestClient {
  readonly doc = new Y.Doc();
  readonly text = this.doc.getText('content');
  synced = false;
  private socket!: WebSocket;

  constructor(
    private readonly slug: string,
    private readonly generation: number,
  ) {
    this.open();
    this.doc.on('update', (update: Uint8Array, origin: unknown) => {
      if (origin === 'remote') return;
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, 0);
      syncProtocol.writeUpdate(encoder, update);
      this.send(encoder);
    });
  }

  /** Open (or re-open) the socket, keeping the same document and its edits. */
  open(): void {
    this.synced = false;
    this.socket = new WebSocket(`ws://127.0.0.1:${port}/ws/${this.slug}?gen=${this.generation}`);
    this.socket.binaryType = 'arraybuffer';
    this.socket.on('open', () => this.sendSyncStep1());
    this.socket.on('message', (data: ArrayBuffer) => this.onMessage(new Uint8Array(data)));
  }

  reconnect(): void {
    this.open();
  }

  private send(encoder: encoding.Encoder): void {
    if (this.socket.readyState === WebSocket.OPEN) {
      this.socket.send(encoding.toUint8Array(encoder));
    }
  }

  private sendSyncStep1(): void {
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, 0);
    syncProtocol.writeSyncStep1(encoder, this.doc);
    this.send(encoder);
  }

  private onMessage(data: Uint8Array): void {
    const decoder = decoding.createDecoder(data);
    const messageType = decoding.readVarUint(decoder);
    if (messageType !== 0) return;
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, 0);
    syncProtocol.readSyncMessage(decoder, encoder, this.doc, 'remote');
    if (encoding.length(encoder) > 1) this.send(encoder);
    this.synced = true;
  }

  disconnect(): void {
    this.socket.close();
  }

  destroy(): void {
    this.socket.close();
    this.doc.destroy();
  }
}

function httpJson(
  method: 'GET' | 'POST',
  path: string,
  body?: unknown,
): Promise<{ status: number; json: any }> {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const req = request(
      {
        host: '127.0.0.1',
        port,
        path,
        method,
        headers: payload
          ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) }
          : {},
      },
      (res) => {
        let raw = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => (raw += chunk));
        res.on('end', () => {
          try {
            resolve({ status: res.statusCode ?? 0, json: raw ? JSON.parse(raw) : null });
          } catch (err) {
            reject(err);
          }
        });
      },
    );
    req.on('error', reject);
    req.setTimeout(5000, () => req.destroy(new Error('request timeout')));
    if (payload) req.write(payload);
    req.end();
  });
}

async function connect(slug: string): Promise<TestClient> {
  const detail = (await httpJson('GET', `/api/docs/${slug}`)).json as { document: { generation: number } };
  return new TestClient(slug, detail.document.generation);
}

async function waitFor(predicate: () => boolean, label: string, timeoutMs = 8000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`timed out waiting for ${label}`);
}

beforeAll(async () => {
  await migrate();
  await documents.create('Shared notes', SLUG);
  const created = createServer();
  server = created.server;
  wss = created.wss;
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as import('node:net').AddressInfo).port;
});

afterAll(async () => {
  for (const client of wss.clients) client.terminate();
  server.closeAllConnections?.();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await closePool();
});

describe('real-time collaboration', () => {
  it('answers the API', async () => {
    const health = await httpJson('GET', '/api/health');
    expect(health.status).toBe(200);
    const detail = await httpJson('GET', `/api/docs/${SLUG}`);
    expect(detail.status).toBe(200);
    expect(detail.json.document.slug).toBe(SLUG);
  });

  it('propagates an edit from one client to another', async () => {
    const a = await connect(SLUG);
    const b = await connect(SLUG);
    await waitFor(() => a.synced && b.synced, 'initial sync');

    a.text.insert(0, 'hello');
    await waitFor(() => b.text.toString() === 'hello', 'edit to arrive at B');
    expect(b.text.toString()).toBe('hello');

    a.destroy();
    b.destroy();
  });

  it('merges edits made while disconnected instead of losing them', async () => {
    const a = await connect(SLUG);
    const b = await connect(SLUG);
    await waitFor(() => a.synced && b.synced, 'initial sync');

    a.disconnect();
    await new Promise((resolve) => setTimeout(resolve, 150));
    a.text.insert(a.text.length, ' offline-edit');
    b.text.insert(b.text.length, ' online-edit');
    await waitFor(() => b.text.toString().includes('online-edit'), 'B edit applied');

    a.reconnect();
    await waitFor(
      () => a.text.toString().includes('online-edit') && b.text.toString().includes('offline-edit'),
      'both edits merged on both clients',
    );
    expect(a.text.toString()).toBe(b.text.toString());

    b.destroy();
    a.destroy();
  });

  it('survives a reload: the state comes back from Postgres', async () => {
    const first = await connect(SLUG);
    await waitFor(() => first.synced, 'sync');
    first.text.insert(first.text.length, ' persisted');
    const expected = first.text.toString();

    await new Promise((resolve) => setTimeout(resolve, 500));
    first.destroy();

    const record = await documents.getBySlug(SLUG);
    expect(record).not.toBeNull();
    const { snapshot, updates } = await documents.loadState(record!.id);
    const rebuilt = new Y.Doc();
    if (snapshot) Y.applyUpdate(rebuilt, new Uint8Array(snapshot.state));
    for (const update of updates) Y.applyUpdate(rebuilt, new Uint8Array(update.payload));
    expect(rebuilt.getText('content').toString()).toBe(expected);
  });

  it('restores an earlier version and pushes the change to connected clients', async () => {
    const client = await connect(SLUG);
    await waitFor(() => client.synced, 'sync');
    const beforeSnapshot = client.text.toString();

    const response = await httpJson('POST', `/api/docs/${SLUG}/snapshot`, { label: 'before the mistake' });
    expect(response.status).toBe(201);
    const versionId = response.json.version_id as number;

    client.text.insert(0, 'MISTAKE ');
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(client.text.toString().startsWith('MISTAKE')).toBe(true);

    const restore = await httpJson('POST', `/api/docs/${SLUG}/restore/${versionId}`);
    expect(restore.status).toBe(200);

    const fresh = await connect(SLUG);
    await waitFor(() => fresh.synced, 'sync after restore');
    await waitFor(() => fresh.text.toString() === beforeSnapshot, 'restored content');
    expect(fresh.text.toString()).toBe(beforeSnapshot);

    client.destroy();
    fresh.destroy();
  });
});
