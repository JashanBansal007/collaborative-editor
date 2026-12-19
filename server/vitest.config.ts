import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globalSetup: ['./test/global-setup.ts'],
    env: {
      DATABASE_URL: 'postgres://postgres:postgres@127.0.0.1:55432/postgres',
      COMPACTION_INTERVAL_MS: '60000',
      ROOM_IDLE_EVICT_MS: '200',
      PG_POOL_MAX: '1',
    },
    testTimeout: 30_000,
    hookTimeout: 60_000,
    fileParallelism: false,
  },
});
