import { QueryInterface, DataTypes } from 'sequelize';

/**
 * The catalogue now sells Brahma Muhurtham, Homam Participation + Special
 * Darshan and Special Darshan. General Darshan is no longer sold.
 *
 * Two things a booking did not need before:
 *
 * - `priceUnit` — Brahma Muhurtham is one family ticket (up to four devotees)
 *   at one price, not a price per devotee. Written by `POST /bookings`, read by
 *   the admin portal's Bookings screen to show `₹x / ticket` instead of
 *   `₹x × people`. Existing rows were all priced per devotee, so they default
 *   to `person`.
 * - `slot` — Brahma Muhurtham is booked for the 4–6 AM Vishwaroopa slot or for
 *   any time. Written by `POST /bookings`, read by the devotee's receipt and the
 *   admin portal. Null for a booking that has no slots, and for older rows.
 *
 * Existing bookings are left as they are, including any General Darshan ones:
 * their name and price were copied onto the row when they were made.
 */
export async function up(queryInterface: QueryInterface): Promise<void> {
  await queryInterface.addColumn('Bookings', 'priceUnit', {
    type: DataTypes.STRING(10),
    allowNull: false,
    defaultValue: 'person'
  });
  await queryInterface.addColumn('Bookings', 'slot', {
    type: DataTypes.STRING(20),
    allowNull: true
  });
}

export async function down(queryInterface: QueryInterface): Promise<void> {
  await queryInterface.removeColumn('Bookings', 'slot');
  await queryInterface.removeColumn('Bookings', 'priceUnit');
}
