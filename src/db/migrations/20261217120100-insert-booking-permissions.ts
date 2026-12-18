import { QueryInterface, QueryTypes, Transaction, Op } from 'sequelize';

interface Row {
  id: number;
}

const BOOKING_PERMISSIONS = [
  {
    action: 'GetBooking',
    description: 'View festival bookings and their pujas',
    groupName: 'Bookings'
  },
  {
    action: 'UpdateBooking',
    description: 'Change the status of a festival booking',
    groupName: 'Bookings'
  }
];

const ACTIONS = BOOKING_PERMISSIONS.map((permission) => permission.action);

function withTimestamps<T extends object>(
  rows: Array<T>
): Array<T & { createdAt: Date; updatedAt: Date }> {
  const now = new Date();
  return rows.map((row) => ({ ...row, createdAt: now, updatedAt: now }));
}

/**
 * Adds the booking permissions and grants them to the admin role.
 *
 * One transaction, and every insert checks what is already there, so running
 * this twice changes nothing. Identifiers are quoted through Sequelize because
 * Postgres folds bare names to lower case while MySQL expects backticks.
 */
export async function up(queryInterface: QueryInterface): Promise<void> {
  await queryInterface.sequelize.transaction(
    async (transaction: Transaction) => {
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

      const existing = await select<{ action: string }>(
        `SELECT ${q('action')} FROM ${q('Permissions')} WHERE ${q('action')} IN (:actions)`,
        { actions: ACTIONS }
      );
      const already = new Set(existing.map((row) => row.action));
      const missing = BOOKING_PERMISSIONS.filter(
        (permission) => !already.has(permission.action)
      );
      if (missing.length) {
        await queryInterface.bulkInsert('Permissions', withTimestamps(missing), {
          transaction
        });
      }

      const [admin] = await select<Row>(
        `SELECT ${q('id')} FROM ${q('Roles')} WHERE ${q('name')} = 'admin' ORDER BY ${q('id')}`
      );
      if (!admin) return;
      const adminId = admin.id;

      const permissions = await select<Row>(
        `SELECT ${q('id')} FROM ${q('Permissions')} WHERE ${q('action')} IN (:actions)`,
        { actions: ACTIONS }
      );
      const granted = await select<{ permissionId: number }>(
        `SELECT ${q('permissionId')} FROM ${q('RolePermissions')} WHERE ${q('roleId')} = :roleId`,
        { roleId: adminId }
      );
      const has = new Set(granted.map((row) => String(row.permissionId)));

      const rows = permissions
        .filter((permission) => !has.has(String(permission.id)))
        .map((permission) => ({
          roleId: adminId,
          permissionId: permission.id
        }));
      if (rows.length) {
        await queryInterface.bulkInsert(
          'RolePermissions',
          withTimestamps(rows),
          { transaction }
        );
      }
    }
  );
}

export async function down(queryInterface: QueryInterface): Promise<void> {
  const q = (name: string) => queryInterface.quoteIdentifier(name);
  const rows = (await queryInterface.sequelize.query(
    `SELECT ${q('id')} FROM ${q('Permissions')} WHERE ${q('action')} IN (:actions)`,
    { type: QueryTypes.SELECT, replacements: { actions: ACTIONS } }
  )) as unknown as Row[];

  if (rows.length) {
    await queryInterface.bulkDelete('RolePermissions', {
      permissionId: { [Op.in]: rows.map((row) => row.id) }
    });
  }
  await queryInterface.bulkDelete('Permissions', {
    action: { [Op.in]: ACTIONS }
  });
}
