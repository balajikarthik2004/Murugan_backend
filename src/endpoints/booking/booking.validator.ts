import { ParamSchema, Schema } from 'express-validator';
import { BOOKING_STATUSES } from 'db';
import { bookings, MAX_DONATION, MAX_NAME, MAX_PEOPLE } from 'catalogue';
import { MAX_PAGE_SIZE } from './booking.const';

const TICKET_IDS = bookings.map((ticket) => ticket.id);

/**
 * Shape checks only. Every value that decides an amount of money is checked
 * again by `priceBooking` in the catalogue module, which is what actually
 * prices the booking — a validator alone must never be the thing standing
 * between a request and a charge.
 */

const referenceParam: ParamSchema = {
  in: 'params',
  exists: { errorMessage: 'Booking reference is required' },
  isUUID: { errorMessage: 'Booking reference must be a UUID' }
};

export const createBookingValidator: Schema = {
  /**
   * The browser's key for this booking attempt. A retry sends the same key, and
   * the unique index on it is what stops a double booking; it is required, so a
   * client that forgets it cannot silently lose that protection.
   */
  requestKey: {
    in: 'body',
    exists: { errorMessage: 'A booking request key is required' },
    isUUID: { errorMessage: 'Booking request key must be a UUID' }
  },
  ticket: {
    in: 'body',
    exists: { errorMessage: 'Ticket is required' },
    isIn: {
      options: [TICKET_IDS],
      errorMessage: `Ticket must be one of: ${TICKET_IDS.join(', ')}`
    }
  },
  people: {
    in: 'body',
    optional: true,
    isInt: {
      options: { min: 1, max: MAX_PEOPLE },
      errorMessage: `Devotees must be between 1 and ${MAX_PEOPLE}`
    },
    toInt: true
  },
  /** Which of the booking's time slots; checked against the catalogue by `priceBooking`. */
  slot: {
    in: 'body',
    optional: { options: { values: 'null' } },
    isString: { errorMessage: 'Slot must be a string' },
    isLength: { options: { max: 20 }, errorMessage: 'Slot is too long' }
  },
  donation: {
    in: 'body',
    optional: true,
    isInt: {
      options: { min: 0, max: MAX_DONATION },
      errorMessage: 'Donation must be a whole number of paise'
    },
    toInt: true
  },
  name: {
    in: 'body',
    exists: { errorMessage: 'Name is required' },
    isString: { errorMessage: 'Name must be a string' },
    trim: true,
    isLength: {
      options: { min: 1, max: MAX_NAME },
      errorMessage: `Name must be between 1 and ${MAX_NAME} characters`
    }
  },
  email: {
    in: 'body',
    exists: { errorMessage: 'Email is required' },
    isEmail: { errorMessage: 'Email is not valid' },
    isLength: { options: { max: 254 }, errorMessage: 'Email is too long' },
    normalizeEmail: true
  },
  phone: {
    in: 'body',
    exists: { errorMessage: 'Phone number is required' },
    isString: { errorMessage: 'Phone number must be a string' },
    trim: true,
    customSanitizer: {
      options: (value: unknown) =>
        typeof value === 'string' ? value.replace(/[ ()-]/g, '') : value
    },
    matches: {
      options: /^\+?[0-9]{7,15}$/,
      errorMessage: 'Phone number must be 7 to 15 digits'
    }
  }
};

export const getBookingValidator: Schema = { reference: referenceParam };

export const listBookingsValidator: Schema = {
  status: {
    in: 'query',
    optional: true,
    isIn: {
      options: [BOOKING_STATUSES],
      errorMessage: `Status must be one of: ${BOOKING_STATUSES.join(', ')}`
    }
  },
  email: {
    in: 'query',
    optional: true,
    isEmail: { errorMessage: 'Email filter is not valid' },
    normalizeEmail: true
  },
  page: {
    in: 'query',
    optional: true,
    isInt: { options: { min: 1 }, errorMessage: 'Page must be 1 or more' },
    toInt: true
  },
  pageSize: {
    in: 'query',
    optional: true,
    isInt: {
      options: { min: 1, max: MAX_PAGE_SIZE },
      errorMessage: `Page size must be between 1 and ${MAX_PAGE_SIZE}`
    },
    toInt: true
  }
};

export const updateBookingStatusValidator: Schema = {
  reference: referenceParam,
  status: {
    in: 'body',
    exists: { errorMessage: 'Status is required' },
    isIn: {
      options: [BOOKING_STATUSES],
      errorMessage: `Status must be one of: ${BOOKING_STATUSES.join(', ')}`
    }
  }
};

/**
 * The payment callback Razorpay Checkout hands the browser.
 *
 * Shape only: the signature is checked against our key secret in the handler,
 * and the booking's status comes from re-reading the order through the API.
 */
export const verifyPaymentValidator: Schema = {
  reference: referenceParam,
  razorpay_order_id: {
    in: 'body',
    exists: { errorMessage: 'Order id is required' },
    matches: {
      options: /^order_[A-Za-z0-9]+$/,
      errorMessage: 'Order id is not valid'
    },
    isLength: { options: { max: 60 }, errorMessage: 'Order id is too long' }
  },
  razorpay_payment_id: {
    in: 'body',
    exists: { errorMessage: 'Payment id is required' },
    matches: {
      options: /^pay_[A-Za-z0-9]+$/,
      errorMessage: 'Payment id is not valid'
    },
    isLength: { options: { max: 60 }, errorMessage: 'Payment id is too long' }
  },
  razorpay_signature: {
    in: 'body',
    exists: { errorMessage: 'Payment signature is required' },
    matches: {
      options: /^[a-f0-9]{64}$/i,
      errorMessage: 'Payment signature is not valid'
    }
  }
};

/**
 * Razorpay's webhook.
 *
 * Only the event name and the receipt are read, and even those just say which
 * booking to re-check — the handler never believes what the body claims about a
 * payment. Everything is optional so a shape we do not handle is answered with
 * 200 and ignored rather than 400 and retried forever.
 */
export const webhookValidator: Schema = {
  event: {
    in: 'body',
    optional: true,
    isString: { errorMessage: 'Event must be a string' },
    isLength: { options: { max: 60 }, errorMessage: 'Event name is too long' }
  }
};
