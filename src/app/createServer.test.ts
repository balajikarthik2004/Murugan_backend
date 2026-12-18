import { expect } from 'chai';
import { apiDocsEnabled } from './createServer';

describe('API docs', () => {
  it('are off in production', () => {
    expect(apiDocsEnabled({ NODE_ENV: 'production' })).to.equal(false);
  });

  it('are on everywhere else', () => {
    expect(apiDocsEnabled({ NODE_ENV: 'dev' })).to.equal(true);
    expect(apiDocsEnabled({ NODE_ENV: 'test' })).to.equal(true);
    expect(apiDocsEnabled({})).to.equal(true);
  });

  it('follow API_DOCS_ENABLED when it is set, in either direction', () => {
    expect(
      apiDocsEnabled({ NODE_ENV: 'production', API_DOCS_ENABLED: 'true' })
    ).to.equal(true);
    expect(
      apiDocsEnabled({ NODE_ENV: 'dev', API_DOCS_ENABLED: 'false' })
    ).to.equal(false);
  });

  it('treat any value but "true" as off, so a typo never opens them', () => {
    expect(
      apiDocsEnabled({ NODE_ENV: 'production', API_DOCS_ENABLED: 'yes' })
    ).to.equal(false);
  });
});
