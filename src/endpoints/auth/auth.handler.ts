import {
  EndpointAuthType,
  EndpointRequestType,
  EndpointHandler,
  generateJwtToken,
  reportError
} from 'node-server-engine';
import bcrypt from 'bcryptjs';
import { Response } from 'express';
import { Permission, Role, User } from 'db';
import {
  AUTH_ACCOUNT_INACTIVE,
  AUTH_INVALID_CREDENTIALS,
  AUTH_LOGIN_ERROR
} from './auth.const';

/**
 * Hash compared against when the user does not exist, so that the response time
 * does not reveal whether an email is registered
 */
const DUMMY_PASSWORD_HASH =
  '$2a$10$rXZGhrRiacdYFizj4MSj4.Utll6bnLO0SZcTm6X4sVFpOWuTWV11i';

/**
 * How long a token lives, in seconds. Read exactly as the engine reads it when
 * it signs the token, so the expiry we tell the dashboard is the one the token
 * actually carries rather than a separate guess of one hour.
 */
export function tokenLifetimeSeconds(
  env: NodeJS.ProcessEnv = process.env
): number {
  return env.ACCESS_TOKEN_EXPIRATION_TIME
    ? parseInt(env.ACCESS_TOKEN_EXPIRATION_TIME, 10)
    : 3600;
}

export const loginHandler: EndpointHandler<EndpointAuthType> = async (
  req: EndpointRequestType[EndpointAuthType],
  res: Response
) => {
  const { email, password } = req.body;
  try {
    const user = await User.findOne({
      where: { email },
      attributes: ['id', 'password', 'accountStatus'],
      raw: true
    });

    // Same response for unknown users and wrong passwords to prevent account enumeration
    const isMatch = await bcrypt.compare(
      password,
      user?.password ?? DUMMY_PASSWORD_HASH
    );
    if (!user || !isMatch) {
      res.status(401).json({ message: AUTH_INVALID_CREDENTIALS });
      return;
    }

    if (user.accountStatus !== 'active') {
      res.status(403).json({ message: AUTH_ACCOUNT_INACTIVE });
      return;
    }

    const userDetails = (
      await User.findOne({
        where: { id: user.id },
        attributes: ['id', 'firstName', 'lastName', 'email'],
        include: [
          {
            model: Role,
            attributes: ['id', 'name'],
            include: [
              {
                model: Permission,
                through: { attributes: [] },
                attributes: ['action']
              }
            ]
          }
        ]
      })
    )?.toJSON();

    // An account with no role cannot be given permissions. Say so in the logs,
    // not to the caller: a 500 carries only the message.
    if (!userDetails || !userDetails.role) {
      reportError(new Error(`User ${user.id} has no role; sign-in refused`));
      res.status(500).json({ message: AUTH_LOGIN_ERROR });
      return;
    }

    // Transform the user object
    const transformedUser = {
      id: userDetails.id,
      firstName: userDetails.firstName,
      lastName: userDetails.lastName,
      email: userDetails.email,
      roleId: userDetails.role.id,
      role: userDetails.role.name,
      permissions: userDetails.role.permissions.map(
        (perm: { action: string }) => perm.action
      )
    };

    const tokenExpiry = Math.floor(Date.now() / 1000) + tokenLifetimeSeconds();
    const accessToken = generateJwtToken(transformedUser);

    // Recorded so the dashboard's "Last login" column means something and a
    // dormant staff account is visible. A failure here must not cost a
    // legitimate user their sign-in, so it is reported and then let go.
    User.update({ lastLogin: new Date() }, { where: { id: user.id } }).catch(
      (updateError) => reportError(updateError)
    );

    res.status(200).json({ accessToken, tokenExpiry, user: transformedUser });
  } catch (error) {
    reportError(error);
    res.status(500).json({ message: AUTH_LOGIN_ERROR });
  }
};
