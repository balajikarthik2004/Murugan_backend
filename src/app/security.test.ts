import express, { type Express } from 'express';
import request from 'supertest';
import { expect } from 'chai';
import { securityHeaders, securityMiddleware } from './security';

/**
 * The limiters read NODE_ENV at request time and switch themselves off under
 * test, so these tests build an app with the limits deliberately re-enabled.
 */
function appWithLimits(build: (app: Express) => void): Express {
  const app = express();
  app.use(express.json());
  build(app);
  app.all(/.*/, (_req, res) => {
    res.status(200).json({ ok: true });
  });
  return app;
}

/** Runs a block with the rate limiter switched back on. */
async function withLimitsOn<T>(work: () => Promise<T>): Promise<T> {
  const previous = process.env.NODE_ENV;
  const disabled = process.env.DISABLE_RATE_LIMIT;
  process.env.NODE_ENV = 'production-like';
  process.env.DISABLE_RATE_LIMIT = 'false';
  try {
    return await work();
  } finally {
    process.env.NODE_ENV = previous;
    if (disabled === undefined) delete process.env.DISABLE_RATE_LIMIT;
    else process.env.DISABLE_RATE_LIMIT = disabled;
  }
}

describe('Security middleware', () => {
  describe('Headers', () => {
    it('refuses to be framed and declares a locked-down policy', async () => {
      const app = appWithLimits((instance) => instance.use(securityHeaders()));
      const response = await request(app).get('/anything');

      expect(response.headers['x-frame-options']).to.equal('SAMEORIGIN');
      expect(response.headers['content-security-policy']).to.contain(
        "frame-ancestors 'none'"
      );
      expect(response.headers['content-security-policy']).to.contain(
        "default-src 'none'"
      );
      expect(response.headers['x-content-type-options']).to.equal('nosniff');
      expect(response.headers['referrer-policy']).to.equal('no-referrer');
    });

    it('does not advertise the server technology', async () => {
      const app = appWithLimits((instance) => instance.use(securityHeaders()));
      const response = await request(app).get('/anything');
      expect(response.headers).to.not.have.property('x-powered-by');
    });
  });

  describe('Rate limits', () => {
    it('does nothing under test, so the suite is not throttled', async () => {
      const app = appWithLimits((instance) => {
        for (const entry of securityMiddleware()) {
          if (typeof entry === 'function') instance.use(entry);
          else instance.use(entry.path, entry.middleware);
        }
      });
      for (let attempt = 0; attempt < 30; attempt += 1) {
        const response = await request(app).post('/auth/login').send({});
        expect(response.status).to.equal(200);
      }
    });

    it('refuses sign-in attempts past the limit, with 429 and a message', async () => {
      await withLimitsOn(async () => {
        const app = appWithLimits((instance) => {
          for (const entry of securityMiddleware()) {
            if (typeof entry === 'function') instance.use(entry);
            else instance.use(entry.path, entry.middleware);
          }
        });

        const statuses: number[] = [];
        for (let attempt = 0; attempt < 13; attempt += 1) {
          const response = await request(app).post('/auth/login').send({});
          statuses.push(response.status);
        }
        expect(statuses.filter((status) => status === 200)).to.have.length(10);
        const refused = statuses.filter((status) => status === 429);
        expect(refused.length).to.be.greaterThan(0);

        const last = await request(app).post('/auth/login').send({});
        expect(last.status).to.equal(429);
        expect(last.body.message).to.contain('Too many sign-in attempts');
      });
    });

    it('does not let the booking limit throttle a devotee polling their receipt', async () => {
      await withLimitsOn(async () => {
        const app = appWithLimits((instance) => {
          for (const entry of securityMiddleware()) {
            if (typeof entry === 'function') instance.use(entry);
            else instance.use(entry.path, entry.middleware);
          }
        });

        // Far more reads than the 20/hour allowed for creating a booking.
        for (let attempt = 0; attempt < 40; attempt += 1) {
          const response = await request(app).get(
            '/public/bookings/11111111-1111-1111-1111-111111111111'
          );
          expect(response.status).to.equal(200);
        }
      });
    });

    it('still caps creating bookings', async () => {
      await withLimitsOn(async () => {
        const app = appWithLimits((instance) => {
          for (const entry of securityMiddleware()) {
            if (typeof entry === 'function') instance.use(entry);
            else instance.use(entry.path, entry.middleware);
          }
        });

        const statuses: number[] = [];
        for (let attempt = 0; attempt < 24; attempt += 1) {
          const response = await request(app).post('/public/bookings').send({});
          statuses.push(response.status);
        }
        expect(statuses.filter((status) => status === 200)).to.have.length(20);
        expect(
          statuses.filter((status) => status === 429).length
        ).to.be.greaterThan(0);
      });
    });

    it('lets Razorpay webhooks past the per-devotee read budget', async () => {
      await withLimitsOn(async () => {
        const app = appWithLimits((instance) => {
          for (const entry of securityMiddleware()) {
            if (typeof entry === 'function') instance.use(entry);
            else instance.use(entry.path, entry.middleware);
          }
        });

        // More than the 240 reads a devotee gets, from one address, the way
        // Razorpay's handful of senders deliver a busy morning's events.
        for (let attempt = 0; attempt < 260; attempt += 1) {
          const response = await request(app)
            .post('/public/payments/razorpay/webhook')
            .send({});
          expect(response.status).to.equal(200);
        }
      });
    });

    it('still caps the webhook at its own limit', async () => {
      await withLimitsOn(async () => {
        const app = appWithLimits((instance) => {
          for (const entry of securityMiddleware()) {
            if (typeof entry === 'function') instance.use(entry);
            else instance.use(entry.path, entry.middleware);
          }
        });

        const statuses: number[] = [];
        for (let attempt = 0; attempt < 305; attempt += 1) {
          const response = await request(app)
            .post('/public/payments/razorpay/webhook')
            .send({});
          statuses.push(response.status);
        }
        expect(statuses.filter((status) => status === 200)).to.have.length(300);
        expect(
          statuses.filter((status) => status === 429).length
        ).to.be.greaterThan(0);
      });
    });

    it('still caps ordinary public reads', async () => {
      await withLimitsOn(async () => {
        const app = appWithLimits((instance) => {
          for (const entry of securityMiddleware()) {
            if (typeof entry === 'function') instance.use(entry);
            else instance.use(entry.path, entry.middleware);
          }
        });

        const statuses: number[] = [];
        for (let attempt = 0; attempt < 245; attempt += 1) {
          const response = await request(app).get(
            '/public/bookings/11111111-1111-1111-1111-111111111111'
          );
          statuses.push(response.status);
        }
        expect(statuses.filter((status) => status === 200)).to.have.length(240);
        expect(
          statuses.filter((status) => status === 429).length
        ).to.be.greaterThan(0);
      });
    });

    it('ignores a forged forwarded header unless TRUST_PROXY says otherwise', async () => {
      await withLimitsOn(async () => {
        const previous = process.env.TRUST_PROXY;
        process.env.TRUST_PROXY = 'false';
        try {
          const app = appWithLimits((instance) => {
            for (const entry of securityMiddleware()) {
              if (typeof entry === 'function') instance.use(entry);
              else instance.use(entry.path, entry.middleware);
            }
          });

          // A different claimed address each time must NOT buy a fresh budget.
          const statuses: number[] = [];
          for (let attempt = 0; attempt < 13; attempt += 1) {
            const response = await request(app)
              .post('/auth/login')
              .set('X-Forwarded-For', `10.0.0.${attempt}`)
              .send({});
            statuses.push(response.status);
          }
          expect(
            statuses.filter((status) => status === 429).length
          ).to.be.greaterThan(0);
        } finally {
          if (previous === undefined) delete process.env.TRUST_PROXY;
          else process.env.TRUST_PROXY = previous;
        }
      });
    });

    it('counts each devotee separately when TRUST_PROXY is on', async () => {
      await withLimitsOn(async () => {
        const previous = process.env.TRUST_PROXY;
        process.env.TRUST_PROXY = 'true';
        try {
          const app = appWithLimits((instance) => {
            for (const entry of securityMiddleware()) {
              if (typeof entry === 'function') instance.use(entry);
              else instance.use(entry.path, entry.middleware);
            }
          });

          // Ten attempts each from two addresses: both stay inside the limit.
          for (const address of ['203.0.113.7', '203.0.113.8']) {
            for (let attempt = 0; attempt < 10; attempt += 1) {
              const response = await request(app)
                .post('/auth/login')
                .set('X-Forwarded-For', address)
                .send({});
              expect(response.status).to.equal(200);
            }
          }
        } finally {
          if (previous === undefined) delete process.env.TRUST_PROXY;
          else process.env.TRUST_PROXY = previous;
        }
      });
    });
  });
});
