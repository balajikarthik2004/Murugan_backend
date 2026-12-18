import { createHmac, timingSafeEqual } from 'crypto';

/**
 * The Razorpay gateway, and the only place this service talks to it.
 *
 * Two rules govern everything here:
 *
 * 1. **The amount is never taken from a request.** Callers pass an amount that
 *    `priceBooking` computed from the catalogue. Nothing in this module reads a
 *    price off the wire.
 * 2. **A payment is only ever confirmed by Razorpay's own API.** A browser
 *    callback and a webhook are both treated as *notifications*: they tell us
 *    something may have changed, and we then ask Razorpay what the truth is
 *    over an authenticated TLS connection. Neither is trusted to say "paid".
 *
 * That second rule is what makes the webhook safe even though the engine parses
 * the JSON body before any of our code runs, so the exact bytes Razorpay signed
 * are no longer available to us. A forged webhook can at most make us re-read an
 * order we already know about; it can never mark a booking paid.
 */

const LIVE_API = 'https://api.razorpay.com/v1';
const TIMEOUT_MS = 10000;

/**
 * Where the Razorpay API lives.
 *
 * Overridable so an end-to-end run can point the service at a stub gateway
 * instead of charging real cards. It is refused outright in production: a
 * misplaced value here would send live payment traffic somewhere else.
 */
function apiBase(env: NodeJS.ProcessEnv): string {
  const override = env.RAZORPAY_API_BASE?.trim();
  if (!override) return LIVE_API;
  if (env.NODE_ENV === 'production') {
    throw new Error('RAZORPAY_API_BASE cannot be overridden in production');
  }
  return override.replace(/\/+$/, '');
}

/** Thrown when the gateway cannot be reached, or answers something we will not act on. */
export class GatewayError extends Error {
  readonly statusCode: number;
  constructor(message: string, statusCode = 503) {
    super(message);
    this.name = 'GatewayError';
    this.statusCode = statusCode;
  }
}

export interface RazorpayOrder {
  id: string;
  amount: number;
  amount_paid: number;
  currency: string;
  receipt: string;
  status: string;
}

export interface GatewayConfig {
  keyId: string;
  keySecret: string;
  webhookSecret?: string;
  /** Base URL of the Razorpay API; the live one unless a test overrides it. */
  apiBase: string;
}

/** Reads the gateway credentials from the environment, or null when it is not set up. */
export function gatewayConfig(env: NodeJS.ProcessEnv = process.env): GatewayConfig | null {
  const keyId = env.RAZORPAY_KEY_ID?.trim();
  const keySecret = env.RAZORPAY_KEY_SECRET?.trim();
  if (!keyId || !keySecret) return null;
  return {
    keyId,
    keySecret,
    webhookSecret: env.RAZORPAY_WEBHOOK_SECRET?.trim() || undefined,
    apiBase: apiBase(env)
  };
}

/** True when a paid booking can actually be taken. */
export const isGatewayConfigured = (env?: NodeJS.ProcessEnv): boolean =>
  gatewayConfig(env) !== null;

/** The publishable key the browser needs to open checkout. Never the secret. */
export const publishableKey = (env?: NodeJS.ProcessEnv): string | null =>
  gatewayConfig(env)?.keyId ?? null;

/**
 * Calls the Razorpay REST API. `fetchImpl` is injected by the tests so no test
 * ever reaches the real gateway.
 */
async function call<T>(
  config: GatewayConfig,
  path: string,
  payload: Record<string, unknown> | undefined,
  fetchImpl: typeof fetch
): Promise<T> {
  const auth = Buffer.from(`${config.keyId}:${config.keySecret}`).toString('base64');
  let response: Response;
  try {
    response = await fetchImpl(`${config.apiBase}${path}`, {
      method: payload ? 'POST' : 'GET',
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: {
        Authorization: `Basic ${auth}`,
        'Content-Type': 'application/json'
      },
      body: payload ? JSON.stringify(payload) : undefined
    });
  } catch {
    // Never surface the cause: it can carry the request, and with it the auth header.
    throw new GatewayError('Payment checkout is temporarily unavailable. Please retry.');
  }
  if (!response.ok) {
    throw new GatewayError('Payment checkout is temporarily unavailable. Please retry.');
  }
  return (await response.json()) as T;
}

/** Shape check on anything claiming to be an order, before we act on it. */
function asOrder(value: unknown): RazorpayOrder {
  const order = value as Partial<RazorpayOrder> | null;
  if (
    !order ||
    typeof order.id !== 'string' ||
    !order.id.startsWith('order_') ||
    typeof order.receipt !== 'string' ||
    typeof order.amount !== 'number' ||
    typeof order.status !== 'string'
  ) {
    throw new GatewayError('Payment order could not be verified.', 502);
  }
  return {
    id: order.id,
    amount: order.amount,
    amount_paid: typeof order.amount_paid === 'number' ? order.amount_paid : 0,
    currency: typeof order.currency === 'string' ? order.currency : '',
    receipt: order.receipt,
    status: order.status
  };
}

export interface Gateway {
  /** Opens an order for a booking. `amount` is paise, computed from the catalogue. */
  createOrder(amount: number, reference: string): Promise<RazorpayOrder>;
  /** Asks Razorpay what an order's state actually is. This is the only source of "paid". */
  fetchOrder(orderId: string): Promise<RazorpayOrder>;
  /**
   * Finds an order already opened for a booking, after a connection failure
   * mid-create.
   *
   * Best effort, and a miss is normal. Razorpay's list index runs about a
   * minute behind `POST /orders`, and this is called seconds after one — so a
   * just-created order usually will NOT be found. Verified against the real
   * API in e2e/tests/razorpay-contract.spec.mjs. The caller must treat null as
   * "open a new one", never as "no order exists".
   */
  findOrderByReference(reference: string): Promise<RazorpayOrder | null>;
  /** Verifies the signature Razorpay Checkout hands the browser. */
  verifyPaymentSignature(
    orderId: string,
    paymentId: string,
    signature: string
  ): boolean;
  /** Verifies a webhook signature when the raw body is available. */
  verifyWebhookSignature(rawBody: Buffer | string, signature: string): boolean;
  readonly keyId: string;
}

/**
 * Builds a gateway client. Returns null when no credentials are configured, so
 * callers must decide what to do rather than discovering it halfway through a
 * booking.
 */
export function createGateway(
  env: NodeJS.ProcessEnv = process.env,
  fetchImpl: typeof fetch = fetch
): Gateway | null {
  const config = gatewayConfig(env);
  if (!config) return null;

  return {
    keyId: config.keyId,

    async createOrder(amount: number, reference: string): Promise<RazorpayOrder> {
      if (!Number.isSafeInteger(amount) || amount <= 0) {
        throw new GatewayError('This booking could not be priced.', 400);
      }
      const order = asOrder(
        await call<unknown>(
          config,
          '/orders',
          {
            amount,
            currency: 'INR',
            receipt: reference,
            partial_payment: false
          },
          fetchImpl
        )
      );
      // Razorpay echoes what we asked for; if it does not, we do not proceed.
      if (
        order.receipt !== reference ||
        order.amount !== amount ||
        order.currency !== 'INR'
      ) {
        throw new GatewayError('Payment order could not be verified.', 502);
      }
      return order;
    },

    async fetchOrder(orderId: string): Promise<RazorpayOrder> {
      if (!/^order_[A-Za-z0-9]+$/.test(orderId)) {
        throw new GatewayError('Payment order could not be verified.', 502);
      }
      return asOrder(await call<unknown>(config, `/orders/${orderId}`, undefined, fetchImpl));
    },

    async findOrderByReference(reference: string): Promise<RazorpayOrder | null> {
      const list = await call<{ items?: unknown[] }>(
        config,
        `/orders?receipt=${encodeURIComponent(reference)}`,
        undefined,
        fetchImpl
      );
      const match = (list.items ?? [])
        .map((item) => item as Partial<RazorpayOrder>)
        .find((item) => item?.receipt === reference);
      return match ? asOrder(match) : null;
    },

    verifyPaymentSignature(orderId, paymentId, signature): boolean {
      if (!/^[a-f0-9]{64}$/i.test(signature)) return false;
      const expected = createHmac('sha256', config.keySecret)
        .update(`${orderId}|${paymentId}`)
        .digest();
      const given = Buffer.from(signature, 'hex');
      // Lengths are equal by construction above, but timingSafeEqual throws if not.
      return expected.length === given.length && timingSafeEqual(expected, given);
    },

    verifyWebhookSignature(rawBody, signature): boolean {
      if (!config.webhookSecret) return false;
      if (!/^[a-f0-9]{64}$/i.test(signature)) return false;
      const expected = createHmac('sha256', config.webhookSecret)
        .update(rawBody)
        .digest();
      const given = Buffer.from(signature, 'hex');
      return expected.length === given.length && timingSafeEqual(expected, given);
    }
  };
}
