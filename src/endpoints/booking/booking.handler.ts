import { createHash, randomUUID } from 'crypto';
import {
  EndpointAuthType,
  EndpointRequestType,
  EndpointHandler,
  reportError
} from 'node-server-engine';
import { Response } from 'express';
import { UniqueConstraintError } from 'sequelize';
import { Audit, Booking, withTransaction } from 'db';
import { CatalogueError, findSlot, findTicket, priceBooking } from 'catalogue';
import {
  gateway,
  GatewayError,
  type Gateway,
  type RazorpayOrder
} from 'payments';
import {
  BOOKING_CREATION_ERROR,
  BOOKING_DETAILS_CHANGED,
  BOOKING_GET_ERROR,
  BOOKING_NOT_FOUND,
  BOOKING_STATUS_FINAL,
  BOOKING_UPDATE_ERROR,
  DEFAULT_PAGE_SIZE,
  PAYMENT_INVALID,
  PAYMENT_UNVERIFIED,
  PAYMENTS_UNAVAILABLE
} from './booking.const';

/* -------------------------------------------------------------------------- */
/* Views                                                                       */
/* -------------------------------------------------------------------------- */

/** The booked slot as a view shows it, resolved from the catalogue. */
function slotView(booking: Booking): Record<string, string> | null {
  if (!booking.slot) return null;
  const slot = findSlot(findTicket(booking.ticket), booking.slot);
  return slot
    ? { id: slot.id, label: slot.label, time: slot.time }
    : { id: booking.slot, label: booking.slot, time: '' };
}

/**
 * What a booking looks like to temple staff. Contact details are included
 * because staff need them to reach a devotee; the public views leave them out.
 */
function staffView(booking: Booking): Record<string, unknown> {
  return {
    reference: booking.reference,
    ticket: booking.ticket,
    ticketName: booking.ticketName,
    ticketPrice: booking.ticketPrice,
    priceUnit: booking.priceUnit ?? 'person',
    slot: slotView(booking),
    people: booking.people,
    donation: booking.donation,
    total: booking.total,
    status: booking.status,
    name: booking.name,
    email: booking.email,
    phone: booking.phone,
    paymentId: booking.paymentId ?? null,
    createdAt: booking.createdAt
  };
}

/**
 * The booking as the devotee's browser may see it.
 *
 * No contact details are echoed back, so the reference alone never discloses
 * who booked. `order` is present only while there is something left to pay, and
 * carries the publishable key — never the secret.
 */
function publicView(booking: Booking): Record<string, unknown> {
  const payable = booking.status === 'pending' && booking.total > 0;
  const key = payable ? gateway()?.keyId : undefined;
  return {
    reference: booking.reference,
    ticket: booking.ticket,
    ticketName: booking.ticketName,
    priceUnit: booking.priceUnit ?? 'person',
    slot: slotView(booking),
    people: booking.people,
    donation: booking.donation,
    total: booking.total,
    status: booking.status,
    ...(payable && booking.orderId && key
      ? { order: { id: booking.orderId, key } }
      : {})
  };
}

/**
 * The booking reference from the path.
 *
 * Express types a path parameter as possibly repeated; the validator has
 * already proved this one is a single UUID, so narrowing here is safe and keeps
 * every call site reading plainly.
 */
const referenceOf = (value: string | string[] | undefined): string =>
  Array.isArray(value) ? (value[0] ?? '') : (value ?? '');

/**
 * Finds the booking for a request key, waiting briefly for a racing write.
 *
 * When two identical requests arrive together, one insert wins and the other is
 * refused by the unique index. The loser then has to answer with the winner's
 * booking — but at the moment it is refused, the winning transaction has not
 * necessarily committed, so an immediate read can still see nothing. A few
 * short retries cover that gap; the index guarantees the row is coming.
 */
async function findByRequestKey(
  requestKey: string,
  attempts = 6
): Promise<Booking | null> {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const found = await Booking.findOne({ where: { requestKey } });
    if (found) return found;
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
  return null;
}

/** Re-reads a booking, so a view never shows a stale one. */
const reload = (reference: string): Promise<Booking | null> =>
  Booking.findOne({ where: { reference } });

/* -------------------------------------------------------------------------- */
/* Payment reconciliation                                                      */
/* -------------------------------------------------------------------------- */

/**
 * Fingerprint of a booking attempt.
 *
 * Covers the priced total as well as the choices, so a request key replayed
 * against a changed catalogue is refused rather than quietly answered with the
 * old booking.
 */
export function bookingDigest(parts: {
  ticket: string;
  people: number;
  donation: number;
  name: string;
  email: string;
  phone: string;
  total: number;
  slot?: string | null;
}): string {
  // The slot is appended only when there is one, so a digest for a booking
  // without slots is exactly what it was before slots existed.
  return createHash('sha256')
    .update(
      JSON.stringify([
        parts.ticket,
        parts.people,
        parts.donation,
        parts.name,
        parts.email,
        parts.phone,
        parts.total,
        ...(parts.slot ? [parts.slot] : [])
      ])
    )
    .digest('hex');
}

/**
 * Applies what Razorpay says about an order to the booking.
 *
 * The order must be the one we opened, for this booking, for exactly the amount
 * we priced. Anything else is refused rather than reconciled: a mismatch means
 * either a bug or an attempt to pay one booking's bill against another.
 *
 * A cancelled booking is never revived. If a payment lands against one, the
 * audit trail records it: the temple does not refund, so nothing happens
 * automatically, but the office can see that money arrived against a booking
 * it had already cancelled.
 */
async function applyOrder(
  booking: Booking,
  order: RazorpayOrder
): Promise<Booking> {
  if (
    order.receipt !== booking.reference ||
    order.amount !== booking.total ||
    order.currency !== 'INR' ||
    (booking.orderId && order.id !== booking.orderId)
  ) {
    throw new GatewayError('Payment order could not be verified.', 502);
  }

  const paid = order.status === 'paid' && order.amount_paid === booking.total;
  if (!paid) return booking;

  if (booking.status === 'cancelled') {
    await Audit.create({
      entityType: 'Booking',
      entityId: booking.id,
      action: 'UPDATE',
      previousData: { status: 'cancelled' },
      newData: {
        status: 'cancelled',
        note: 'Payment received against a cancelled booking; it stays cancelled',
        orderId: order.id
      }
    });
    return booking;
  }

  if (booking.status === 'pending') {
    await withTransaction(async (transaction) => {
      await booking.update({ status: 'confirmed' }, { transaction });
      await Audit.create(
        {
          entityType: 'Booking',
          entityId: booking.id,
          action: 'UPDATE',
          previousData: { status: 'pending' },
          newData: {
            status: 'confirmed',
            orderId: order.id,
            paymentId: booking.paymentId ?? null
          }
        },
        { transaction }
      );
    });
  }
  return booking;
}

/**
 * Makes sure a payable booking has exactly one Razorpay order against it.
 *
 * `isRetry` says the booking row already existed, which means an order may have
 * been opened for it before a connection failed; we look for that one before
 * opening another. The claim is a conditional update, so if two instances race,
 * the first to write wins and the second adopts its order rather than leaving
 * the booking pointing at a second one.
 */
async function ensureOrder(
  booking: Booking,
  isRetry: boolean,
  client: Gateway
): Promise<Booking> {
  if (booking.total === 0 || booking.status !== 'pending' || booking.orderId) {
    return booking;
  }

  // On a retry the previous attempt may already have opened an order that we
  // never got to store. Looking first avoids a duplicate — but Razorpay's list
  // index lags creation by about a minute, so this usually misses and we open a
  // fresh order instead. That is safe: the orphan stays unpaid and expires, and
  // the devotee is only ever shown the order whose id we stored.
  const existing = isRetry
    ? await client.findOrderByReference(booking.reference)
    : null;
  const order =
    existing ?? (await client.createOrder(booking.total, booking.reference));

  await Booking.update(
    { orderId: order.id },
    { where: { id: booking.id, orderId: null } }
  );
  await booking.reload();
  return booking;
}

/**
 * Asks Razorpay what a booking's order actually is, and applies it.
 *
 * This — not a browser callback, and not a webhook body — is what confirms a
 * booking. A gateway outage leaves the booking pending rather than failing the
 * request, so a devotee checking their receipt still sees it.
 *
 * A cancelled booking is re-checked too, not skipped: if staff cancelled it
 * while a payment was already in flight, the money still arrives, and
 * `applyOrder` writes that to the audit trail. The booking stays cancelled
 * either way; the record exists so the office is not the last to know. Only a
 * booking that is already confirmed has nothing left to learn.
 */
async function refresh(booking: Booking): Promise<Booking> {
  if (booking.status === 'confirmed' || !booking.orderId) return booking;
  const client = gateway();
  if (!client) return booking;
  try {
    return await applyOrder(booking, await client.fetchOrder(booking.orderId));
  } catch (error) {
    if (error instanceof GatewayError && error.statusCode === 503) {
      return booking;
    }
    throw error;
  }
}

/** Turns a gateway or catalogue failure into the right status code, once. */
function sendFailure(res: Response, error: unknown, fallback: string): void {
  if (error instanceof CatalogueError) {
    res.status(400).json({ message: error.message });
    return;
  }
  if (error instanceof GatewayError) {
    res.status(error.statusCode).json({ message: error.message });
    return;
  }
  reportError(error);
  res.status(500).json({ message: fallback });
}

/* -------------------------------------------------------------------------- */
/* Public endpoints — the devotee site                                         */
/* -------------------------------------------------------------------------- */

/**
 * Creates a booking.
 *
 * Public: a devotee is not signed in. The request chooses *what* to book; the
 * amount is computed here from the catalogue, so a forged `total` or `price` in
 * the body is simply never read. Prices and names are copied onto the rows, so
 * a later catalogue change cannot rewrite what this booking was sold for.
 *
 * `requestKey` makes the whole thing safe to retry: the same key returns the
 * same booking, and the same key with different details is refused.
 */
export const createBookingHandler: EndpointHandler<
  EndpointAuthType.NONE
> = async (
  req: EndpointRequestType[EndpointAuthType.NONE],
  res: Response
): Promise<void> => {
  const { ticket, people, donation, slot, name, email, phone, requestKey } =
    req.body;

  let priced;
  try {
    priced = priceBooking({ ticket, people, donation, slot });
  } catch (error) {
    if (error instanceof CatalogueError) {
      res.status(400).json({ message: error.message });
      return;
    }
    throw error;
  }

  // Refuse before writing anything: a booking we cannot charge for is not a booking.
  const client = gateway();
  if (priced.total > 0 && !client) {
    res.status(503).json({ message: PAYMENTS_UNAVAILABLE });
    return;
  }

  const entry = findTicket(ticket);
  const headcount = people ?? 1;
  const gift = donation ?? 0;
  const digest = bookingDigest({
    ticket,
    people: headcount,
    donation: gift,
    name,
    email,
    phone,
    total: priced.total,
    slot: priced.slot
  });

  /** Writes the booking and everything that belongs with it, atomically. */
  const writeBooking = (): Promise<Booking> =>
    withTransaction(async (transaction) => {
      const row = await Booking.create(
        {
          requestKey,
          digest,
          reference: randomUUID(),
          ticket,
          ticketName: entry?.name ?? ticket,
          ticketPrice: entry?.price ?? 0,
          priceUnit: priced.unit,
          slot: priced.slot,
          people: headcount,
          donation: gift,
          total: priced.total,
          // Nothing to pay means nothing to wait for.
          status: priced.total === 0 ? 'confirmed' : 'pending',
          name,
          email,
          phone
        },
        { transaction }
      );

      await Audit.create(
        {
          entityType: 'Booking',
          entityId: row.id,
          action: 'CREATE',
          newData: {
            reference: row.reference,
            ticket,
            slot: priced.slot,
            people: headcount,
            donation: gift,
            total: priced.total,
            status: row.status
          }
        },
        { transaction }
      );

      return row;
    });

  try {
    /*
     * Look first, then insert, and treat a unique violation as "someone else
     * got there": a devotee who double-clicks Pay fires two identical requests
     * at once, and both must end up looking at the one booking. Catching the
     * constraint rather than locking is what keeps that correct without a
     * round trip on the common path — the database, not this code, is what
     * guarantees there is only ever one row per request key.
     */
    let booking = await Booking.findOne({ where: { requestKey } });
    let created = false;

    if (!booking) {
      try {
        booking = await writeBooking();
        created = true;
      } catch (error) {
        /*
         * The write lost a race, or the database refused it. Either way the
         * question is the same: is the booking there now? If it is, the other
         * request wrote it and this one simply reports it. If it is not,
         * nothing was written — the transaction saw to that — so the failure
         * is real and goes up.
         *
         * Asking the database rather than matching on an error class keeps
         * this correct across engines: Postgres raises a unique violation
         * here, SQLite may instead report the file as busy, and a future
         * engine may do something else again.
         */
        booking = await findByRequestKey(requestKey);
        if (!booking) throw error;
        if (!(error instanceof UniqueConstraintError)) reportError(error);
      }
    }

    // The same key must mean the same booking, or it is a different request.
    if (!created && booking.digest !== digest) {
      res.status(409).json({ message: BOOKING_DETAILS_CHANGED });
      return;
    }

    let current = booking;
    if (client) current = await ensureOrder(current, !created, client);
    const full = (await reload(current.reference)) ?? current;

    res.status(created ? 201 : 200).json(publicView(full));
  } catch (error) {
    sendFailure(res, error, BOOKING_CREATION_ERROR);
  }
};

/**
 * The devotee's own receipt, looked up by the reference they were given.
 *
 * The reference is an unguessable UUID and the response carries no contact
 * details, so this stays public — a devotee has nowhere to sign in. Every call
 * re-checks a pending payment with Razorpay.
 */
export const getPublicBookingHandler: EndpointHandler<
  EndpointAuthType.NONE
> = async (
  req: EndpointRequestType[EndpointAuthType.NONE],
  res: Response
): Promise<void> => {
  const reference = referenceOf(req.params.reference);
  try {
    const booking = await reload(reference);
    if (!booking) {
      res.status(404).json({ message: BOOKING_NOT_FOUND });
      return;
    }
    await refresh(booking);
    const full = (await reload(reference)) ?? booking;
    res.status(200).json(publicView(full));
  } catch (error) {
    sendFailure(res, error, BOOKING_GET_ERROR);
  }
};

/**
 * The callback Razorpay Checkout hands the browser after a payment.
 *
 * The signature proves the callback came from Razorpay and names our order, so
 * we record the payment id from it. It does *not* decide the booking: the
 * status still comes from re-reading the order through the API.
 */
export const verifyPaymentHandler: EndpointHandler<
  EndpointAuthType.NONE
> = async (
  req: EndpointRequestType[EndpointAuthType.NONE],
  res: Response
): Promise<void> => {
  const reference = referenceOf(req.params.reference);
  const { razorpay_order_id, razorpay_payment_id, razorpay_signature } =
    req.body;

  try {
    const booking = await reload(reference);
    if (!booking) {
      res.status(404).json({ message: BOOKING_NOT_FOUND });
      return;
    }
    const client = gateway();
    if (!client) {
      res.status(503).json({ message: PAYMENTS_UNAVAILABLE });
      return;
    }
    if (!booking.orderId || booking.orderId !== razorpay_order_id) {
      res.status(400).json({ message: PAYMENT_INVALID });
      return;
    }
    if (
      !client.verifyPaymentSignature(
        razorpay_order_id,
        razorpay_payment_id,
        razorpay_signature
      )
    ) {
      res.status(401).json({ message: PAYMENT_UNVERIFIED });
      return;
    }

    await booking.update({ paymentId: razorpay_payment_id });
    await applyOrder(booking, await client.fetchOrder(booking.orderId));
    const full = (await reload(reference)) ?? booking;
    res.status(200).json(publicView(full));
  } catch (error) {
    sendFailure(res, error, BOOKING_UPDATE_ERROR);
  }
};

/**
 * Razorpay's webhook.
 *
 * Treated strictly as a notification. The body is used only to find which
 * booking to look at; the booking's status then comes from re-reading the order
 * through the authenticated API. That is why a forged call here is harmless —
 * it can at most make us re-check an order we already know about.
 *
 * Always answers 200 once the shape is understood, so Razorpay does not retry
 * forever over a booking we have already settled.
 */
export const paymentWebhookHandler: EndpointHandler<
  EndpointAuthType.NONE
> = async (
  req: EndpointRequestType[EndpointAuthType.NONE],
  res: Response
): Promise<void> => {
  try {
    const event = req.body as {
      event?: string;
      payload?: { order?: { entity?: { receipt?: string; id?: string } } };
    };
    const entity = event?.payload?.order?.entity;
    const reference = typeof entity?.receipt === 'string' ? entity.receipt : '';

    if (event?.event === 'order.paid' && reference) {
      const booking = await reload(reference);
      if (booking) await refresh(booking);
    }
    res.status(200).json({ received: true });
  } catch (error) {
    // A failure here must not look like a rejection, or Razorpay retries forever.
    reportError(error);
    res.status(200).json({ received: true });
  }
};

/* -------------------------------------------------------------------------- */
/* Staff endpoints — the admin dashboard                                       */
/* -------------------------------------------------------------------------- */

/** Lists bookings for staff, newest first, filtered and paged. */
export const listBookingsHandler: EndpointHandler<
  EndpointAuthType.JWT
> = async (
  req: EndpointRequestType[EndpointAuthType.JWT],
  res: Response
): Promise<void> => {
  const { status, email, page, pageSize } = req.query as unknown as {
    status?: string;
    email?: string;
    page?: number;
    pageSize?: number;
  };

  try {
    const limit = pageSize ?? DEFAULT_PAGE_SIZE;
    const current = page ?? 1;
    const { rows, count } = await Booking.findAndCountAll({
      where: {
        ...(status ? { status } : {}),
        ...(email ? { email } : {})
      },
      order: [['createdAt', 'DESC']],
      limit,
      offset: (current - 1) * limit
    });

    res.status(200).json({
      bookings: rows.map(staffView),
      page: current,
      pageSize: limit,
      total: count,
      pages: Math.ceil(count / limit)
    });
  } catch (error) {
    reportError(error);
    res.status(500).json({ message: BOOKING_GET_ERROR });
  }
};

/** One booking in full, looked up by the reference the devotee was given. */
export const getBookingHandler: EndpointHandler<EndpointAuthType.JWT> = async (
  req: EndpointRequestType[EndpointAuthType.JWT],
  res: Response
): Promise<void> => {
  const reference = referenceOf(req.params.reference);

  try {
    const booking = await reload(reference);
    if (!booking) {
      res.status(404).json({ message: BOOKING_NOT_FOUND });
      return;
    }
    res.status(200).json(staffView(booking));
  } catch (error) {
    reportError(error);
    res.status(500).json({ message: BOOKING_GET_ERROR });
  }
};

/** Staff move a booking between pending, confirmed and cancelled. */
export const updateBookingStatusHandler: EndpointHandler<
  EndpointAuthType.JWT
> = async (
  req: EndpointRequestType[EndpointAuthType.JWT],
  res: Response
): Promise<void> => {
  const reference = referenceOf(req.params.reference);
  const { status } = req.body;
  const { user } = req;

  try {
    const booking = await reload(reference);
    if (!booking) {
      res.status(404).json({ message: BOOKING_NOT_FOUND });
      return;
    }
    // Cancelling releases the place, so it is the end of the line.
    if (booking.status === 'cancelled' && status !== 'cancelled') {
      res.status(409).json({ message: BOOKING_STATUS_FINAL });
      return;
    }

    const previous = booking.status;
    if (previous !== status) {
      await withTransaction(async (transaction) => {
        await booking.update({ status }, { transaction });
        await Audit.create(
          {
            entityType: 'Booking',
            entityId: booking.id,
            action: 'UPDATE',
            previousData: { status: previous },
            newData: { status },
            performedBy: user?.id
          },
          { transaction }
        );
      });
    }

    res.status(200).json(staffView(booking));
  } catch (error) {
    reportError(error);
    res.status(500).json({ message: BOOKING_UPDATE_ERROR });
  }
};
