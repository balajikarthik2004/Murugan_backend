import catalogue from './tickets.json';

/**
 * The festival catalogue and the one function that prices a booking from it.
 *
 * `tickets.json` is a copy of the devotee site's `shared/tickets.json`. Both
 * services price from the same file so a booking cannot cost one amount on the
 * website and another here. When a price changes, replace the file in both
 * places in the same release.
 *
 * Nothing in this module reads a price from a request. A caller chooses *what*
 * to book; the amount charged is always computed here.
 *
 * A booking is one entry from this catalogue, times the number of devotees,
 * plus an optional donation. There are no add-ons: the three entries are
 * everything the temple sells.
 */

/** One booking covers at most this many devotees. */
export const MAX_PEOPLE = 20;
/** Smallest and largest donation, in paise: ₹1 to ₹9,99,999. */
export const MIN_DONATION = 100;
export const MAX_DONATION = 99999900;
/** Longest name we will store for a devotee. */
export const MAX_NAME = 100;

export interface CatalogueItem {
  id: string;
  name: string;
  /** Rupees, never paise. Multiply by 100 before charging. */
  price: number;
  tamil?: string;
  time?: string;
  benefits?: string[];
}

/** The three bookings. Exactly one belongs to every booking. */
export const bookings = catalogue as CatalogueItem[];

const byId = new Map(bookings.map((item) => [item.id, item]));

export const isBooking = (id: string): boolean => byId.has(id);
export const findTicket = (id: string): CatalogueItem | undefined =>
  byId.get(id);

export interface PricedBooking {
  /** Rupees charged for one devotee. */
  perPerson: number;
  /** Paise for the whole booking, donation included. This is what we charge. */
  total: number;
}

/** Thrown when a booking cannot be priced; the handler turns it into a 400. */
export class CatalogueError extends Error {}

/**
 * Prices one booking from the catalogue.
 *
 * The caller must already have validated the *shape* of these arguments; this
 * function re-checks every value that affects money, because it is the last
 * thing standing between a request and an amount we ask a devotee to pay.
 */
export function priceBooking(input: {
  ticket: string;
  people?: number;
  donation?: number;
}): PricedBooking {
  const ticket = byId.get(input.ticket);
  if (!ticket) throw new CatalogueError('Select a booking from the list.');

  const people = input.people ?? 1;
  if (!Number.isSafeInteger(people) || people < 1 || people > MAX_PEOPLE) {
    throw new CatalogueError(
      `Enter a number of devotees between 1 and ${MAX_PEOPLE}.`
    );
  }

  const donation = input.donation ?? 0;
  if (
    !Number.isSafeInteger(donation) ||
    donation < 0 ||
    donation > MAX_DONATION ||
    (donation > 0 && donation < MIN_DONATION)
  ) {
    throw new CatalogueError('Enter a donation between ₹1 and ₹9,99,999.');
  }

  const total = ticket.price * 100 * people + donation;
  if (!Number.isSafeInteger(total)) {
    throw new CatalogueError('This booking could not be priced.');
  }

  return { perPerson: ticket.price, total };
}
