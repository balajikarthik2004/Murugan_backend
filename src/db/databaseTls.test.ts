import { expect } from 'chai';
import type { Options } from 'sequelize';
import {
  applyDatabaseTls,
  isRemoteDatabaseHost,
  postgresSsl
} from './databaseTls';

describe('Database TLS', () => {
  it('uses no TLS unless PG_SSL=true', () => {
    expect(postgresSsl({})).to.equal(false);
    expect(postgresSsl({ PG_SSL: 'false' })).to.equal(false);
    expect(postgresSsl({ PG_SSL: '1' })).to.equal(false);
  });

  it('verifies the server certificate when PG_SSL=true', () => {
    expect(postgresSsl({ PG_SSL: 'true' })).to.deep.equal({
      rejectUnauthorized: true
    });
  });

  it('skips verification only when explicitly asked', () => {
    expect(
      postgresSsl({ PG_SSL: 'true', PG_SSL_REJECT_UNAUTHORIZED: 'false' })
    ).to.deep.equal({ rejectUnauthorized: false });
    expect(
      postgresSsl({ PG_SSL: 'true', PG_SSL_REJECT_UNAUTHORIZED: 'no' })
    ).to.deep.equal({ rejectUnauthorized: true });
  });

  it("replaces the engine's unverified setting for Postgres", () => {
    const config: Options = {
      dialect: 'postgres',
      dialectOptions: { ssl: { rejectUnauthorized: false } }
    };
    applyDatabaseTls(config, { SQL_TYPE: 'postgres', PG_SSL: 'true' });
    expect(config.dialectOptions).to.deep.equal({
      ssl: { rejectUnauthorized: true }
    });
  });

  it('leaves other dialects alone', () => {
    const config: Options = {
      dialect: 'mysql',
      dialectOptions: { timezone: 'Z' }
    };
    applyDatabaseTls(config, { SQL_TYPE: 'mysql', PG_SSL: 'true' });
    expect(config.dialectOptions).to.deep.equal({ timezone: 'Z' });
  });

  it('tells a remote host from a local server or a socket', () => {
    expect(
      isRemoteDatabaseHost('ep-cool-river-123456.ap-southeast-1.aws.neon.tech')
    ).to.equal(true);
    for (const host of [
      undefined,
      '',
      'localhost',
      '127.0.0.1',
      '::1',
      '/cloudsql/p:r:i'
    ])
      expect(isRemoteDatabaseHost(host)).to.equal(false);
  });
});
