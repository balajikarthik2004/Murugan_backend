import { createGateway, type Gateway } from './razorpay';

/**
 * The gateway the handlers use.
 *
 * Built from the environment on each call rather than cached, so a credential
 * loaded by Secret Manager after startup is picked up, and so a test can swap
 * in a fake without the real one ever having been constructed.
 */
let override: Gateway | null | undefined;

/** Replaces the gateway. Tests only — pass `undefined` to restore the real one. */
export function setGateway(value: Gateway | null | undefined): void {
  override = value;
}

/** The configured gateway, or null when no credentials are set. */
export function gateway(): Gateway | null {
  return override !== undefined ? override : createGateway();
}
