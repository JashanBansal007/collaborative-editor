import type { WebSocket } from 'ws';
import * as Y from 'yjs';
import * as syncProtocol from 'y-protocols/sync.js';
import {
  Awareness,
  applyAwarenessUpdate,
  encodeAwarenessUpdate,
  removeAwarenessStates,
} from 'y-protocols/awareness.js';
import * as encoding from 'lib0/encoding.js';
import * as decoding from 'lib0/decoding.js';
import { config } from '../config.js';
import type { DocumentRepository, DocumentRow } from '../repository.js';
import { CLOSE_DOCUMENT_RESET, MSG_AWARENESS, MSG_SYNC } from './protocol.js';

const LOAD_ORIGIN = Symbol('load');

/**
 * One live document.
 *
 * State lives in a Y.Doc in memory; durability is an append-only update log in
 * Postgres that is periodically folded into a snapshot. Clients never see the
 * database: they speak the y-websocket protocol and the room is the only writer.
 */
export class Room {
  doc: Y.Doc;
  readonly awareness: Awareness;

  private readonly conns = new Map<WebSocket, Set<number>>();
  private seq: number;
  generation: number;
  private pending: Uint8Array[] = [];
  private writeChain: Promise<void> = Promise.resolve();
  private compactionTimer: NodeJS.Timeout;
  private flushTimer: NodeJS.Timeout | null = null;
  private dirty = false;
  private closed = false;

  constructor(
    private readonly repo: DocumentRepository,
    readonly meta: DocumentRow,
  ) {
    this.doc = new Y.Doc();
    this.awareness = new Awareness(this.doc);
    this.seq = Number(meta.last_seq);
    this.generation = meta.generation;
    this.wireDoc(this.doc);
    this.wireAwareness();
    this.compactionTimer = setInterval(() => {
      void this.compactIfNeeded();
    }, config.compactionIntervalMs);
    this.compactionTimer.unref?.();
  }

  static async open(repo: DocumentRepository, meta: DocumentRow): Promise<Room> {
    const room = new Room(repo, meta);
    const { snapshot, updates } = await repo.loadState(meta.id);
    if (snapshot) {
      Y.applyUpdate(room.doc, new Uint8Array(snapshot.state), LOAD_ORIGIN);
    }
    for (const update of updates) {
      Y.applyUpdate(room.doc, new Uint8Array(update.payload), LOAD_ORIGIN);
    }
    return room;
  }

  get connectionCount(): number {
    return this.conns.size;
  }

  // ---------------------------------------------------------------- connection

  connect(ws: WebSocket): void {
    this.conns.set(ws, new Set());

    // 1. Ask the client for its state vector so we can send it the difference.
    const step1 = encoding.createEncoder();
    encoding.writeVarUint(step1, MSG_SYNC);
    syncProtocol.writeSyncStep1(step1, this.doc);
    this.send(ws, encoding.toUint8Array(step1));

    // 2. Tell the new client who is already here.
    const states = this.awareness.getStates();
    if (states.size > 0) {
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, MSG_AWARENESS);
      encoding.writeVarUint8Array(encoder, encodeAwarenessUpdate(this.awareness, [...states.keys()]));
      this.send(ws, encoding.toUint8Array(encoder));
    }

    ws.on('message', (data: ArrayBuffer | Buffer) => {
      try {
        this.handleMessage(ws, new Uint8Array(data as ArrayBuffer));
      } catch (err) {
        console.error('[room] bad message', err);
        ws.close(1003, 'bad message');
      }
    });

    ws.on('close', () => this.disconnect(ws));
    ws.on('error', () => this.disconnect(ws));
  }

  private disconnect(ws: WebSocket): void {
    const controlled = this.conns.get(ws);
    this.conns.delete(ws);
    if (controlled && controlled.size > 0) {
      // Dropping the state is what removes a ghost cursor from everyone else.
      removeAwarenessStates(this.awareness, [...controlled], null);
    }
  }

  private handleMessage(ws: WebSocket, data: Uint8Array): void {
    if (data.byteLength > config.maxMessageBytes) {
      ws.close(1009, 'message too large');
      return;
    }
    const decoder = decoding.createDecoder(data);
    const messageType = decoding.readVarUint(decoder);

    if (messageType === MSG_SYNC) {
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, MSG_SYNC);
      // Applies the client's update to our doc (which broadcasts it) and writes
      // any reply the protocol calls for, e.g. our answer to their step 1.
      syncProtocol.readSyncMessage(decoder, encoder, this.doc, ws);
      if (encoding.length(encoder) > 1) this.send(ws, encoding.toUint8Array(encoder));
      return;
    }

    if (messageType === MSG_AWARENESS) {
      // The y-websocket client sends a bare awareness update; the ids inside it
      // are tracked by the awareness update handler below.
      const update = decoding.readVarUint8Array(decoder);
      applyAwarenessUpdate(this.awareness, update, ws);
      return;
    }
    // Unknown message types are ignored so a newer client cannot crash the room.
  }

  // ---------------------------------------------------------------- replication

  private wireDoc(doc: Y.Doc): void {
    doc.on('update', this.handleDocUpdate);
  }

  private handleDocUpdate = (update: Uint8Array, origin: unknown): void => {
    if (origin === LOAD_ORIGIN || this.closed) return;
    this.dirty = true;
    this.pending.push(update);

    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, MSG_SYNC);
    syncProtocol.writeUpdate(encoder, update);
    this.broadcast(encoding.toUint8Array(encoder));

    // Durability first: flush quickly and quietly, compact on a slower cadence.
    if (this.flushTimer === null) {
      this.flushTimer = setTimeout(() => {
        this.flushTimer = null;
        void this.flush();
      }, config.flushIntervalMs);
      this.flushTimer.unref?.();
    }
    if (this.pending.length >= config.compactionUpdateThreshold) void this.compactIfNeeded();
  };

  private wireAwareness(): void {
    this.awareness.on(
      'update',
      ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => {
        const changed = [...added, ...updated, ...removed];
        if (changed.length === 0) return;
        if (origin instanceof Object && this.conns.has(origin as WebSocket)) {
          const controlled = this.conns.get(origin as WebSocket);
          if (controlled) for (const id of [...added, ...updated]) controlled.add(id);
        }
        const encoder = encoding.createEncoder();
        encoding.writeVarUint(encoder, MSG_AWARENESS);
        encoding.writeVarUint8Array(encoder, encodeAwarenessUpdate(this.awareness, changed));
        this.broadcast(encoding.toUint8Array(encoder), origin as WebSocket | null);
      },
    );
  }

  private send(ws: WebSocket, payload: Uint8Array): void {
    if (ws.readyState !== ws.OPEN) return;
    // 8 MB of backpressure is plenty for a text document; beyond that the client
    // is not reading and we drop it rather than buffering without bound.
    if (ws.bufferedAmount > 8 * 1024 * 1024) {
      ws.close(1013, 'client too slow');
      return;
    }
    ws.send(payload, { binary: true });
  }

  private broadcast(payload: Uint8Array, except?: WebSocket | null): void {
    for (const ws of this.conns.keys()) {
      if (ws === except) continue;
      this.send(ws, payload);
    }
  }

  // ---------------------------------------------------------------- persistence

  private flush(): Promise<void> {
    const run = this.writeChain.catch(() => undefined).then(async () => {
      if (this.pending.length === 0) return;
      const batch = this.pending;
      this.pending = [];
      try {
        const next = await this.repo.appendUpdates(this.meta.id, batch, this.seq);
        this.seq = next;
      } catch (err) {
        // Put the batch back so the next flush retries instead of losing edits.
        this.pending = batch.concat(this.pending);
        console.error('[room] failed to persist updates', err);
        throw err;
      }
    });
    this.writeChain = run;
    return run.catch(() => undefined);
  }

  private async compactIfNeeded(): Promise<void> {
    if (this.closed) return;
    if (!this.dirty && this.pending.length === 0) return;
    await this.flush();
    const seqAtSnapshot = this.seq;
    const state = Y.encodeStateAsUpdate(this.doc);
    try {
      await this.repo.writeSnapshot(this.meta.id, state, seqAtSnapshot, null);
      await this.repo.deleteUpdatesUpTo(this.meta.id, seqAtSnapshot);
      if (this.seq === seqAtSnapshot) this.dirty = false;
    } catch (err) {
      console.error('[room] compaction failed', err);
    }
  }

  async createSnapshotNow(label: string | null): Promise<number> {
    await this.flush();
    const seqAtSnapshot = this.seq;
    const state = Y.encodeStateAsUpdate(this.doc);
    const snapshot = await this.repo.writeSnapshot(this.meta.id, state, seqAtSnapshot, label);
    await this.repo.deleteUpdatesUpTo(this.meta.id, seqAtSnapshot);
    if (this.seq === seqAtSnapshot) this.dirty = false;
    return Number(snapshot.id);
  }

  /**
   * Replace the live document with a stored version.
   *
   * Yjs cannot express "delete everything that arrived after version N" as an
   * update, so the honest implementation is to swap the document and make every
   * connected client rebuild from the server. Clients are closed with a
   * dedicated code and reconnect with a fresh doc.
   */
  async restore(snapshotId: number): Promise<{ ok: boolean; label?: string }> {
    await this.flush();
    const snapshot = await this.repo.getSnapshot(this.meta.id, snapshotId);
    if (!snapshot) return { ok: false };

    const restored = new Y.Doc();
    Y.applyUpdate(restored, new Uint8Array(snapshot.state), LOAD_ORIGIN);

    this.doc.off('update', this.handleDocUpdate);
    this.doc.destroy();
    this.doc = restored;
    this.wireDoc(restored);

    await this.repo.writeSnapshot(
      this.meta.id,
      Y.encodeStateAsUpdate(restored),
      this.seq,
      `restored from version ${snapshotId}`,
    );
    await this.repo.deleteUpdatesUpTo(this.meta.id, this.seq);
    this.generation = await this.repo.bumpGeneration(this.meta.id);

    const presence = [...this.awareness.getStates().keys()];
    if (presence.length > 0) removeAwarenessStates(this.awareness, presence, null);
    for (const ws of this.conns.keys()) {
      ws.close(CLOSE_DOCUMENT_RESET, 'document replaced');
    }
    this.conns.clear();
    return { ok: true, label: snapshot.label ?? undefined };
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this.compactionTimer);
    if (this.flushTimer) clearTimeout(this.flushTimer);
    await this.flush();
    for (const ws of this.conns.keys()) ws.close(1001, 'server shutting down');
    this.conns.clear();
    this.awareness.destroy();
    this.doc.destroy();
  }
}
