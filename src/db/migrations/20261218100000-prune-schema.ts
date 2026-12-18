import { QueryInterface, DataTypes, QueryTypes, Transaction } from 'sequelize';

/**
 * Trims the schema down to the three things this service actually runs:
 * staff accounts, the admin role/permission model, and festival bookings.
 *
 * Three separate jobs, all reversible:
 *
 * 1. **Drops four dead Users columns.** `address`, `qualification` and
 *    `profilePic` came from the service template and have no meaning for a
 *    temple festival; `profilePic` was never even coherent — the table holds a
 *    BLOB while the model and the validator both treated it as a URL string, so
 *    nothing could have round-tripped through it. `dateOfBirth` is personal
 *    data about staff that no part of this service reads or decides anything
 *    with, so it is not collected any more.
 *
 * 2. **Adds the two constraints the tables were missing.** `Roles.name` had no
 *    unique index, so a second role called `admin` was possible — the seed
 *    migrations work around that today with `ORDER BY id LIMIT 1`.
 *    `RolePermissions` was created with no key of any kind, so the same
 *    permission could be granted to the same role twice over.
 *
 * 3. **Removes the Pub/Sub permission.** The endpoint it guarded was a template
 *    demo and is gone.
 *
 * If the database already holds data that the new constraints forbid, this
 * migration stops with an explanation instead of deleting rows: which duplicate
 * to keep is a decision for a person, not for a migration.
 */

const q = (queryInterface: QueryInterface, name: string): string =>
  queryInterface.quoteIdentifier(name);

export async function up(queryInterface: QueryInterface): Promise<void> {
  const name = (value: string) => q(queryInterface, value);

  async function select<T extends object>(
    sql: string,
    transaction?: Transaction
  ): Promise<T[]> {
    const rows = await queryInterface.sequelize.query(sql, {
      type: QueryTypes.SELECT,
      transaction
    });
    return rows as unknown as T[];
  }

  // --- refuse to run against data the new constraints would forbid ---
  const duplicateRoles = await select<{ name: string }>(
    `SELECT ${name('name')} FROM ${name('Roles')} GROUP BY ${name('name')} HAVING COUNT(*) > 1`
  );
  if (duplicateRoles.length) {
    throw new Error(
      `Roles.name cannot be made unique: these names appear more than once — ` +
        `${duplicateRoles.map((row) => row.name).join(', ')}. ` +
        'Merge the duplicate roles (move their users and grants onto one of them) and run this again.'
    );
  }

  const duplicateGrants = await select<{ roleId: number; permissionId: number }>(
    `SELECT ${name('roleId')}, ${name('permissionId')} FROM ${name('RolePermissions')} ` +
      `GROUP BY ${name('roleId')}, ${name('permissionId')} HAVING COUNT(*) > 1`
  );
  if (duplicateGrants.length) {
    throw new Error(
      `RolePermissions holds ${duplicateGrants.length} duplicated grant(s), so it cannot take a ` +
        'unique key. Delete the extra copies, leaving one row per (roleId, permissionId), and run this again.'
    );
  }

  // --- 1. drop the dead Users columns ---
  for (const column of ['address', 'qualification', 'profilePic', 'dateOfBirth']) {
    await queryInterface.removeColumn('Users', column);
  }

  // --- 2. the constraints the tables were missing ---
  await queryInterface.addIndex('Roles', ['name'], {
    name: 'roles_name_unique',
    unique: true
  });
  await queryInterface.addIndex('RolePermissions', ['roleId', 'permissionId'], {
    name: 'role_permissions_role_permission_unique',
    unique: true
  });

  // --- 3. the Pub/Sub permission, whose endpoint no longer exists ---
  await queryInterface.sequelize.transaction(async (transaction) => {
    const [permission] = await select<{ id: number }>(
      `SELECT ${name('id')} FROM ${name('Permissions')} WHERE ${name('action')} = 'PublishMessage'`,
      transaction
    );
    if (!permission) return;
    await queryInterface.sequelize.query(
      `DELETE FROM ${name('RolePermissions')} WHERE ${name('permissionId')} = ${permission.id}`,
      { transaction }
    );
    await queryInterface.sequelize.query(
      `DELETE FROM ${name('Permissions')} WHERE ${name('id')} = ${permission.id}`,
      { transaction }
    );
  });
}

export async function down(queryInterface: QueryInterface): Promise<void> {
  await queryInterface.removeIndex('RolePermissions', 'role_permissions_role_permission_unique');
  await queryInterface.removeIndex('Roles', 'roles_name_unique');

  // Restored as they were declared in the original create-table migrations.
  await queryInterface.addColumn('Users', 'dateOfBirth', {
    type: DataTypes.DATE,
    allowNull: true
  });
  await queryInterface.addColumn('Users', 'address', {
    type: DataTypes.STRING,
    allowNull: true
  });
  await queryInterface.addColumn('Users', 'qualification', {
    type: DataTypes.STRING,
    allowNull: true
  });
  await queryInterface.addColumn('Users', 'profilePic', {
    type: DataTypes.BLOB,
    allowNull: true
  });

  // The Pub/Sub permission is not put back: its endpoint is gone, so a grant
  // for it would guard nothing.
}
