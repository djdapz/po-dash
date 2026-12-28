import { serve } from '@hono/node-server';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { createPool } from './db.js';
import { createPgRepository } from './repositories/poRepository.js';

const config = loadConfig();
const pool = createPool(config.db);
const repo = createPgRepository(pool);
const app = createApp({
  repo,
  corsOrigins: config.corsOrigins,
  defaultChildSlug: config.defaultChildSlug,
  readCacheTtlMs: config.readCacheTtlMs,
});

const server = serve(
  {
    fetch: app.fetch,
    hostname: '0.0.0.0',
    port: config.port,
  },
  (info) => {
    console.log(`[api] Listening on http://0.0.0.0:${info.port}`);
  }
);

async function shutdown(signal: string): Promise<void> {
  console.log(`[api] Received ${signal}, shutting down gracefully...`);
  server.close(async () => {
    await pool.end();
    process.exit(0);
  });
}

process.on('SIGTERM', () => {
  void shutdown('SIGTERM');
});
process.on('SIGINT', () => {
  void shutdown('SIGINT');
});
