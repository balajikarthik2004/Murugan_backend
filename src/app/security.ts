import helmet from 'helmet';
import { ipKeyGenerator, rateLimit, type Options } from 'express-rate-limit';
import type { Request, RequestHandler, Response } from 'express';

/**
 * The security middleware that runs in front of every endpoint.
 *
 * Rate limits are per client IP and are deliberately tighter the more a route
 * can cost us: signing in guesses a password, creating a booking opens an order
 * at Razorpay, and reading a receipt does neither.
 *
 * `TRUST_PROXY` must be set when the service runs behind a load balancer or
 * nginx, or every request appears to come from the proxy and the limits below
 * apply to all devotees at once. It is off by default, because trusting a
 * forwarded header that nothing actually sets would let any caller claim a
 * fresh IP per request and skip the limits entirely.
 */

/** Disables the limits for the test suite, which makes hundreds of calls a second. */
const limitsDisabled = (): boolean =>
  process.env.NODE_ENV === 'test' || process.env.DISABLE_RATE_LIMIT === 'true';

/**
 * Which client a request is counted against.
 *
 * Behind nginx or a load balancer every request arrives from the proxy, so
 * counting `req.ip` would pool all devotees into one bucket and the first busy
 * minute would lock everyone out. `TRUST_PROXY=true` switches to the first
 * address in `X-Forwarded-For`, which is the devotee.
 *
 * It is off by default on purpose. The header is trivially forged, so trusting
 * it when nothing in front actually sets it would let one caller present a new
 * address per request and walk around every limit below. Turn it on only when
 * a proxy you control is the one setting it.
 */
function clientKey(req: Request): string {
  if (process.env.TRUST_PROXY === 'true') {
    const header = req.headers['x-forwarded-for'];
    const first = (Array.isArray(header) ? header[0] : (header ?? ''))
      .split(',')[0]
      .trim();
    // ipKeyGenerator folds an IPv6 address onto its /56, so one client cannot
    // spend the whole limit and then move to the next address in its range.
    if (first) return ipKeyGenerator(first);
  }
  return ipKeyGenerator(req.ip ?? req.socket.remoteAddress ?? 'unknown');
}

const tooMany = (message: string) => (_req: Request, res: Response) => {
  res.status(429).json({ message });
};

function limiter(options: {
  windowMs: number;
  max: number;
  message: string;
  /** Extra condition for the limit to apply at all, on top of the mount path. */
  only?: (req: Request) => boolean;
}): RequestHandler {
  const config: Partial<Options> = {
    windowMs: options.windowMs,
    limit: options.max,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    skip: (req: Request) =>
      limitsDisabled() || (options.only ? !options.only(req) : false),
    keyGenerator: clientKey,
    handler: tooMany(options.message),
    // We read the forwarded header ourselves, deliberately and only when
    // TRUST_PROXY says to, so the library's own checks have nothing to warn about.
    validate: { xForwardedForHeader: false, trustProxy: false }
  };
  return rateLimit(config);
}

const MINUTE = 60_000;

/** Password guessing. Deliberately the tightest limit in the service. */
const loginLimiter = (): RequestHandler =>
  limiter({
    windowMs: 15 * MINUTE,
    max: 10,
    message:
      'Too many sign-in attempts. Please wait a few minutes and try again.'
  });

/**
 * Creating a booking opens a real order at the gateway, so it is kept low.
 *
 * Mounted on `/public/bookings`, which by Express's prefix matching also covers
 * `/public/bookings/<reference>`. `only` narrows it back to the create itself,
 * so a devotee's receipt page — which polls every few seconds while a payment
 * settles — is never refused by the limit meant for opening orders.
 */
const createBookingLimiter = (): RequestHandler =>
  limiter({
    windowMs: 60 * MINUTE,
    max: 20,
    message:
      'Too many booking attempts from this address. Please try again later.',
    only: (req) => req.method === 'POST' && req.path === '/'
  });

/**
 * Reading a receipt, and confirming a payment.
 *
 * Sized for the receipt page: it re-checks a pending payment every 12 seconds
 * for up to five minutes, so a devotee who pays, waits and reloads a few times
 * stays comfortably inside it.
 */
const publicReadLimiter = (): RequestHandler =>
  limiter({
    windowMs: 15 * MINUTE,
    max: 240,
    message: 'Too many requests. Please wait a moment and try again.',
    // The webhook sits under /public too, but it has its own limit below. Razorpay
    // sends every event from a few addresses, two or three per payment, so sharing
    // this per-devotee budget would refuse confirmations on a busy festival morning.
    only: (req) => !req.path.startsWith('/payments/razorpay/webhook')
  });

/** Razorpay may legitimately retry; this only stops a flood. */
const webhookLimiter = (): RequestHandler =>
  limiter({
    windowMs: 5 * MINUTE,
    max: 300,
    message: 'Too many requests.'
  });

/** A backstop over everything else, including the authenticated admin routes. */
const globalLimiter = (): RequestHandler =>
  limiter({
    windowMs: 15 * MINUTE,
    max: 600,
    message: 'Too many requests. Please wait a moment and try again.'
  });

/**
 * Security headers.
 *
 * This service only ever answers JSON, so the content security policy is the
 * restrictive API one: nothing may be loaded or framed at all. The devotee site
 * and the dashboard set their own, since they are the ones serving HTML.
 */
export const securityHeaders = (): RequestHandler =>
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'none'"],
        frameAncestors: ["'none'"],
        baseUri: ["'none'"],
        formAction: ["'none'"]
      }
    },
    crossOriginResourcePolicy: { policy: 'same-site' },
    referrerPolicy: { policy: 'no-referrer' },
    // HSTS is only meaningful over TLS, which terminates at the proxy in front.
    hsts: process.env.NODE_ENV === 'production'
  });

/**
 * The global middleware chain, in order.
 *
 * Each call builds fresh limiters with their own counters. The server calls this
 * once, so production behaves exactly as before; the tests call it per case, so
 * one test spending a budget can no longer decide whether the next one passes.
 *
 * Path-scoped limiters come before the global one so a burst of sign-in
 * attempts is refused by the strict limit rather than eating the shared budget.
 */
export const securityMiddleware = (): Array<
  RequestHandler | { path: string; middleware: RequestHandler }
> => [
  securityHeaders(),
  { path: '/auth/login', middleware: loginLimiter() },
  { path: '/public/bookings', middleware: createBookingLimiter() },
  { path: '/public/payments/razorpay/webhook', middleware: webhookLimiter() },
  { path: '/public', middleware: publicReadLimiter() },
  globalLimiter()
];
