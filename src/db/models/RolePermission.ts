import {
  Table,
  Column,
  Model,
  DataType,
  ForeignKey,
  BelongsTo
} from 'sequelize-typescript';
import { Role } from './Role';
import { Permission } from './Permission';

@Table
export class RolePermission extends Model {
  @ForeignKey(() => Role)
  @Column({ type: DataType.INTEGER, allowNull: false, primaryKey: true })
  declare roleId: number; // Foreign key referencing Role

  @ForeignKey(() => Permission)
  @Column({ type: DataType.INTEGER, allowNull: false, primaryKey: true })
  declare permissionId: number; // Foreign key referencing Permission.id

  @BelongsTo(() => Role)
  declare role: Role;

  @BelongsTo(() => Permission)
  declare permission: Permission;
}
