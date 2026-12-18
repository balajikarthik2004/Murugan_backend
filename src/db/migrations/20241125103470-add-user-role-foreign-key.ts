import { QueryInterface } from 'sequelize';

const CONSTRAINT = 'users_role_id_fkey';

/**
 * Links Users.roleId to Roles.id.
 *
 * The Users table is created by an earlier migration than Roles, and umzug runs
 * migrations in filename order, so the constraint cannot be declared with the
 * column — the referenced table does not exist yet at that point. It is added
 * here instead, once both tables are in place.
 */
export async function up(queryInterface: QueryInterface): Promise<void> {
  await queryInterface.addConstraint('Users', {
    name: CONSTRAINT,
    type: 'foreign key',
    fields: ['roleId'],
    references: { table: 'Roles', field: 'id' },
    onUpdate: 'CASCADE',
    onDelete: 'RESTRICT'
  });
}

export async function down(queryInterface: QueryInterface): Promise<void> {
  await queryInterface.removeConstraint('Users', CONSTRAINT);
}
