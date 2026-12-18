/**
 * The password rules, in one place.
 *
 * Both bootstrap paths (the seed migration and the create-admin script) and the
 * user API read these, so none of them can disagree about what gets through.
 *
 * The floor is 6 characters, set by the temple. That is short for a sign-in
 * page reachable from the internet, so the two things still standing in front
 * of `/auth/login` carry more weight than they otherwise would: the rate limit
 * in `app/security.ts` (10 attempts per 15 minutes per address) and bcrypt's
 * cost factor. Raising the floor later means changing the one constant below
 * and nothing else.
 */
export const MIN_ADMIN_PASSWORD = 6;

/** bcrypt only hashes the first 72 bytes, so anything beyond that is not a secret. */
export const MAX_PASSWORD = 72;

/**
 * Passwords that are nothing but a word anyone would try first.
 *
 * Matched against the whole password, not against part of it: at a 6-character
 * floor, refusing everything that merely *contains* one of these would reject
 * most of what anyone can actually type.
 */
const OBVIOUS = [
  'password',
  'admin',
  'temple',
  'murugan',
  'azhagar',
  'thaipusam',
  '123456',
  'qwerty',
  'letmein',
  'welcome',
  'changeme'
];

export interface PasswordProblem {
  ok: boolean;
  reason?: string;
}

/**
 * Checks a password against the policy.
 *
 * There is no character-class requirement. One made sense beside a 12-character
 * floor; forcing upper case, a digit and a symbol into 6 characters pushes
 * people towards a single predictable shape instead of a longer password.
 */
export function checkPassword(password: unknown): PasswordProblem {
  if (typeof password !== 'string') {
    return { ok: false, reason: 'Password must be a string' };
  }
  if (password.length < MIN_ADMIN_PASSWORD) {
    return {
      ok: false,
      reason: `Password must be at least ${MIN_ADMIN_PASSWORD} characters long`
    };
  }
  if (Buffer.byteLength(password, 'utf8') > MAX_PASSWORD) {
    return {
      ok: false,
      reason: `Password must be at most ${MAX_PASSWORD} bytes long`
    };
  }

  if (OBVIOUS.includes(password.toLowerCase())) {
    return {
      ok: false,
      reason: 'Password is too easy to guess'
    };
  }
  return { ok: true };
}
