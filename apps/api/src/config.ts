export interface DbConfig {
  connectionString?: string;
  host?: string;
  port?: number;
  database?: string;
  user?: string;
  password?: string;
}

export interface AppConfig {
  port: number;
  corsOrigins: string[];
  defaultChildSlug: string;
  readCacheTtlMs: number;
  db: DbConfig;
}

const DEFAULT_CORS_ORIGINS = [
  'https://djdapz.github.io',
  'http://localhost:8080',
  'http://localhost:5173',
  'http://127.0.0.1:8080',
];

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const portRaw = Number(env.PORT ?? '8080');
  const port = Number.isFinite(portRaw) && portRaw > 0 ? portRaw : 8080;

  const corsOrigins = env.CORS_ORIGINS
    ? env.CORS_ORIGINS.split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    : DEFAULT_CORS_ORIGINS;

  const defaultChildSlug = (env.DEFAULT_CHILD_SLUG ?? 'siena').trim() || 'siena';

  const readCacheTtlRaw = env.READ_CACHE_TTL_MS !== undefined ? Number(env.READ_CACHE_TTL_MS) : 30_000;
  const readCacheTtlMs =
    Number.isFinite(readCacheTtlRaw) && readCacheTtlRaw >= 0 ? readCacheTtlRaw : 30_000;

  let db: DbConfig;
  if (env.DATABASE_URL) {
    db = { connectionString: env.DATABASE_URL };
  } else if (env.CLOUD_SQL_INSTANCE) {
    db = {
      host: `/cloudsql/${env.CLOUD_SQL_INSTANCE}`,
      database: env.DB_NAME ?? 'siena_po',
      user: env.DB_USER ?? 'siena_po_app',
      password: env.DB_PASSWORD ?? '',
    };
  } else {
    db = {
      host: env.DB_HOST ?? '127.0.0.1',
      port: Number(env.DB_PORT ?? '5432'),
      database: env.DB_NAME ?? 'siena_po',
      user: env.DB_USER ?? 'siena_po_app',
      password: env.DB_PASSWORD ?? 'localdev',
    };
  }

  return {
    port,
    corsOrigins,
    defaultChildSlug,
    readCacheTtlMs,
    db,
  };
}
