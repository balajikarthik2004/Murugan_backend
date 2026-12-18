import {
  Endpoint,
  EndpointMethod,
  EndpointAuthType,
  middleware
} from 'node-server-engine';
import {
  createBookingValidator,
  getBookingValidator,
  listBookingsValidator,
  updateBookingStatusValidator,
  verifyPaymentValidator,
  webhookValidator
} from './booking.validator';
import {
  createBookingHandler,
  getBookingHandler,
  getPublicBookingHandler,
  listBookingsHandler,
  paymentWebhookHandler,
  updateBookingStatusHandler,
  verifyPaymentHandler
} from './booking.handler';

/**
 * Two families of routes, deliberately on different prefixes.
 *
 * `/public/*` is what the devotee site calls. A devotee has nowhere to sign in,
 * so these are unauthenticated — but they are rate limited (see `app/security`),
 * they are addressed by an unguessable UUID, and they never return a devotee's
 * name, email or phone. Nothing under `/public` can read a list, so the
 * reference for one booking never leads to another.
 *
 * `/bookings/*` is the admin dashboard. Everything there is behind a JWT and a
 * named permission, because those responses do carry contact details.
 */

/* -- public: the devotee site ---------------------------------------------- */

export const createBookingEndpoint = new Endpoint({
  path: '/public/bookings',
  method: EndpointMethod.POST,
  handler: createBookingHandler,
  authType: EndpointAuthType.NONE,
  validator: createBookingValidator
});

export const getPublicBookingEndpoint = new Endpoint({
  path: '/public/bookings/:reference',
  method: EndpointMethod.GET,
  handler: getPublicBookingHandler,
  authType: EndpointAuthType.NONE,
  validator: getBookingValidator
});

export const verifyPaymentEndpoint = new Endpoint({
  path: '/public/bookings/:reference/verify',
  method: EndpointMethod.POST,
  handler: verifyPaymentHandler,
  authType: EndpointAuthType.NONE,
  validator: verifyPaymentValidator
});

export const paymentWebhookEndpoint = new Endpoint({
  path: '/public/payments/razorpay/webhook',
  method: EndpointMethod.POST,
  handler: paymentWebhookHandler,
  authType: EndpointAuthType.NONE,
  validator: webhookValidator
});

/* -- staff: the admin dashboard -------------------------------------------- */

export const listBookingsEndpoint = new Endpoint({
  path: '/bookings',
  method: EndpointMethod.GET,
  handler: listBookingsHandler,
  authType: EndpointAuthType.JWT,
  validator: listBookingsValidator,
  middleware: [middleware.checkPermission('GetBooking')]
});

export const getBookingEndpoint = new Endpoint({
  path: '/bookings/:reference',
  method: EndpointMethod.GET,
  handler: getBookingHandler,
  authType: EndpointAuthType.JWT,
  validator: getBookingValidator,
  middleware: [middleware.checkPermission('GetBooking')]
});

export const updateBookingStatusEndpoint = new Endpoint({
  path: '/bookings/:reference/status',
  method: EndpointMethod.PUT,
  handler: updateBookingStatusHandler,
  authType: EndpointAuthType.JWT,
  validator: updateBookingStatusValidator,
  middleware: [middleware.checkPermission('UpdateBooking')]
});
