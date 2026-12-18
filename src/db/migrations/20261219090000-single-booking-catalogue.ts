import { QueryInterface, DataTypes } from 'sequelize';

/**
 * The temple now sells three bookings and nothing else: Brahma Muhurtham,
 * Special Darshan and General Darshan. A booking is one of them times the
 * number of devotees, plus an optional donation.
 *
 * That removes the idea a booking was built on until now — an entry ticket with
 * any number of pujas added on top — and with it the `BookingPujas` table.
 *
 * Every existing booking is deleted first, by the temple's instruction. The old
 * rows name tickets (`free`, `special`, `vip`) and pujas that are no longer
 * sold, and the catalogue no longer carries an entry that would let the admin
 * portal or a devotee's receipt resolve them.
 *
 * `down()` rebuilds the table exactly as `20261217120000-create-booking-tables`
 * created it. It cannot bring the deleted bookings back; nothing can.
 */
export async function up(queryInterface: QueryInterface): Promise<void> {
  // Children first: BookingPujas holds the foreign key.
  await queryInterface.bulkDelete('BookingPujas', {});
  await queryInterface.bulkDelete('Bookings', {});

  await queryInterface.dropTable('BookingPujas');
}

export async function down(queryInterface: QueryInterface): Promise<void> {
  const dialect = (process.env.SQL_TYPE ?? 'postgres').toLowerCase();

  await queryInterface.createTable('BookingPujas', {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    bookingId: {
      type: DataTypes.INTEGER,
      allowNull: false,
      references: { model: 'Bookings', key: 'id' },
      onDelete: 'CASCADE'
    },
    puja: { type: DataTypes.STRING(40), allowNull: false },
    name: { type: DataTypes.STRING(120), allowNull: false },
    price: { type: DataTypes.INTEGER, allowNull: false },
    createdAt: { type: DataTypes.DATE, allowNull: false },
    updatedAt: { type: DataTypes.DATE, allowNull: false }
  });

  await queryInterface.addIndex('BookingPujas', ['bookingId', 'puja'], {
    name: 'booking_pujas_unique',
    unique: true
  });

  if (dialect === 'mysql') {
    await queryInterface.sequelize.query(`
      ALTER TABLE BookingPujas
      MODIFY createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL,
      MODIFY updatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP NOT NULL;
    `);
  } else if (dialect === 'postgres') {
    await queryInterface.sequelize.query(`
      ALTER TABLE "BookingPujas"
      ALTER COLUMN "createdAt" SET DEFAULT NOW(),
      ALTER COLUMN "updatedAt" SET DEFAULT NOW();
    `);
  } else if (dialect === 'mssql') {
    await queryInterface.sequelize.query(`
      ALTER TABLE BookingPujas ADD CONSTRAINT DF_BookingPujas_createdAt DEFAULT GETDATE() FOR createdAt;
    `);
    await queryInterface.sequelize.query(`
      ALTER TABLE BookingPujas ADD CONSTRAINT DF_BookingPujas_updatedAt DEFAULT GETDATE() FOR updatedAt;
    `);
  } else if (dialect === 'sqlite') {
    // SQLite (local development and tests): timestamps are set by the application
  } else {
    throw new Error('Unsupported SQL dialect');
  }
}
