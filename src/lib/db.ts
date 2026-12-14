import mariadb, { type Pool, type PoolConfig } from "mariadb";

// How many candidates one vector-index search looks at (MariaDB default 20). With M=16, 80
// found 100% of the exact top 10 on the starter repo's test questions in ~5 ms.
const EF_SEARCH = 80;

declare global {
  // Reuse one pool across hot reloads in dev and across invocations of a warm serverless function.
  var __wikiPool: Pool | undefined;
}

function createPool(): Pool {
  const url = process.env.DATABASE_URL;
  const base: PoolConfig = url
    ? fromUrl(url)
    : {
        host: process.env.DB_HOST ?? "127.0.0.1",
        port: Number(process.env.DB_PORT ?? 3307),
        user: process.env.DB_USER ?? "wikirag",
        password: process.env.DB_PASSWORD ?? "wikirag",
        database: process.env.DB_NAME ?? "wikirag",
      };
  return mariadb.createPool({
    ...base,
    ssl: process.env.DB_SSL === "true" ? { rejectUnauthorized: process.env.DB_SSL_INSECURE !== "true" } : undefined,
    connectionLimit: Number(process.env.DB_POOL_SIZE ?? 5),
    connectTimeout: 10_000,
    // Rows come back as plain objects; BIGINT/DECIMAL as numbers.
    bigIntAsNumber: true,
    decimalAsNumber: true,
    initSql: [`SET mhnsw_ef_search = ${EF_SEARCH}`, "SET NAMES utf8mb4"],
  });
}

function fromUrl(url: string): PoolConfig {
  const u = new URL(url);
  return {
    host: u.hostname,
    port: Number(u.port || 3306),
    user: decodeURIComponent(u.username),
    password: decodeURIComponent(u.password),
    database: u.pathname.replace(/^\//, ""),
  };
}

export const PREVIEW_MESSAGE =
  "This deployment is a UI preview: no MariaDB or embedding backend is connected. " +
  "Run it locally with Docker to search the 29,460 articles (see the README).";

/** On Vercel with no database configured, fail fast with an explanation instead of a timeout. */
export function assertBackend(): void {
  if (process.env.VERCEL && !process.env.DATABASE_URL && !process.env.DB_HOST) {
    throw new Error(PREVIEW_MESSAGE);
  }
}

export function pool(): Pool {
  assertBackend();
  globalThis.__wikiPool ??= createPool();
  return globalThis.__wikiPool;
}

export interface Timed<T> {
  rows: T[];
  ms: number;
}

export async function query<T>(sql: string, params: unknown[] = []): Promise<Timed<T>> {
  const t = performance.now();
  const rows = (await pool().query({ sql, namedPlaceholders: false }, params)) as T[];
  return { rows: Array.from(rows), ms: Math.round((performance.now() - t) * 10) / 10 };
}

/** MariaDB reads a vector from text like '[0.1,0.2,...]' with VEC_FromText(). */
export function vectorText(v: number[]): string {
  return JSON.stringify(v);
}
