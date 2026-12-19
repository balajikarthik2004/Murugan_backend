import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import { createHash, createPrivateKey, createPublicKey } from 'crypto';
import { tmpdir } from 'os';
import { join } from 'path';

/**
 * Lets the token-signing keys come from environment variables, for hosts such
 * as Render where mounted secret files are owned by root and this service runs
 * as the unprivileged `node` user.
 *
 * The engine already reads the private key from PRIVATE_KEY (the PEM text),
 * but reads the public key set only from a file, JWKS_PATH. When JWKS holds
 * the key set's JSON, this writes it to a private temp file and points
 * JWKS_PATH there.
 *
 * Only public members are written. A JWK that still carries its private part
 * (`d`, as the local keys/jwks.json does) is a second copy of the signing key,
 * and nothing that verifies a token needs it.
 *
 * Errors never repeat the value.
 */
const PRIVATE_MEMBERS = ['d', 'p', 'q', 'dp', 'dq', 'qi', 'oth', 'k'];

export function publicKeySet(json: string): { keys: Record<string, unknown>[] } {
  let set: unknown;
  try {
    set = JSON.parse(json);
  } catch {
    throw new Error('JWKS is not valid JSON');
  }
  const keys = (set as { keys?: unknown })?.keys;
  if (!Array.isArray(keys) || keys.length === 0) {
    throw new Error('JWKS must be a key set: {"keys":[...]}');
  }
  return {
    keys: keys.map((key, index) => {
      if (!key || typeof key !== 'object' || !(key as { kid?: unknown }).kid) {
        throw new Error(`JWKS key ${index} has no "kid"`);
      }
      const copy = { ...(key as Record<string, unknown>) };
      for (const member of PRIVATE_MEMBERS) delete copy[member];
      return copy;
    })
  };
}

/**
 * Repairs the usual ways a PEM gets mangled when pasted into a hosting
 * dashboard: surrounding quotes, and line breaks typed as a literal `\n`.
 */
export function normalizePem(value: string | undefined): string | undefined {
  let pem = value?.trim();
  if (!pem) return undefined;
  if (/^(["']).*\1$/s.test(pem)) pem = pem.slice(1, -1).trim();
  if (!pem.includes('\n') && pem.includes('\\n')) pem = pem.replace(/(?:\\r)?\\n/g, '\n');
  return pem;
}

/** Same default as createServer: Secret Manager is on in production unless overridden. */
function secretManagerEnabled(env: NodeJS.ProcessEnv): boolean {
  return env.SECRET_MANAGER_ENABLED
    ? env.SECRET_MANAGER_ENABLED === 'true'
    : env.NODE_ENV === 'production';
}

/** Use explicit JWKS first, or derive the missing public set from the signing key. */
export function useJwksFromEnv(
  env: NodeJS.ProcessEnv = process.env,
  directory: string = join(tmpdir(), 'azhagar-murugan-keys')
): string | undefined {
  // The engine signs tokens with PRIVATE_KEY as-is, so store the repaired PEM back.
  const fromEnv = normalizePem(env.PRIVATE_KEY);
  if (fromEnv) env.PRIVATE_KEY = fromEnv;
  const raw = env.JWKS?.trim();
  let set;
  if (raw) {
    set = publicKeySet(raw);
  } else {
    // Preserve existing file-based keys and externally managed authentication.
    if (env.AUTH_SERVICE_URL || existsSync(env.JWKS_PATH || 'keys/jwks.json')) return undefined;
    let pem = fromEnv;
    if (!pem && env.PRIVATE_KEY_PATH && existsSync(env.PRIVATE_KEY_PATH)) {
      pem = readFileSync(env.PRIVATE_KEY_PATH, 'utf8');
    }
    if (!pem) {
      // Secret Manager may still supply the keys during Server.init().
      if (secretManagerEnabled(env) || env.NODE_ENV !== 'production') return undefined;
      throw new Error(
        'No token-signing key: set the PRIVATE_KEY environment variable to the full EC P-256 private PEM ' +
          '(the contents of keys/private-key.pem, BEGIN and END lines included). ' +
          'Check the variable name has no typo or trailing space.'
      );
    }
    try {
      const privateKey = createPrivateKey(pem);
      const key = createPublicKey(privateKey).export({ format: 'jwk' });
      if (key.kty !== 'EC' || key.crv !== 'P-256') throw new Error();
      // Stable RFC 7638 thumbprint: restarts keep the same key ID.
      const kid = createHash('sha256')
        .update(JSON.stringify({ crv: key.crv, kty: key.kty, x: key.x, y: key.y }))
        .digest('base64url');
      set = { keys: [{ ...key, kid, alg: 'ES256', use: 'sig' }] };
    } catch {
      throw new Error('The signing key must be a valid EC P-256 private PEM key for ES256 authentication');
    }
  }
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const file = join(directory, 'jwks.json');
  writeFileSync(file, JSON.stringify(set), { mode: 0o600 });
  env.JWKS_PATH = file;
  return file;
}
