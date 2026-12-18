import { QueryInterface, DataTypes } from 'sequelize';

const STATUSES = ['pending', 'confirmed', 'cancelled'];

/**
 * Festival bookings and the pujas added to them.
 *
 * Money is stored in paise as an INTEGER, never a float: ₹1,501 for three
 * devotees is 450300, and no rounding can creep in. A booking's ticket and puja
 * names and prices are copied in at the time of booking, so re-pricing the
 * catalogue later never rewrites what an existing booking was sold for.
 */
export async function up(queryInterface: QueryInterface): Promise<void> {
  const dialect = (process.env.SQL_TYPE ?? 'postgres').toLowerCase();

  await queryInterface.createTable('Bookings', {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    // The handle the devotee is given; the only one quoted outside this service.
    reference: { type: DataTypes.UUID, allowNull: false, unique: true },
    ticket: { type: DataTypes.STRING(40), allowNull: false },
    ticketName: { type: DataTypes.STRING(120), allowNull: false },
    ticketPrice: { type: DataTypes.INTEGER, allowNull: false },
    people: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
    donation: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    total: { type: DataTypes.INTEGER, allowNull: false },
    status: {
      type: DataTypes.ENUM(...STATUSES),
      allowNull: false,
      defaultValue: 'pending'
    },
    name: { type: DataTypes.STRING(100), allowNull: false },
    email: { type: DataTypes.STRING(254), allowNull: false },
    phone: { type: DataTypes.STRING(20), allowNull: false },
    paymentId: { type: DataTypes.STRING(60), allowNull: true },
    createdAt: { type: DataTypes.DATE, allowNull: false },
    updatedAt: { type: DataTypes.DATE, allowNull: false }
  });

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

  // Staff look bookings up by reference, and list them by status and by email.
  await queryInterface.addIndex('Bookings', ['status'], {
    name: 'bookings_status'
  });
  await queryInterface.addIndex('Bookings', ['email'], {
    name: 'bookings_email'
  });
  // One puja may appear only once per booking; a duplicate would double a charge.
  await queryInterface.addIndex('BookingPujas', ['bookingId', 'puja'], {
    name: 'booking_pujas_unique',
    unique: true
  });

  for (const table of ['Bookings', 'BookingPujas']) {
    if (dialect === 'mysql') {
      await queryInterface.sequelize.query(`
        ALTER TABLE ${table}
        MODIFY createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL,
        MODIFY updatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP NOT NULL;
      `);
    } else if (dialect === 'postgres') {
      await queryInterface.sequelize.query(`
        ALTER TABLE "${table}"
        ALTER COLUMN "createdAt" SET DEFAULT NOW(),
        ALTER COLUMN "updatedAt" SET DEFAULT NOW();
      `);
    } else if (dialect === 'mssql') {
      await queryInterface.sequelize.query(`
        ALTER TABLE ${table} ADD CONSTRAINT DF_${table}_createdAt DEFAULT GETDATE() FOR createdAt;
      `);
      await queryInterface.sequelize.query(`
        ALTER TABLE ${table} ADD CONSTRAINT DF_${table}_updatedAt DEFAULT GETDATE() FOR updatedAt;
      `);
    } else if (dialect === 'sqlite') {
      // SQLite (local development and tests): timestamps are set by the application
    } else {
      throw new Error('Unsupported SQL dialect');
    }
  }
}

export async function down(queryInterface: QueryInterface): Promise<void> {
  // Children first: BookingPujas holds the foreign key.
  await queryInterface.dropTable('BookingPujas');
  await queryInterface.dropTable('Bookings');
}
