import { Meta, ParamSchema, Schema } from 'express-validator';
import { Op } from 'sequelize';
import { Role, User } from 'db';
import { checkPassword } from 'db/passwordPolicy';

const ACCOUNT_STATUSES = ['active', 'suspended', 'inactive'];

const idParam: ParamSchema = {
  in: 'params',
  exists: { errorMessage: 'User id is required' },
  isInt: { options: { min: 1 }, errorMessage: 'User id must be a positive integer' },
  toInt: true
};

const name = (label: string): ParamSchema => ({
  in: 'body',
  exists: { errorMessage: `${label} is required` },
  isString: { errorMessage: `${label} must be a string` },
  trim: true,
  isLength: {
    options: { min: 1, max: 50 },
    errorMessage: `${label} must be between 1 and 50 characters`
  }
});

/** Email must be unique, ignoring the user being updated */
const email: ParamSchema = {
  in: 'body',
  exists: { errorMessage: 'Email is required' },
  isEmail: { errorMessage: 'Email is not valid' },
  normalizeEmail: true,
  custom: {
    options: async (value: string, { req }: Meta) => {
      const currentId = req.params?.id;
      const existing = await User.findOne({
        where: {
          email: value,
          ...(currentId ? { id: { [Op.ne]: currentId } } : {})
        },
        attributes: ['id'],
        raw: true
      });
      if (existing) throw new Error('Email already in use');
    }
  }
};

const phoneNumber: ParamSchema = {
  in: 'body',
  exists: { errorMessage: 'Phone number is required' },
  isString: { errorMessage: 'Phone number must be a string' },
  trim: true,
  matches: {
    options: /^\+?[0-9 ()-]{6,20}$/,
    errorMessage: 'Phone number is not valid'
  }
};

/** The role must exist, so that a bad id is a 400 and not a database error */
const roleId: ParamSchema = {
  in: 'body',
  exists: { errorMessage: 'Role is required' },
  isInt: { options: { min: 1 }, errorMessage: 'Role must be a positive integer' },
  toInt: true,
  custom: {
    options: async (value: number) => {
      const role = await Role.findByPk(value, { attributes: ['id'] });
      if (!role) throw new Error('Role does not exist');
    }
  }
};

export const createUserValidator: Schema = {
  firstName: name('First name'),
  lastName: name('Last name'),
  email,
  phoneNumber,
  password: {
    in: 'body',
    exists: { errorMessage: 'Password is required' },
    // One policy for every account, checked by the same function the seed
    // migration and the create-admin script use.
    custom: {
      options: (value: unknown) => {
        const result = checkPassword(value);
        if (!result.ok) throw new Error(result.reason);
        return true;
      }
    }
  },
  roleId
};

export const updateUserValidator: Schema = {
  id: idParam,
  firstName: name('First name'),
  lastName: name('Last name'),
  email,
  phoneNumber,
  roleId,
  accountStatus: {
    in: 'body',
    exists: { errorMessage: 'Account status is required' },
    isIn: {
      options: [ACCOUNT_STATUSES],
      errorMessage: `Account status must be one of: ${ACCOUNT_STATUSES.join(', ')}`
    }
  }
};

export const getUserValidator: Schema = {
  id: idParam
};

export const deleteUserValidator: Schema = {
  id: idParam
};
