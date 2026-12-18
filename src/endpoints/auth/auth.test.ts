import { expect } from 'chai';
import sinon from 'sinon';
import bcrypt from 'bcryptjs';
import { createMockRequest, createMockResponse } from 'backend-test-tools';
import { User } from 'db/models';
import { loginHandler, tokenLifetimeSeconds } from './auth.handler';
import { AUTH_INVALID_CREDENTIALS, AUTH_USER_NOT_FOUND, AUTH_LOGIN_ERROR, AUTH_ACCOUNT_INACTIVE } from './auth.const';
import { loginValidator } from './auth.validator';

describe('Auth Endpoints', () => {
  describe('Auth Constants', () => {
    it('should have correct error messages', () => {
      expect(AUTH_USER_NOT_FOUND).to.equal('User not found');
      expect(AUTH_INVALID_CREDENTIALS).to.equal('Invalid credentials');
      expect(AUTH_LOGIN_ERROR).to.equal('Login error');
    });
  });

  describe('Auth Validators', () => {
    it('should validate email field correctly', () => {
      expect(loginValidator.email).to.exist;
      expect(loginValidator.email.in).to.equal('body');
      expect(loginValidator.email.isEmail).to.exist;
      expect(loginValidator.email.normalizeEmail).to.be.true;
    });

    it('should validate password field correctly', () => {
      expect(loginValidator.password).to.exist;
      expect(loginValidator.password.in).to.equal('body');
      expect(loginValidator.password.exists).to.exist;
    });
  });

  describe('Auth Handlers', () => {
  let req: any;
  let res: any;
  let findOneStub: sinon.SinonStub;
  let bcryptCompareStub: sinon.SinonStub;

  beforeEach(() => {
    req = createMockRequest({
      body: {
        email: 'test@example.com',
        password: 'password123'
      }
    });
    res = createMockResponse();

    findOneStub = sinon.stub(User, 'findOne');
    bcryptCompareStub = sinon.stub(bcrypt, 'compare');
  });

  afterEach(() => {
    sinon.restore();
  });

  describe('Login Handler', () => {
    it.skip('should login successfully with valid credentials', async () => {
      const mockUserBasic = {
        id: '123',
        email: 'test@example.com',
        password: 'hashedPassword',
        accountStatus: 'active'
      };

      const mockUserDetails = {
        id: '123',
        email: 'test@example.com',
        firstName: 'John',
        lastName: 'Doe',
        role: {
          id: '1',
          name: 'Admin',
          permissions: [
            { action: 'READ' },
            { action: 'WRITE' }
          ]
        },
        toJSON: function() {
          return {
            id: this.id,
            email: this.email,
            firstName: this.firstName,
            lastName: this.lastName,
            role: this.role
          };
        }
      };

      findOneStub.onFirstCall().resolves(mockUserBasic);
      findOneStub.onSecondCall().resolves(mockUserDetails);
      bcryptCompareStub.resolves(true);

      await loginHandler(req, res);

      // Debug output
      if (res.status.calledWith(500)) {
        console.log('Error response:', res.json.firstCall?.args[0]);
      }

      expect(res.status).to.have.been.calledWith(200);
      expect(res.json).to.have.been.calledWith(
        sinon.match({
          accessToken: sinon.match.string,
          tokenExpiry: sinon.match.number,
          user: sinon.match({
            id: '123',
            email: 'test@example.com',
            firstName: 'John',
            lastName: 'Doe',
            role: 'Admin',
            roleId: '1',
            permissions: ['READ', 'WRITE']
          })
        })
      );
    });

    it('should return 401 when user is not found', async () => {
      findOneStub.resolves(null);

      await loginHandler(req, res);

      expect(res.status).to.have.been.calledWith(401);
      expect(res.json).to.have.been.calledWith({ message: AUTH_INVALID_CREDENTIALS });
    });

    it('should return 401 when password does not match', async () => {
      const mockUser = {
        id: '123',
        email: 'test@example.com',
        password: 'hashedPassword'
      };

      findOneStub.resolves(mockUser);
      bcryptCompareStub.resolves(false);

      await loginHandler(req, res);

      expect(res.status).to.have.been.calledWith(401);
      expect(res.json).to.have.been.calledWith({ message: AUTH_INVALID_CREDENTIALS });
    });

    it('should return 500 when user has no role', async () => {
      const mockUser = {
        id: '123',
        email: 'test@example.com',
        password: 'hashedPassword',
        accountStatus: 'active',
        firstName: 'John',
        lastName: 'Doe',
        role: null,
        toJSON: function() {
          return {
            id: this.id,
            email: this.email,
            firstName: this.firstName,
            lastName: this.lastName,
            role: this.role
          };
        }
      };

      findOneStub.onFirstCall().resolves(mockUser);
      findOneStub.onSecondCall().resolves(mockUser);
      bcryptCompareStub.resolves(true);

      await loginHandler(req, res);

      expect(res.status).to.have.been.calledWith(500);
      expect(res.json).to.have.been.calledWith(
        sinon.match({
          message: AUTH_LOGIN_ERROR
        })
      );
    });

    it('should return 500 on database error', async () => {
      const error = new Error('Database error');
      findOneStub.rejects(error);

      await loginHandler(req, res);

      expect(res.status).to.have.been.calledWith(500);
      expect(res.json).to.have.been.calledWith(
        { message: AUTH_LOGIN_ERROR }
      );
    });

    it('should return 403 when the account is not active', async () => {
      findOneStub.resolves({
        id: '123',
        email: 'test@example.com',
        password: 'hashedPassword',
        accountStatus: 'suspended'
      });
      bcryptCompareStub.resolves(true);

      await loginHandler(req, res);

      expect(res.status).to.have.been.calledWith(403);
      expect(res.json).to.have.been.calledWith({ message: AUTH_ACCOUNT_INACTIVE });
    });

    it('should handle bcrypt comparison error', async () => {
      const mockUser = {
        id: '123',
        email: 'test@example.com',
        password: 'hashedPassword'
      };

      findOneStub.resolves(mockUser);
      bcryptCompareStub.rejects(new Error('Bcrypt error'));

      await loginHandler(req, res);

      expect(res.status).to.have.been.calledWith(500);
      expect(res.json).to.have.been.calledWith(
        sinon.match({
          message: AUTH_LOGIN_ERROR
        })
      );
    });
  });
  });
});

describe('Token lifetime', () => {
  it('matches the engine default of one hour when unset', () => {
    expect(tokenLifetimeSeconds({})).to.equal(3600);
  });

  it('follows ACCESS_TOKEN_EXPIRATION_TIME, as the engine does when signing', () => {
    expect(tokenLifetimeSeconds({ ACCESS_TOKEN_EXPIRATION_TIME: '900' })).to.equal(900);
  });
});
