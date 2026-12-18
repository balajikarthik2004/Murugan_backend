import { expect } from 'chai';
import { productionConfigProblems } from './productionConfig';

const SAFE = {
  NODE_ENV: 'production',
  CORS_ORIGIN: 'https://admin.example.org',
  ADMIN_EMAIL: 'office@example.org'
};

describe('Production configuration', () => {
  it('accepts a deployment that sets everything explicitly', () => {
    expect(productionConfigProblems(SAFE)).to.deep.equal([]);
  });

  it('checks nothing outside production', () => {
    expect(productionConfigProblems({ NODE_ENV: 'dev' })).to.deep.equal([]);
    expect(productionConfigProblems({ NODE_ENV: 'test' })).to.deep.equal([]);
  });

  it('refuses an unset or blank CORS_ORIGIN, which the engine turns into "*"', () => {
    for (const CORS_ORIGIN of [undefined, '', ' , ']) {
      const problems = productionConfigProblems({ ...SAFE, CORS_ORIGIN });
      expect(problems).to.have.length(1);
      expect(problems[0]).to.contain('CORS_ORIGIN is not set');
    }
  });

  it('refuses a wildcard origin, alone or in a list', () => {
    for (const CORS_ORIGIN of ['*', 'https://admin.example.org, *']) {
      const problems = productionConfigProblems({ ...SAFE, CORS_ORIGIN });
      expect(problems).to.have.length(1);
      expect(problems[0]).to.contain('"*"');
    }
  });

  it('accepts several real origins', () => {
    expect(
      productionConfigProblems({
        ...SAFE,
        CORS_ORIGIN: 'https://admin.example.org,https://www.example.org'
      })
    ).to.deep.equal([]);
  });

  it('refuses the template admin address, however it is cased', () => {
    for (const ADMIN_EMAIL of ['admin@gmail.com', ' Admin@Gmail.com ']) {
      const problems = productionConfigProblems({ ...SAFE, ADMIN_EMAIL });
      expect(problems).to.have.length(1);
      expect(problems[0]).to.contain('ADMIN_EMAIL');
    }
  });

  it('does not require ADMIN_EMAIL once the admin exists and it is unset', () => {
    const { ADMIN_EMAIL: _unused, ...withoutAdmin } = SAFE;
    expect(productionConfigProblems(withoutAdmin)).to.deep.equal([]);
  });

  it('reports every problem at once, not one per failed boot', () => {
    expect(
      productionConfigProblems({
        NODE_ENV: 'production',
        ADMIN_EMAIL: 'admin@gmail.com'
      })
    ).to.have.length(2);
  });
  describe('remote database', () => {
    const NEON = {
      ...SAFE,
      SQL_HOST: 'ep-cool-river-123456.ap-southeast-1.aws.neon.tech'
    };

    it('accepts a remote Postgres with verified TLS', () => {
      expect(
        productionConfigProblems({ ...NEON, PG_SSL: 'true' })
      ).to.deep.equal([]);
    });

    it('refuses a remote Postgres without TLS', () => {
      const problems = productionConfigProblems(NEON);
      expect(problems).to.have.length(1);
      expect(problems[0]).to.contain('PG_SSL');
    });

    it('refuses TLS with the certificate check turned off', () => {
      const problems = productionConfigProblems({
        ...NEON,
        PG_SSL: 'true',
        PG_SSL_REJECT_UNAUTHORIZED: 'false'
      });
      expect(problems).to.have.length(1);
      expect(problems[0]).to.contain('certificate');
    });

    it('does not ask for TLS on a local server or a Cloud SQL socket', () => {
      for (const SQL_HOST of ['localhost', '127.0.0.1', '/cloudsql/p:r:i'])
        expect(productionConfigProblems({ ...SAFE, SQL_HOST })).to.deep.equal(
          []
        );
    });
  });
});
