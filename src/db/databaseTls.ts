import type { Options } from 'sequelize';
import dbConfig from 'node-server-engine/dist/entities/Sequelize/Sequelize.config';

/**
 * TLS for a Postgres server reached over the network (Neon, or any managed
 * Postgres).
 *
 * The engine's only switch is `PG_SSL=true`, and it turns that into
 * `{ rejectUnauthorized: false }`: the connection is encrypted, but the
 * server's certificate is never checked, so anything in the network path can
 * pose as the database and read every booking and password hash. Here
 * `PG_SSL=true` means a verified connection instead: Node checks the
 * certificate against its built-in CA list (Neon's is publicly signed) and
 * against SQL_HOST.
 *
 * `PG_SSL_REJECT_UNAUTHORIZED=false` keeps the engine's unverified behaviour
 * for a development server with a self-signed certificate. Production refuses
 * to start with it (see `productionConfigProblems`).
 */
export type PostgresSsl = false | { rejectUnauthorized: boolean };

export function postgresSsl(env: NodeJS.ProcessEnv = process.env): PostgresSsl {
  if (env.PG_SSL !== 'true') return false;
  return { rejectUnauthorized: env.PG_SSL_REJECT_UNAUTHORIZED !== 'false' };
}

/**
 * Applies `postgresSsl()` to the engine's connection settings. Call it before
 * `sequelize.init()`: the engine builds its client from this same object.
 */
export function applyDatabaseTls(
  config: Options = dbConfig,
  env: NodeJS.ProcessEnv = process.env
): void {
  if ((env.SQL_TYPE ?? 'postgres').toLowerCase() !== 'postgres') return;
  config.dialectOptions = {
    ...(config.dialectOptions ?? {}),
    ssl: postgresSsl(env)
  };
}

/** True when SQL_HOST names a server on another machine. */
export function isRemoteDatabaseHost(host: string | undefined): boolean {
  const value = (host ?? '').trim().toLowerCase();
  if (!value || value.startsWith('/')) return false; // unset, or a Unix socket (Cloud SQL)
  return !['localhost', '127.0.0.1', '::1'].includes(value);
}
