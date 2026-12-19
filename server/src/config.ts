import 'dotenv/config';

function int(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export const config = {
  port: int('PORT', 8080),
  databaseUrl:
    process.env.DATABASE_URL ?? 'postgres://postgres:postgres@127.0.0.1:5433/postgres',
  staticDir: process.env.STATIC_DIR ?? '',
  compactionIntervalMs: int('COMPACTION_INTERVAL_MS', 60_000),
  compactionUpdateThreshold: int('COMPACTION_UPDATE_THRESHOLD', 200),
  flushIntervalMs: int('FLUSH_INTERVAL_MS', 150),
  roomIdleEvictMs: int('ROOM_IDLE_EVICT_MS', 30_000),
  maxMessageBytes: int('MAX_MESSAGE_BYTES', 4 * 1024 * 1024),
};
