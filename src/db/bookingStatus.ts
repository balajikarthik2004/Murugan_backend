/**
 * Where a booking stands. Only a paid or free booking counts as confirmed.
 *
 * Kept out of `db/models` on purpose: `src/index.ts` registers every export of
 * that barrel as a Sequelize model, so a plain constant declared beside the
 * model would be handed to `addModels` and break startup.
 */
export const BOOKING_STATUSES = ['pending', 'confirmed', 'cancelled'] as const;

export type BookingStatus = (typeof BOOKING_STATUSES)[number];
