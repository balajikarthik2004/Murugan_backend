import { expect } from 'chai';
import { checkPassword, MAX_PASSWORD, MIN_ADMIN_PASSWORD } from './passwordPolicy';

describe('Password policy', () => {
  it('requires at least six characters', () => {
    expect(MIN_ADMIN_PASSWORD).to.equal(6);
    expect(checkPassword('Shor1').ok).to.equal(false);
    expect(checkPassword('Shor1!').ok).to.equal(true);
  });

  it('refuses anything that is not a string', () => {
    for (const value of [undefined, null, 12345678901234, {}, []]) {
      expect(checkPassword(value).ok).to.equal(false);
    }
  });

  it('refuses a password longer than bcrypt actually hashes', () => {
    expect(checkPassword('Aa1!' + 'x'.repeat(MAX_PASSWORD)).ok).to.equal(false);
  });

  it('asks for no particular mix of characters', () => {
    // A short floor and a class rule together only narrow what people choose.
    expect(checkPassword('onlylowercaseletters').ok).to.equal(true);
    expect(checkPassword('vetrivel').ok).to.equal(true);
  });

  it('refuses a password that is nothing but an obvious word', () => {
    for (const obvious of ['password', 'ADMIN', 'Murugan', 'thaipusam', 'changeme']) {
      expect(checkPassword(obvious).ok, obvious).to.equal(false);
    }
  });

  it('allows an obvious word used as part of a longer password', () => {
    // Deliberate: at six characters, rejecting every password containing one of
    // these would leave very little that anyone would actually type.
    expect(checkPassword('admin2027').ok).to.equal(true);
  });

  it('explains why it refused, so the message can be shown to the user', () => {
    expect(checkPassword('short').reason).to.contain('6 characters');
    expect(checkPassword('qwerty').reason).to.contain('too easy to guess');
  });
});
