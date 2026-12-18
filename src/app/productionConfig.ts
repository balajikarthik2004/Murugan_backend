/**
 * Settings a production deployment must make explicitly, because the engine's
 * default for each of them is the insecure one. The service refuses to start
 * while any of these is wrong: a deployment that fails loudly on its first boot
 * is better than one that runs quietly open.
 *
 * Returns the problems found; an empty list means the configuration is safe to
 * serve. Outside production nothing is checked, so local development and the
 * test suite are unaffected.
 */

import { isRemoteDatabaseHost } from 'db/databaseTls';

/** The address the service template shipped with. Anyone can guess it. */
const TEMPLATE_ADMIN_EMAIL = 'admin@gmail.com';

export function productionConfigProblems(
  env: NodeJS.ProcessEnv = process.env
): string[] {
  if (env.NODE_ENV !== 'production') return [];
  const problems: string[] = [];

  // The engine answers `Access-Control-Allow-Origin: *` when CORS_ORIGIN is
  // unset or empty. Both frontends reach this service through a same-origin
  // proxy, so production only ever needs the dashboard's own origin here.
  const origins = (env.CORS_ORIGIN ?? '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
  if (origins.length === 0) {
    problems.push(
      'CORS_ORIGIN is not set, so every website would be allowed to call this service. Set it to the dashboard origin, e.g. https://admin.example.org.'
    );
  } else if (origins.includes('*')) {
    problems.push(
      'CORS_ORIGIN contains "*", which allows every website to call this service. List the real origins instead.'
    );
  }

  // On a fresh database the seed migration creates this account. A template
  // address plus the 6-character minimum would make it the easiest way in.
  if (env.ADMIN_EMAIL?.trim().toLowerCase() === TEMPLATE_ADMIN_EMAIL) {
    problems.push(
      `ADMIN_EMAIL is still the template default (${TEMPLATE_ADMIN_EMAIL}). Use a real address that only the temple controls.`
    );
  }

  // A database on another machine (Neon, any managed Postgres) carries every
  // booking and password hash over the internet: it must be encrypted, and the
  // server's certificate must be checked, or anything in between can pose as it.
  const dialect = (env.SQL_TYPE ?? 'postgres').toLowerCase();
  if (dialect === 'postgres' && isRemoteDatabaseHost(env.SQL_HOST)) {
    if (env.PG_SSL !== 'true') {
      problems.push(
        'SQL_HOST is a remote Postgres server but PG_SSL is not "true", so bookings and password hashes would cross the network unencrypted. Set PG_SSL=true.'
      );
    } else if (env.PG_SSL_REJECT_UNAUTHORIZED === 'false') {
      problems.push(
        'PG_SSL_REJECT_UNAUTHORIZED=false turns off the database certificate check, so anything in the network path could pose as the database. Remove it.'
      );
    }
  }

  return problems;
}
