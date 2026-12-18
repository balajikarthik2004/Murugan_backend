export const BOOKING_NOT_FOUND = 'Booking not found';
export const BOOKING_CREATION_ERROR = 'Error creating booking';
export const BOOKING_GET_ERROR = 'Error fetching bookings';
export const BOOKING_UPDATE_ERROR = 'Error updating booking';
export const BOOKING_STATUS_FINAL =
  'A cancelled booking cannot be changed again';

/** A request key reused for a different basket, which would mean two bookings. */
export const BOOKING_DETAILS_CHANGED =
  'These details differ from the original booking request';

/** No Razorpay credentials, so a payable booking cannot be taken at all. */
export const PAYMENTS_UNAVAILABLE =
  'Online payments are currently unavailable. Please try again later.';

/** The browser's payment callback did not match the order we opened. */
export const PAYMENT_INVALID = 'Invalid payment confirmation';
export const PAYMENT_UNVERIFIED = 'Payment signature could not be verified';

/** Largest page a list request may ask for, so one call cannot read everything. */
export const MAX_PAGE_SIZE = 100;
export const DEFAULT_PAGE_SIZE = 25;
