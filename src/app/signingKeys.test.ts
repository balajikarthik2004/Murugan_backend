import { expect } from 'chai';
import { mkdtempSync, readFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { generateKeyPairSync, createPublicKey, sign, verify } from 'crypto';
import { publicKeySet, useJwksFromEnv } from './signingKeys';

const KEY = { kty: 'EC', crv: 'P-256', kid: 'k1', x: 'xx', y: 'yy', d: 'PRIVATE' };

describe('Signing keys from the environment', () => {
  let directory: string;
  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'jwks-test-'));
  });
  afterEach(() => rmSync(directory, { recursive: true, force: true }));

  it('does nothing when JWKS is unset', () => {
    const env: NodeJS.ProcessEnv = { JWKS_PATH: 'keys/jwks.json' };
    expect(useJwksFromEnv(env, directory)).to.equal(undefined);
    expect(env.JWKS_PATH).to.equal('keys/jwks.json');
  });

  it('writes the key set to a file and points JWKS_PATH at it', () => {
    const env: NodeJS.ProcessEnv = { JWKS: JSON.stringify({ keys: [KEY] }) };
    const file = useJwksFromEnv(env, directory);
    expect(env.JWKS_PATH).to.equal(file);
    const written = JSON.parse(readFileSync(file as string, 'utf8'));
    expect(written.keys[0]).to.include({ kid: 'k1', x: 'xx', y: 'yy' });
  });

  it('derives a stable public key that verifies signatures when the JWKS file is missing', () => {
    const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const env = {
      PRIVATE_KEY: privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(),
      JWKS_PATH: join(directory, 'missing.json')
    };
    const file = useJwksFromEnv(env, directory)!;
    const first = readFileSync(file, 'utf8');
    const key = JSON.parse(first).keys[0];
    expect(key).not.to.have.property('d');
    const payload = Buffer.from('deployment authentication');
    expect(verify('sha256', payload, createPublicKey({ key, format: 'jwk' }), sign('sha256', payload, privateKey))).to.equal(true);
    env.JWKS_PATH = join(directory, 'missing-again.json');
    useJwksFromEnv(env, directory);
    expect(readFileSync(file, 'utf8')).to.equal(first);
  });

  it('rejects an invalid private key without exposing its contents', () => {
    expect(() => useJwksFromEnv({ PRIVATE_KEY: 'SECRET', JWKS_PATH: join(directory, 'missing.json') }, directory))
      .to.throw('The signing key must be a valid EC P-256 private PEM key for ES256 authentication');
  });

  it('accepts a PEM pasted on one line with literal \\n and surrounding quotes', () => {
    const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const pem = privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();
    const env: NodeJS.ProcessEnv = {
      PRIVATE_KEY: `"${pem.trim().replace(/\n/g, '\\n')}"`,
      JWKS_PATH: join(directory, 'missing.json')
    };
    expect(useJwksFromEnv(env, directory)).to.be.a('string');
    expect(env.PRIVATE_KEY).to.equal(pem.trim());
  });

  it('names the missing variable in production when no key is available', () => {
    const env: NodeJS.ProcessEnv = {
      NODE_ENV: 'production',
      SECRET_MANAGER_ENABLED: 'false',
      JWKS_PATH: join(directory, 'missing.json')
    };
    expect(() => useJwksFromEnv(env, directory)).to.throw(/set the PRIVATE_KEY environment variable/);
  });

  it('leaves a missing key to Secret Manager when it is enabled', () => {
    const env: NodeJS.ProcessEnv = { NODE_ENV: 'production', JWKS_PATH: join(directory, 'missing.json') };
    expect(useJwksFromEnv(env, directory)).to.equal(undefined);
  });

  it('never writes the private part of a key', () => {
    const set = publicKeySet(JSON.stringify({ keys: [KEY] }));
    expect(set.keys[0]).not.to.have.property('d');
    const env: NodeJS.ProcessEnv = { JWKS: JSON.stringify({ keys: [KEY] }) };
    expect(readFileSync(useJwksFromEnv(env, directory) as string, 'utf8')).not.to.contain('PRIVATE');
  });

  it('refuses malformed key sets without repeating them', () => {
    for (const value of ['not json secret', '{"keys":[]}', '{"nope":1}', '{"keys":[{"kty":"EC"}]}']) {
      let message = '';
      try {
        publicKeySet(value);
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message, value).to.match(/^JWKS /);
      expect(message).not.to.contain('secret');
    }
  });
});
