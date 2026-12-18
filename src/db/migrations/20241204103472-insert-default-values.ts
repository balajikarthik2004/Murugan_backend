import bcrypt from 'bcryptjs';
import { QueryInterface, QueryTypes, Transaction } from 'sequelize';
import { checkPassword } from '../passwordPolicy';

interface Role {
  id: number;
  name: string;
}

interface Permission {
  id: number;
  action: string;
}

const ROLE_PERMISSIONS = [
  { action: 'CreateRole', description: 'Create a new role', groupName: 'Role & Permission' },
  { action: 'CreatePermission', description: 'Create a new permission', groupName: 'Role & Permission' },
  { action: 'UpdateRole', description: 'Update an existing role', groupName: 'Role & Permission' },
  { action: 'UpdatePermission', description: 'Update an existing permission', groupName: 'Role & Permission' },
  { action: 'DeleteRole', description: 'Delete a role', groupName: 'Role & Permission' },
  { action: 'DeletePermission', description: 'Delete a permission', groupName: 'Role & Permission' },
  { action: 'GetRole', description: 'Get details of a role', groupName: 'Role & Permission' },
  { action: 'GetPermission', description: 'Get details of a permission', groupName: 'Role & Permission' },
  { action: 'CreateUser', description: 'Create a new user', groupName: 'User Management' },
  { action: 'GetUser', description: 'Get details of a user', groupName: 'User Management' },
  { action: 'UpdateUser', description: 'Update an existing user', groupName: 'User Management' },
  { action: 'DeleteUser', description: 'Delete an existing user', groupName: 'User Management' }
];

/** Timestamps are set explicitly so the seed works on every dialect (including SQLite) */
function withTimestamps<T extends object>(
  rows: Array<T>
): Array<T & { createdAt: Date; updatedAt: Date }> {
  const now = new Date();
  return rows.map((row) => ({ ...row, createdAt: now, updatedAt: now }));
}

/**
 * Seeds the admin role, the base permissions and the initial administrator.
 *
 * Written to be safe to run twice. Everything happens in one transaction, so a
 * failure leaves the database exactly as it was, and every insert first checks
 * what is already there. Without both of those a half-finished run used to
 * leave rows behind that made every later attempt fail on the unique index
 * over Permissions.action — with the service unable to start at all.
 */
export async function up(queryInterface: QueryInterface): Promise<void> {
  await queryInterface.sequelize.transaction(async (transaction: Transaction) => {
    // Postgres folds unquoted identifiers to lower case, so `FROM Roles` looks
    // for `roles` and fails. Quoting is dialect-specific, so let Sequelize do it.
    const q = (name: string) => queryInterface.quoteIdentifier(name);
    async function select<T extends object>(
      sql: string,
      replacements?: Record<string, unknown>
    ): Promise<T[]> {
      const rows = await queryInterface.sequelize.query(sql, {
        type: QueryTypes.SELECT,
        transaction,
        replacements
      });
      return rows as unknown as T[];
    }

    const adminQuery = `SELECT ${q('id')}, ${q('name')} FROM ${q('Roles')} WHERE ${q('name')} = 'admin' ORDER BY ${q('id')}`;

    // --- the admin role ---
    let adminRole = (await select<Role>(adminQuery))[0];
    if (!adminRole) {
      await queryInterface.bulkInsert(
        'Roles',
        withTimestamps([{ name: 'admin', description: 'Administrator role' }]),
        { transaction }
      );
      adminRole = (await select<Role>(adminQuery))[0];
    }
    if (!adminRole) throw new Error('Could not create the admin role');
    const adminRoleId = adminRole.id;

    // --- the permissions ---
    const existingPermissions = await select<Permission>(
      `SELECT ${q('id')}, ${q('action')} FROM ${q('Permissions')}`
    );
    const known = new Set(existingPermissions.map((row) => row.action));
    const missing = ROLE_PERMISSIONS.filter((row) => !known.has(row.action));
    if (missing.length) {
      await queryInterface.bulkInsert('Permissions', withTimestamps(missing), {
        transaction
      });
    }

    // --- grant every permission to admin ---
    const permissions = await select<Permission>(
      `SELECT ${q('id')}, ${q('action')} FROM ${q('Permissions')}`
    );
    const granted = await select<{ permissionId: number }>(
      `SELECT ${q('permissionId')} FROM ${q('RolePermissions')} WHERE ${q('roleId')} = :roleId`,
      { roleId: adminRoleId }
    );
    const has = new Set(granted.map((row) => String(row.permissionId)));
    const toGrant = permissions
      .filter((permission) => !has.has(String(permission.id)))
      .map((permission) => ({
        roleId: adminRoleId,
        permissionId: permission.id
      }));
    if (toGrant.length) {
      await queryInterface.bulkInsert('RolePermissions', withTimestamps(toGrant), {
        transaction
      });
    }

    // --- the initial administrator, from the environment, never hardcoded ---
    const adminEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();
    const adminPassword = process.env.ADMIN_PASSWORD;
    if (!adminEmail || !adminPassword) {
      console.warn(
        'Skipping the initial admin user: set ADMIN_EMAIL and ADMIN_PASSWORD before running migrations'
      );
      return;
    }
    const policy = checkPassword(adminPassword);
    if (!policy.ok) {
      throw new Error(`ADMIN_PASSWORD rejected: ${policy.reason}`);
    }

    const [existingUser] = await select<{ id: number }>(
      `SELECT ${q('id')} FROM ${q('Users')} WHERE ${q('email')} = :email`,
      { email: adminEmail }
    );
    if (existingUser) return;

    await queryInterface.bulkInsert(
      'Users',
      withTimestamps([
        {
          firstName: 'Admin',
          lastName: 'Admin',
          email: adminEmail,
          password: await bcrypt.hash(adminPassword, 10),
          roleId: adminRoleId,
          accountStatus: 'active'
        }
      ]),
      { transaction }
    );
  });
}

export async function down(_queryInterface: QueryInterface): Promise<void> {
  // Seed data is left in place: removing it would delete real accounts.
}
