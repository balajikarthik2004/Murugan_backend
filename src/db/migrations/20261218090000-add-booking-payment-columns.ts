import { QueryInterface, DataTypes } from 'sequelize';

/**
 * Payment and idempotency columns for bookings.
 *
 * `requestKey` is what makes creating a booking safe to retry: the browser sends
 * the same key for the same attempt, the unique index refuses a second row, and
 * `digest` catches a key reused for different details. `orderId` is the Razorpay
 * order opened for the booking — unique, so one booking can never end up with
 * two orders open against it.
 *
 * All three are nullable: a free booking never opens an order, and rows created
 * before this migration have none of them.
 */
export async function up(queryInterface: QueryInterface): Promise<void> {
  await queryInterface.addColumn('Bookings', 'requestKey', {
    type: DataTypes.UUID,
    allowNull: true
  });
  await queryInterface.addColumn('Bookings', 'digest', {
    type: DataTypes.STRING(64),
    allowNull: true
  });
  await queryInterface.addColumn('Bookings', 'orderId', {
    type: DataTypes.STRING(60),
    allowNull: true
  });

  // Unique, not merely indexed: these are what stop a double booking and a
  // second payment order, so the database has to be the thing enforcing it.
  await queryInterface.addIndex('Bookings', ['requestKey'], {
    name: 'bookings_request_key',
    unique: true
  });
  await queryInterface.addIndex('Bookings', ['orderId'], {
    name: 'bookings_order_id',
    unique: true
  });
}

export async function down(queryInterface: QueryInterface): Promise<void> {
  await queryInterface.removeIndex('Bookings', 'bookings_order_id');
  await queryInterface.removeIndex('Bookings', 'bookings_request_key');
  await queryInterface.removeColumn('Bookings', 'orderId');
  await queryInterface.removeColumn('Bookings', 'digest');
  await queryInterface.removeColumn('Bookings', 'requestKey');
}
