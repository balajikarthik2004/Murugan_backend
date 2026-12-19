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
 * A booking is one entry from this catalogue plus an optional donation. An
 * entry is priced either per devotee (`unit: "person"`) or once for the whole
 * family (`unit: "ticket"`, capped at `maxPeople`). An entry with `slots` is
 * booked for one of them. There are no add-ons: the three entries are
 * everything the temple sells.
 */

/** One booking covers at most this many devotees. */
export const MAX_PEOPLE = 20;
/** Smallest and largest donation, in paise: ₹1 to ₹9,99,999. */
export const MIN_DONATION = 100;
export const MAX_DONATION = 99999900;
/** Longest name we will store for a devotee. */
export const MAX_NAME = 100;

export interface CatalogueSlot {
  id: string;
  label: string;
  time: string;
}

export interface CatalogueItem {
  id: string;
  name: string;
  /** Rupees, never paise. Multiply by 100 before charging. */
  price: number;
  subtitle?: string;
  tamil?: string;
  time?: string;
  /** `ticket`: one price covers the family. `person` (the default): price × devotees. */
  unit?: 'ticket' | 'person';
  /** Fewer devotees than MAX_PEOPLE allowed on one booking, e.g. a family ticket of four. */
  maxPeople?: number;
  /** Time slots this booking is sold for; the first is the default. */
  slots?: CatalogueSlot[];
  benefits?: string[];
}

/** The three bookings. Exactly one belongs to every booking. */
export const bookings = catalogue as CatalogueItem[];

const byId = new Map(bookings.map((item) => [item.id, item]));

export const isBooking = (id: string): boolean => byId.has(id);
export const findTicket = (id: string): CatalogueItem | undefined =>
  byId.get(id);

export const isFamilyTicket = (item: CatalogueItem): boolean =>
  item.unit === 'ticket';
export const maxPeopleFor = (item: CatalogueItem): number =>
  Math.min(item.maxPeople ?? MAX_PEOPLE, MAX_PEOPLE);
export const findSlot = (
  item: CatalogueItem | undefined,
  id: string | null | undefined
): CatalogueSlot | undefined =>
  id ? item?.slots?.find((slot) => slot.id === id) : undefined;

export interface PricedBooking {
  /** Rupees for one unit: one devotee, or one family ticket. */
  unitPrice: number;
  unit: 'ticket' | 'person';
  /** The slot booked, for an entry that has slots; otherwise null. */
  slot: string | null;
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
  slot?: string | null;
}): PricedBooking {
  const ticket = byId.get(input.ticket);
  if (!ticket) throw new CatalogueError('Select a booking from the list.');

  const people = input.people ?? 1;
  const maxPeople = maxPeopleFor(ticket);
  if (!Number.isSafeInteger(people) || people < 1 || people > maxPeople) {
    throw new CatalogueError(
      isFamilyTicket(ticket)
        ? `One ${ticket.name} ticket covers up to ${maxPeople} devotees.`
        : `Enter a number of devotees between 1 and ${maxPeople}.`
    );
  }

  // A booking sold in slots is always for one of them; the first is the default.
  let slot: string | null = null;
  if (ticket.slots?.length) {
    slot = input.slot ?? ticket.slots[0].id;
    if (!findSlot(ticket, slot)) {
      throw new CatalogueError('Select a time slot from the list.');
    }
  } else if (input.slot) {
    throw new CatalogueError('This booking has no time slots to choose from.');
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

  const units = isFamilyTicket(ticket) ? 1 : people;
  const total = ticket.price * 100 * units + donation;
  if (!Number.isSafeInteger(total)) {
    throw new CatalogueError('This booking could not be priced.');
  }

  return {
    unitPrice: ticket.price,
    unit: isFamilyTicket(ticket) ? 'ticket' : 'person',
    slot,
    total
  };
}
