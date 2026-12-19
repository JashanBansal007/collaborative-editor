import type { WebSocket } from 'ws';
import { config } from '../config.js';
import { documents, type DocumentRepository, type DocumentRow } from '../repository.js';
import { Room } from './room.js';

/**
 * Keeps one Room per slug and evicts it a little after the last client leaves,
 * flushing to Postgres on the way out. Eviction keeps memory bounded on a small
 * host; the database is the source of truth, so an evicted room simply reloads.
 */
export class RoomManager {
  private readonly rooms = new Map<string, Room>();
  private readonly loading = new Map<string, Promise<Room>>();
  private readonly evictionTimers = new Map<string, NodeJS.Timeout>();

  constructor(private readonly repo: DocumentRepository = documents) {}

  async get(slug: string): Promise<Room> {
    const existing = this.rooms.get(slug);
    if (existing) {
      this.cancelEviction(slug);
      return existing;
    }
    const inFlight = this.loading.get(slug);
    if (inFlight) return inFlight;

    const promise = (async () => {
      const meta: DocumentRow | null = await this.repo.getBySlug(slug);
      if (!meta) throw new Error(`no document with slug ${slug}`);
      const room = await Room.open(this.repo, meta);
      this.rooms.set(slug, room);
      return room;
    })().finally(() => {
      this.loading.delete(slug);
    });

    this.loading.set(slug, promise);
    return promise;
  }

  /** Called after a socket closes so idle rooms do not stay in memory forever. */
  scheduleEviction(slug: string): void {
    const room = this.rooms.get(slug);
    if (!room) return;
    this.cancelEviction(slug);
    const timer = setTimeout(() => {
      const current = this.rooms.get(slug);
      if (!current || current.connectionCount > 0) return;
      this.rooms.delete(slug);
      this.evictionTimers.delete(slug);
      void current.close();
    }, config.roomIdleEvictMs);
    timer.unref?.();
    this.evictionTimers.set(slug, timer);
  }

  private cancelEviction(slug: string): void {
    const timer = this.evictionTimers.get(slug);
    if (timer) {
      clearTimeout(timer);
      this.evictionTimers.delete(slug);
    }
  }

  async closeAll(): Promise<void> {
    const rooms = [...this.rooms.values()];
    this.rooms.clear();
    for (const timer of this.evictionTimers.values()) clearTimeout(timer);
    this.evictionTimers.clear();
    await Promise.all(rooms.map((room) => room.close()));
  }

  get size(): number {
    return this.rooms.size;
  }
}

export const rooms = new RoomManager();
