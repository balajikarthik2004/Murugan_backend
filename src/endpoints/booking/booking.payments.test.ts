import { createHmac, randomUUID } from 'crypto';
import { expect } from 'chai';
import sinon from 'sinon';
import { createMockRequest, createMockResponse } from 'backend-test-tools';
import { Audit, Booking } from 'db/models';
import { setGateway, type Gateway, type RazorpayOrder } from 'payments';
import {
  bookingDigest,
  createBookingHandler,
  getPublicBookingHandler,
  paymentWebhookHandler,
  verifyPaymentHandler
} from './booking.handler';
import {
  BOOKING_DETAILS_CHANGED,
  BOOKING_NOT_FOUND,
  PAYMENT_INVALID,
  PAYMENT_UNVERIFIED,
  PAYMENTS_UNAVAILABLE
} from './booking.const';

const KEY_ID = 'rzp_test_abc123';
const KEY_SECRET = 'secret-for-tests-only';
const REFERENCE = '11111111-1111-1111-1111-111111111111';

/** A booking row as the handlers use it: just enough of the model to stand in. */
function bookingRow(over: Record<string, unknown> = {}) {
  const row = {
    id: 1,
    reference: REFERENCE,
    ticket: 'brahma',
    ticketName: 'Brahma Muhurtham',
    ticketPrice: 1501,
    people: 1,
    donation: 0,
    total: 150100,
    status: 'pending',
    name: 'Devotee',
    email: 'devotee@example.org',
    phone: '+919812345678',
    requestKey: randomUUID(),
    digest: undefined as string | undefined,
    orderId: undefined as string | undefined,
    paymentId: undefined as string | undefined,
    createdAt: new Date(),
    update: async (values: Record<string, unknown>) => {
      Object.assign(row, values);
      return row;
    },
    reload: async () => row,
    ...over
  };
  return row;
}

const order = (over: Partial<RazorpayOrder> = {}): RazorpayOrder => ({
  id: 'order_ABC123',
  amount: 150100,
  amount_paid: 0,
  currency: 'INR',
  receipt: REFERENCE,
  status: 'created',
  ...over
});

/** A gateway that answers from memory, recording what it was asked to do. */
function fakeGateway(over: Partial<Gateway> = {}): Gateway & {
  created: number[];
} {
  const created: number[] = [];
  const client = {
    keyId: KEY_ID,
    created,
    async createOrder(amount: number, reference: string) {
      created.push(amount);
      return order({ amount, receipt: reference });
    },
    async fetchOrder() {
      return order();
    },
    async findOrderByReference() {
      return null;
    },
    verifyPaymentSignature(orderId: string, paymentId: string, signature: string) {
      const expected = createHmac('sha256', KEY_SECRET)
        .update(`${orderId}|${paymentId}`)
        .digest('hex');
      return expected === signature;
    },
    verifyWebhookSignature() {
      return true;
    },
    ...over
  };
  return client as Gateway & { created: number[] };
}

const signPayment = (orderId: string, paymentId: string, secret = KEY_SECRET) =>
  createHmac('sha256', secret).update(`${orderId}|${paymentId}`).digest('hex');

const validBody = (over: Record<string, unknown> = {}) => ({
  requestKey: randomUUID(),
  ticket: 'brahma',
  people: 1,
  donation: 0,
  name: 'Devotee',
  email: 'devotee@example.org',
  phone: '+919812345678',
  ...over
});


/**
 * Stands in for the two lookups the create handler makes.
 *
 * It asks for the booking by request key first, then re-reads it by reference
 * once the write is done, so the stub answers on the shape of the `where`.
 */
function stubLookups({
  byKey = null,
  row
}: {
  byKey?: unknown;
  row: Record<string, unknown>;
}) {
  const findOne = sinon
    .stub(Booking, 'findOne')
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    .callsFake((async (options?: any) => {
      const where = (options?.where ?? {}) as Record<string, unknown>;
      return 'requestKey' in where ? byKey : row;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    }) as any);
  const create = sinon
    .stub(Booking, 'create')
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    .callsFake((async (values?: any) => {
      Object.assign(row, values ?? {});
      return row;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    }) as any);
  return { findOne, create };
}

/** The digest the handler will compute for a given request body. */
function digestFor(body: Record<string, unknown>): string {
  return bookingDigest({
    ticket: body.ticket as string,
    people: (body.people as number) ?? 1,
    donation: (body.donation as number) ?? 0,
    name: body.name as string,
    email: body.email as string,
    phone: body.phone as string,
    total: 150100,
    // Brahma Muhurtham is always booked for a slot; dawn when none is sent.
    slot: body.ticket === 'brahma' ? ((body.slot as string) ?? 'dawn') : null
  });
}

describe('Booking payments', () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let res: any;

  beforeEach(() => {
    res = createMockResponse();
    // Writes that belong to a table the in-memory database does not have.
    sinon.stub(Audit, 'create').resolves({} as never);
  });

  afterEach(() => {
    sinon.restore();
    setGateway(undefined);
  });

  describe('Creating a booking', () => {
    it('opens an order for every booking, because none of the three is free', async () => {
      for (const [ticket, amount] of [
        ['brahma', 150100],
        ['homam', 200000],
        ['special', 10000]
      ] as const) {
        const client = fakeGateway();
        setGateway(client);
        const row = bookingRow({ ticket, total: amount, status: 'pending' });
        const lookups = stubLookups({ row });

        const req = createMockRequest({
          body: validBody({ ticket })
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
        }) as any;
        await createBookingHandler(req, res);

        expect(client.created).to.deep.equal([amount]);
        const [body] = res.json.lastCall.args;
        expect(body.status).to.equal('pending');
        expect(body.total).to.equal(amount);

        lookups.findOne.restore();
        lookups.create.restore();
      }
    });

    it('prices from the catalogue and opens an order for exactly that amount', async () => {
      const client = fakeGateway();
      setGateway(client);
      const row = bookingRow();
      stubLookups({ row });
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      sinon.stub(Booking, 'update').callsFake((async (values: any) => {
        Object.assign(row, values);
        return [1];
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      }) as any);

      // A forged total in the body must be ignored entirely.
      const req = createMockRequest({
        body: validBody({ total: 1, ticketPrice: 1 })
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      }) as any;
      await createBookingHandler(req, res);

      expect(res.status).to.have.been.calledWith(201);
      expect(client.created).to.deep.equal([150100]);
      const [body] = res.json.firstCall.args;
      expect(body.total).to.equal(150100);
      expect(body.order).to.deep.equal({ id: 'order_ABC123', key: KEY_ID });
    });

    it('never puts the key secret in the response', async () => {
      setGateway(fakeGateway());
      const row = bookingRow();
      stubLookups({ row });
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      sinon.stub(Booking, 'update').callsFake((async (values: any) => {
        Object.assign(row, values);
        return [1];
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      }) as any);

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await createBookingHandler(createMockRequest({ body: validBody() }) as any, res);
      expect(JSON.stringify(res.json.firstCall.args[0])).to.not.contain(
        KEY_SECRET
      );
    });

    it('refuses a payable booking when no gateway is configured, and writes nothing', async () => {
      setGateway(null);
      const create = sinon.stub(Booking, 'create');

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await createBookingHandler(createMockRequest({ body: validBody() }) as any, res);

      expect(res.status).to.have.been.calledWith(503);
      expect(res.json).to.have.been.calledWithMatch({
        message: PAYMENTS_UNAVAILABLE
      });
      expect(create).to.not.have.been.called;
    });

    it('returns the first booking when the same request key is retried', async () => {
      const client = fakeGateway();
      setGateway(client);
      const key = randomUUID();
      // Already on file, carrying the digest the handler will compute below.
      const first = bookingRow({
        requestKey: key,
        orderId: 'order_ABC123',
        digest: digestFor(validBody({ requestKey: key }))
      });
      stubLookups({ byKey: first, row: first });
      sinon.stub(Booking, 'update').resolves([1] as never);

      const req = createMockRequest({
        body: validBody({ requestKey: key })
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      }) as any;
      await createBookingHandler(req, res);

      // 200, not 201: nothing new was created.
      expect(res.status).to.have.been.calledWith(200);
      expect(res.json.firstCall.args[0].reference).to.equal(REFERENCE);
    });

    it('refuses a request key reused for a different basket', async () => {
      setGateway(fakeGateway());
      const existing = bookingRow({ digest: 'a-digest-from-another-basket' });
      stubLookups({ byKey: existing, row: existing });

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await createBookingHandler(createMockRequest({ body: validBody() }) as any, res);

      expect(res.status).to.have.been.calledWith(409);
      expect(res.json).to.have.been.calledWithMatch({
        message: BOOKING_DETAILS_CHANGED
      });
    });

    it('adopts an order opened before a connection failure instead of opening a second', async () => {
      const client = fakeGateway({
        async findOrderByReference() {
          return order({ id: 'order_EARLIER' });
        }
      });
      setGateway(client);
      const body = validBody();
      const row = bookingRow({ digest: digestFor(body) });
      stubLookups({ byKey: row, row });
      const update = sinon.stub(Booking, 'update').resolves([1] as never);

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await createBookingHandler(createMockRequest({ body }) as any, res);

      expect(client.created).to.deep.equal([]);
      expect(update.firstCall.args[0]).to.deep.equal({
        orderId: 'order_EARLIER'
      });
      // Claimed only while no order is stored, so a racing instance cannot be overwritten.
      expect(update.firstCall.args[1]).to.deep.include({
        where: { id: 1, orderId: null }
      });
    });

    it('refuses a booking the catalogue cannot price, before any write', async () => {
      setGateway(fakeGateway());
      const create = sinon.stub(Booking, 'create');
      const req = createMockRequest({
        // A puja that used to be sold as an add-on, and no longer is.
        body: validBody({ ticket: 'abhishekam' })
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      }) as any;

      await createBookingHandler(req, res);

      expect(res.status).to.have.been.calledWith(400);
      expect(create).to.not.have.been.called;
    });
  });

  describe('Reading a receipt', () => {
    it('leaves out the devotee contact details', async () => {
      setGateway(fakeGateway());
      sinon.stub(Booking, 'findOne').resolves(
        bookingRow({ status: 'confirmed' }) as never
      );

      const req = createMockRequest({
        params: { reference: REFERENCE }
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      }) as any;
      await getPublicBookingHandler(req, res);

      const [body] = res.json.firstCall.args;
      expect(body.reference).to.equal(REFERENCE);
      expect(body).to.not.have.property('name');
      expect(body).to.not.have.property('email');
      expect(body).to.not.have.property('phone');
    });

    it('confirms a pending booking once Razorpay reports the order paid', async () => {
      setGateway(
        fakeGateway({
          async fetchOrder() {
            return order({ status: 'paid', amount_paid: 150100 });
          }
        })
      );
      const row = bookingRow({ orderId: 'order_ABC123' });
      sinon.stub(Booking, 'findOne').resolves(row as never);

      const req = createMockRequest({
        params: { reference: REFERENCE }
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      }) as any;
      await getPublicBookingHandler(req, res);

      expect(row.status).to.equal('confirmed');
      expect(res.status).to.have.been.calledWith(200);
    });

    it('leaves a booking pending when the order is paid for the wrong amount', async () => {
      setGateway(
        fakeGateway({
          async fetchOrder() {
            return order({ status: 'paid', amount_paid: 100 });
          }
        })
      );
      const row = bookingRow({ orderId: 'order_ABC123' });
      sinon.stub(Booking, 'findOne').resolves(row as never);

      const req = createMockRequest({
        params: { reference: REFERENCE }
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      }) as any;
      await getPublicBookingHandler(req, res);

      expect(row.status).to.equal('pending');
    });

    it('keeps the receipt readable when the gateway is down', async () => {
      setGateway(
        fakeGateway({
          async fetchOrder() {
            const { GatewayError } = await import('payments');
            throw new GatewayError('Payment checkout is temporarily unavailable.');
          }
        })
      );
      const row = bookingRow({ orderId: 'order_ABC123' });
      sinon.stub(Booking, 'findOne').resolves(row as never);

      const req = createMockRequest({
        params: { reference: REFERENCE }
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      }) as any;
      await getPublicBookingHandler(req, res);

      expect(res.status).to.have.been.calledWith(200);
      expect(row.status).to.equal('pending');
    });

    it('answers 404 for a reference that is not on file', async () => {
      sinon.stub(Booking, 'findOne').resolves(null);
      const req = createMockRequest({
        params: { reference: REFERENCE }
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      }) as any;

      await getPublicBookingHandler(req, res);

      expect(res.status).to.have.been.calledWith(404);
      expect(res.json).to.have.been.calledWithMatch({
        message: BOOKING_NOT_FOUND
      });
    });
  });

  describe('Verifying a payment callback', () => {
    const callbackFor = (row: { orderId?: string }, secret = KEY_SECRET) => ({
      razorpay_order_id: row.orderId,
      razorpay_payment_id: 'pay_XYZ789',
      razorpay_signature: signPayment(row.orderId!, 'pay_XYZ789', secret)
    });

    it('records the payment and confirms the booking from the order, not the callback', async () => {
      setGateway(
        fakeGateway({
          async fetchOrder() {
            return order({ status: 'paid', amount_paid: 150100 });
          }
        })
      );
      const row = bookingRow({ orderId: 'order_ABC123' });
      sinon.stub(Booking, 'findOne').resolves(row as never);

      const req = createMockRequest({
        params: { reference: REFERENCE },
        body: callbackFor(row)
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      }) as any;
      await verifyPaymentHandler(req, res);

      expect(res.status).to.have.been.calledWith(200);
      expect(row.paymentId).to.equal('pay_XYZ789');
      expect(row.status).to.equal('confirmed');
    });

    it('does NOT confirm when the signature is valid but the order is unpaid', async () => {
      setGateway(fakeGateway()); // fetchOrder answers status "created"
      const row = bookingRow({ orderId: 'order_ABC123' });
      sinon.stub(Booking, 'findOne').resolves(row as never);

      const req = createMockRequest({
        params: { reference: REFERENCE },
        body: callbackFor(row)
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      }) as any;
      await verifyPaymentHandler(req, res);

      expect(row.status).to.equal('pending');
    });

    it('rejects a signature made with the wrong secret', async () => {
      setGateway(fakeGateway());
      const row = bookingRow({ orderId: 'order_ABC123' });
      sinon.stub(Booking, 'findOne').resolves(row as never);

      const req = createMockRequest({
        params: { reference: REFERENCE },
        body: callbackFor(row, 'not-our-secret')
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      }) as any;
      await verifyPaymentHandler(req, res);

      expect(res.status).to.have.been.calledWith(401);
      expect(res.json).to.have.been.calledWithMatch({
        message: PAYMENT_UNVERIFIED
      });
      expect(row.status).to.equal('pending');
    });

    it("refuses a callback naming another booking's order", async () => {
      setGateway(fakeGateway());
      const row = bookingRow({ orderId: 'order_ABC123' });
      sinon.stub(Booking, 'findOne').resolves(row as never);

      const req = createMockRequest({
        params: { reference: REFERENCE },
        body: {
          razorpay_order_id: 'order_SOMEONEELSE',
          razorpay_payment_id: 'pay_XYZ789',
          razorpay_signature: signPayment('order_SOMEONEELSE', 'pay_XYZ789')
        }
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      }) as any;
      await verifyPaymentHandler(req, res);

      expect(res.status).to.have.been.calledWith(400);
      expect(res.json).to.have.been.calledWithMatch({
        message: PAYMENT_INVALID
      });
    });

    it('answers 404 for a booking that does not exist', async () => {
      setGateway(fakeGateway());
      sinon.stub(Booking, 'findOne').resolves(null);

      const req = createMockRequest({
        params: { reference: REFERENCE },
        body: {
          razorpay_order_id: 'order_ABC123',
          razorpay_payment_id: 'pay_XYZ789',
          razorpay_signature: signPayment('order_ABC123', 'pay_XYZ789')
        }
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      }) as any;
      await verifyPaymentHandler(req, res);

      expect(res.status).to.have.been.calledWith(404);
    });
  });

  describe('Webhook', () => {
    const paidEvent = {
      event: 'order.paid',
      payload: { order: { entity: { id: 'order_ABC123', receipt: REFERENCE } } }
    };

    it('confirms from the API, not from the body it was sent', async () => {
      let asked = false;
      setGateway(
        fakeGateway({
          async fetchOrder() {
            asked = true;
            return order({ status: 'paid', amount_paid: 150100 });
          }
        })
      );
      const row = bookingRow({ orderId: 'order_ABC123' });
      sinon.stub(Booking, 'findOne').resolves(row as never);

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await paymentWebhookHandler(createMockRequest({ body: paidEvent }) as any, res);

      expect(asked).to.equal(true);
      expect(row.status).to.equal('confirmed');
      expect(res.status).to.have.been.calledWith(200);
    });

    it('ignores a forged "paid" body when the API says the order is unpaid', async () => {
      setGateway(fakeGateway()); // fetchOrder answers status "created"
      const row = bookingRow({ orderId: 'order_ABC123' });
      sinon.stub(Booking, 'findOne').resolves(row as never);

      const forged = {
        event: 'order.paid',
        payload: {
          order: {
            entity: {
              id: 'order_ABC123',
              receipt: REFERENCE,
              status: 'paid',
              amount_paid: 150100
            }
          }
        }
      };
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await paymentWebhookHandler(createMockRequest({ body: forged }) as any, res);

      expect(row.status).to.equal('pending');
      expect(res.status).to.have.been.calledWith(200);
    });

    it('acknowledges an event it does not handle without looking anything up', async () => {
      setGateway(fakeGateway());
      const findOne = sinon.stub(Booking, 'findOne');

      const req = createMockRequest({
        body: { event: 'payment.failed', payload: {} }
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      }) as any;
      await paymentWebhookHandler(req, res);

      expect(findOne).to.not.have.been.called;
      expect(res.status).to.have.been.calledWith(200);
    });

    it('acknowledges an unknown reference rather than retrying forever', async () => {
      setGateway(fakeGateway());
      sinon.stub(Booking, 'findOne').resolves(null);

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await paymentWebhookHandler(createMockRequest({ body: paidEvent }) as any, res);

      expect(res.status).to.have.been.calledWith(200);
    });

    it('acknowledges even when the lookup itself fails', async () => {
      setGateway(fakeGateway());
      sinon.stub(Booking, 'findOne').rejects(new Error('database is down'));

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await paymentWebhookHandler(createMockRequest({ body: paidEvent }) as any, res);

      expect(res.status).to.have.been.calledWith(200);
    });
  });

  describe('A cancelled booking', () => {
    it('is never revived by a payment, and the payment is recorded', async () => {
      setGateway(
        fakeGateway({
          async fetchOrder() {
            return order({ status: 'paid', amount_paid: 150100 });
          }
        })
      );
      const row = bookingRow({ status: 'cancelled', orderId: 'order_ABC123' });
      sinon.stub(Booking, 'findOne').resolves(row as never);

      const req = createMockRequest({
        params: { reference: REFERENCE }
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      }) as any;
      await getPublicBookingHandler(req, res);

      expect(row.status).to.equal('cancelled');
      // No refund is promised anywhere, so the record is the whole response:
      // the office needs to see that money arrived against a cancelled booking.
      expect(Audit.create).to.have.been.calledWithMatch({
        entityType: 'Booking',
        action: 'UPDATE',
        newData: {
          status: 'cancelled',
          note: 'Payment received against a cancelled booking; it stays cancelled'
        }
      });
    });
  });
});
