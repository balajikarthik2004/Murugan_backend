import { expect } from 'chai';
import { expandDatabaseUrl } from './databaseUrl';

const NEON =
  'postgresql://neondb_owner:s3cr%40t@ep-cool-river-123456-pooler.c-5.ap-southeast-1.aws.neon.tech/neondb?sslmode=require&channel_binding=require';

describe('DATABASE_URL', () => {
  it('does nothing when unset or blank', () => {
    const env: NodeJS.ProcessEnv = { SQL_HOST: 'localhost' };
    expect(expandDatabaseUrl(env)).to.equal(false);
    expect(expandDatabaseUrl({ DATABASE_URL: '  ' })).to.equal(false);
    expect(env).to.deep.equal({ SQL_HOST: 'localhost' });
  });

  it("splits a Neon connection string into the engine's settings", () => {
    const env: NodeJS.ProcessEnv = { DATABASE_URL: NEON };
    expect(expandDatabaseUrl(env)).to.equal(true);
    expect(env).to.include({
      SQL_TYPE: 'postgres',
      SQL_HOST: 'ep-cool-river-123456-pooler.c-5.ap-southeast-1.aws.neon.tech',
      SQL_PORT: '5432',
      SQL_DB: 'neondb',
      SQL_USER: 'neondb_owner',
      SQL_PASSWORD: 's3cr@t',
      PG_SSL: 'true'
    });
  });

  it('wins over SQL_* values left in the environment', () => {
    const env: NodeJS.ProcessEnv = {
      DATABASE_URL: NEON,
      SQL_TYPE: 'sqlite',
      SQL_HOST: 'localhost',
      SQL_PORT: '5433',
      SQL_DB: 'azhagar_murugan'
    };
    expandDatabaseUrl(env);
    expect(env).to.include({
      SQL_TYPE: 'postgres',
      SQL_PORT: '5432',
      SQL_DB: 'neondb'
    });
  });

  it('keeps an explicit port and tolerates quotes around the value', () => {
    const env: NodeJS.ProcessEnv = {
      DATABASE_URL: '"postgres://u:p@db.example.org:6543/app"'
    };
    expandDatabaseUrl(env);
    expect(env).to.include({
      SQL_HOST: 'db.example.org',
      SQL_PORT: '6543',
      SQL_DB: 'app'
    });
  });

  it('turns TLS on for every sslmode but disable, and leaves PG_SSL alone without one', () => {
    for (const mode of ['require', 'verify-full', 'prefer']) {
      const env: NodeJS.ProcessEnv = {
        DATABASE_URL: `postgres://u:p@h/d?sslmode=${mode}`
      };
      expandDatabaseUrl(env);
      expect(env.PG_SSL).to.equal('true');
    }
    const disabled: NodeJS.ProcessEnv = {
      DATABASE_URL: 'postgres://u:p@h/d?sslmode=disable'
    };
    expandDatabaseUrl(disabled);
    expect(disabled.PG_SSL).to.equal(undefined);
    const unspecified: NodeJS.ProcessEnv = {
      DATABASE_URL: 'postgres://u:p@h/d',
      PG_SSL: 'true'
    };
    expandDatabaseUrl(unspecified);
    expect(unspecified.PG_SSL).to.equal('true');
  });

  it('refuses a malformed URL without repeating the password', () => {
    const cases = [
      'not a url s3cret',
      'mysql://u:s3cret@h/d',
      'postgres://u:s3cret@h/',
      'postgres://:s3cret@h/d'
    ];
    for (const DATABASE_URL of cases) {
      let message = '';
      try {
        expandDatabaseUrl({ DATABASE_URL });
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message, DATABASE_URL).to.match(/^DATABASE_URL /);
      expect(message).not.to.contain('s3cret');
    }
  });
});
