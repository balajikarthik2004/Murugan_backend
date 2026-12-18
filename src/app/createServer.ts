import {
  Server,
  reportDebug,
  middleware,
  SecretManagerOptions
} from 'node-server-engine';
import * as endpoints from 'endpoints';
import { securityMiddleware } from './security';

reportDebug.setNameSpace('azhagar-murugan:admin');

/**
 * Whether to serve the Swagger UI at /docs.
 *
 * Off in production: it publishes the shape of every admin route, which a
 * caller has no business seeing, and the engine fills `##NAME##` placeholders
 * in the docs from raw environment variables, so one careless placeholder
 * would publish a secret. API_DOCS_ENABLED=true/false overrides the default,
 * the same way SECRET_MANAGER_ENABLED does below.
 */
export function apiDocsEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.API_DOCS_ENABLED
    ? env.API_DOCS_ENABLED === 'true'
    : env.NODE_ENV !== 'production';
}

/** Initialize the server */
export function createServer(): Server {
  /**
   * In production the credentials come from Google Secret Manager; locally they
   * come from `.env`. `fallbackToEnv` keeps a single code path for both, and
   * every name below is optional at the Secret Manager end — a deployment that
   * sets them as plain environment variables still starts.
   */
  const secretManagerConfig: SecretManagerOptions = {
    // Enabled in production by default; SECRET_MANAGER_ENABLED=true/false overrides it
    enabled: process.env.SECRET_MANAGER_ENABLED
      ? process.env.SECRET_MANAGER_ENABLED === 'true'
      : process.env.NODE_ENV === 'production',
    projectId: process.env.GCP_PROJECT_ID,
    cache: true,
    fallbackToEnv: true,
    secrets: [
      'SQL_PASSWORD',
      'RAZORPAY_KEY_ID',
      'RAZORPAY_KEY_SECRET',
      'RAZORPAY_WEBHOOK_SECRET',
      {
        name: 'PRIVATE_KEY',
        type: 'file',
        targetEnvVar: 'PRIVATE_KEY_PATH',
        filename: 'private-key.pem'
      },
      {
        name: 'JWKS',
        type: 'file',
        targetEnvVar: 'JWKS_PATH',
        filename: 'jwks.json'
      }
    ]
  };

  return new Server({
    // Security headers and rate limits run before anything else reaches a route.
    globalMiddleware: [
      ...securityMiddleware(),
      ...(apiDocsEnabled() ? [middleware.swaggerDocs()] : [])
    ],
    endpoints: Object.values(endpoints),
    secretManager: secretManagerConfig
  });
}
