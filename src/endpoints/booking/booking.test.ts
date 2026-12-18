import { expect } from 'chai';
import sinon from 'sinon';
import { createMockRequest, createMockResponse } from 'backend-test-tools';
import { Booking } from 'db/models';
import { bookings, CatalogueError, priceBooking } from 'catalogue';
import {
  createBookingHandler,
  getBookingHandler,
  updateBookingStatusHandler
} from './booking.handler';
import {
  BOOKING_NOT_FOUND,
  BOOKING_STATUS_FINAL,
  MAX_PAGE_SIZE
} from './booking.const';
import {
  createBookingValidator,
  listBookingsValidator,
  updateBookingStatusValidator
} from './booking.validator';

const price = (id: string): number =>
  bookings.find((item) => item.id === id)?.price ?? 0;

describe('Booking Endpoints', () => {
  describe('Catalogue pricing', () => {
    it('sells exactly the three bookings the temple offers', () => {
      expect(bookings.map((item) => item.id)).to.deep.equal([
        'brahma',
        'special',
        'general'
      ]);
      expect(bookings.map((item) => item.price)).to.deep.equal([
        1501, 1001, 101
      ]);
    });

    it('charges the catalogue amount for one devotee', () => {
      expect(priceBooking({ ticket: 'brahma' }).total).to.equal(
        price('brahma') * 100
      );
      expect(priceBooking({ ticket: 'general' }).total).to.equal(10100);
    });

    it('charges per devotee and adds the donation once', () => {
      const result = priceBooking({
        ticket: 'special',
        people: 3,
        donation: 50100
      });
      expect(result.perPerson).to.equal(price('special'));
      expect(result.total).to.equal(price('special') * 100 * 3 + 50100);
    });

    it('ignores any price the caller sends', () => {
      const forged = {
        ticket: 'general',
        people: 2,
        total: 1,
        price: 1
      } as never;
      expect(priceBooking(forged).total).to.equal(20200);
    });

    it('never prices a booking at nothing', () => {
      for (const ticket of bookings) {
        expect(priceBooking({ ticket: ticket.id }).total).to.be.greaterThan(0);
      }
    });

    it('refuses a ticket that is no longer sold', () => {
      for (const retired of [
        'free',
        'vip',
        'morning',
        'abhishekam',
        'evening',
        'queue-101',
        'normal'
      ]) {
        expect(() => priceBooking({ ticket: retired })).to.throw(
          CatalogueError
        );
      }
    });

    it('refuses an unknown ticket', () => {
      expect(() => priceBooking({ ticket: 'does-not-exist' })).to.throw(
        CatalogueError
      );
      expect(() => priceBooking({ ticket: '' })).to.throw(CatalogueError);
    });

    it('refuses a party size outside the allowed range', () => {
      for (const people of [0, -1, 1.5, 21, Number.MAX_SAFE_INTEGER]) {
        expect(() => priceBooking({ ticket: 'general', people })).to.throw(
          CatalogueError
        );
      }
    });

    it('refuses a donation that is negative, fractional or too large', () => {
      for (const donation of [-1, 0.5, 50, 100000000]) {
        expect(() => priceBooking({ ticket: 'general', donation })).to.throw(
          CatalogueError
        );
      }
    });
  });

  describe('Booking Validators', () => {
    it('limits the party size and the page size', () => {
      expect(createBookingValidator.people?.isInt).to.exist;
      expect(listBookingsValidator.pageSize?.isInt).to.exist;
      expect(MAX_PAGE_SIZE).to.equal(100);
    });

    it('requires a name, an email and a phone number', () => {
      expect(createBookingValidator.name?.exists).to.exist;
      expect(createBookingValidator.email?.isEmail).to.exist;
      expect(createBookingValidator.phone?.matches).to.exist;
    });

    it('checks the booking reference is a UUID before a lookup', () => {
      expect(updateBookingStatusValidator.reference?.isUUID).to.exist;
      expect(updateBookingStatusValidator.reference?.in).to.equal('params');
    });
  });

  describe('Booking Handlers', () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let res: any;

    beforeEach(() => {
      res = createMockResponse();
    });

    afterEach(() => {
      sinon.restore();
    });

    it('refuses an unpriceable booking with 400 and never writes', async () => {
      const create = sinon.stub(Booking, 'create');
      const req = createMockRequest({
        body: {
          ticket: 'abhishekam',
          name: 'Devotee',
          email: 'devotee@example.org',
          phone: '+919812345678'
        }
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      }) as any;

      await createBookingHandler(req, res);

      expect(res.status).to.have.been.calledWith(400);
      expect(create).to.not.have.been.called;
    });

    it('answers 404 for a reference that is not on file', async () => {
      sinon.stub(Booking, 'findOne').resolves(null);
      const req = createMockRequest({
        params: { reference: '11111111-1111-1111-1111-111111111111' }
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      }) as any;

      await getBookingHandler(req, res);

      expect(res.status).to.have.been.calledWith(404);
      expect(res.json).to.have.been.calledWithMatch({
        message: BOOKING_NOT_FOUND
      });
    });

    it('will not revive a cancelled booking', async () => {
      sinon.stub(Booking, 'findOne').resolves({
        id: 1,
        status: 'cancelled'
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      } as any);
      const req = createMockRequest({
        params: { reference: '11111111-1111-1111-1111-111111111111' },
        body: { status: 'confirmed' }
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      }) as any;

      await updateBookingStatusHandler(req, res);

      expect(res.status).to.have.been.calledWith(409);
      expect(res.json).to.have.been.calledWithMatch({
        message: BOOKING_STATUS_FINAL
      });
    });
  });
});
