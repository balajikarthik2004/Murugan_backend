import { Table, Column, Model, DataType, Index } from 'sequelize-typescript';
import { BOOKING_STATUSES, type BookingStatus } from '../bookingStatus';

/**
 * One festival booking: which of the three the devotee chose, how many
 * devotees it covers, and who made it.
 *
 * `id` is internal. `reference` is the UUID the devotee is given and the only
 * handle quoted outside this service, so it is what public lookups match on.
 * Money is stored in paise as an integer — never a float.
 */
@Table
export class Booking extends Model {
  @Index({ name: 'bookings_reference', unique: true })
  @Column({ type: DataType.UUID, allowNull: false, unique: true })
  declare reference: string;

  /** Catalogue id of the booking, e.g. "brahma", "homam", "special". */
  @Column({ type: DataType.STRING(40), allowNull: false })
  declare ticket: string;

  /** Name of the booking when it was made, so a later price change cannot rewrite history. */
  @Column({ type: DataType.STRING(120), allowNull: false })
  declare ticketName: string;

  /** Rupees charged per unit at the time of booking: per devotee, or per family ticket. */
  @Column({ type: DataType.INTEGER, allowNull: false })
  declare ticketPrice: number;

  /**
   * What `ticketPrice` is charged per: `person` (× people) or `ticket` (once for
   * the family). Copied from the catalogue so a later change cannot reprice history.
   */
  @Column({ type: DataType.STRING(10), allowNull: false, defaultValue: 'person' })
  declare priceUnit: 'person' | 'ticket';

  /** Catalogue id of the time slot booked (e.g. "dawn", "anytime"); null when the booking has none. */
  @Column({ type: DataType.STRING(20), allowNull: true })
  declare slot?: string | null;

  @Column({ type: DataType.INTEGER, allowNull: false, defaultValue: 1 })
  declare people: number;

  /** Paise. Zero when the devotee did not donate. */
  @Column({ type: DataType.INTEGER, allowNull: false, defaultValue: 0 })
  declare donation: number;

  /** Paise for the whole booking, donation included. Computed from the catalogue. */
  @Column({ type: DataType.INTEGER, allowNull: false })
  declare total: number;

  @Index({ name: 'bookings_status' })
  @Column({
    type: DataType.ENUM(...BOOKING_STATUSES),
    allowNull: false,
    defaultValue: 'pending'
  })
  declare status: BookingStatus;

  @Column({ type: DataType.STRING(100), allowNull: false })
  declare name: string;

  @Index({ name: 'bookings_email' })
  @Column({ type: DataType.STRING(254), allowNull: false })
  declare email: string;

  @Column({ type: DataType.STRING(20), allowNull: false })
  declare phone: string;

  /**
   * The key the devotee's browser generated for this booking attempt. Unique, so
   * a retry of the same request can never create a second booking.
   */
  @Index({ name: 'bookings_request_key', unique: true })
  @Column({ type: DataType.UUID, allowNull: true, unique: true })
  declare requestKey?: string;

  /**
   * Fingerprint of what was booked. A retry carrying the same request key but
   * different details is refused rather than silently answered with the first one.
   */
  @Column({ type: DataType.STRING(64), allowNull: true })
  declare digest?: string;

  /** The Razorpay order opened for this booking. One order per booking. */
  @Index({ name: 'bookings_order_id', unique: true })
  @Column({ type: DataType.STRING(60), allowNull: true, unique: true })
  declare orderId?: string;

  /** The payment id from the gateway, once a payment has been verified. */
  @Column({ type: DataType.STRING(60), allowNull: true })
  declare paymentId?: string;
}
