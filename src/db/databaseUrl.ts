/**
 * Lets the service be configured with one connection string, the way Neon
 * (and most hosted Postgres) hands it out:
 *
 *   DATABASE_URL=postgresql://USER:PASSWORD@HOST[:PORT]/DB?sslmode=require
 *
 * The engine only reads SQL_TYPE / SQL_HOST / SQL_PORT / SQL_DB / SQL_USER /
 * SQL_PASSWORD, and reads them as soon as it is imported, so this writes them
 * from the URL before that happens (see `useDatabaseUrl.ts`). When DATABASE_URL
 * is set it wins over any SQL_* values left in the environment.
 *
 * Any sslmode other than `disable` turns on PG_SSL, which this service makes a
 * verified TLS connection (see `databaseTls.ts`).
 *
 * Errors never repeat the URL: it carries the database password.
 */
export function expandDatabaseUrl(
  env: NodeJS.ProcessEnv = process.env
): boolean {
  const raw = env.DATABASE_URL?.trim().replace(/^(['"])(.*)\1$/, '$2');
  if (!raw) return false;

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('DATABASE_URL is not a valid URL');
  }
  if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') {
    throw new Error(
      'DATABASE_URL must start with postgresql:// or postgres://'
    );
  }

  const host = url.hostname.replace(/^\[(.*)\]$/, '$1');
  const database = decodeURIComponent(url.pathname.replace(/^\//, ''));
  const user = decodeURIComponent(url.username);
  if (!host || !database || !user) {
    throw new Error('DATABASE_URL must name a host, a database and a user');
  }

  env.SQL_TYPE = 'postgres';
  env.SQL_HOST = host;
  env.SQL_PORT = url.port || '5432';
  env.SQL_DB = database;
  env.SQL_USER = user;
  env.SQL_PASSWORD = decodeURIComponent(url.password);

  const sslmode = url.searchParams.get('sslmode');
  if (sslmode && sslmode !== 'disable') env.PG_SSL = 'true';
  return true;
}
