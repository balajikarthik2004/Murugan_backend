// Must stay first: turns DATABASE_URL into the SQL_* settings the engine reads on import.
import 'db/useDatabaseUrl';
import bcrypt from 'bcryptjs';
import { sequelize } from 'node-server-engine';
import * as models from 'db/models';
import { Role, User } from 'db';
import { checkPassword } from 'db/passwordPolicy';
import { applyDatabaseTls } from 'db/databaseTls';

/**
 * Creates — or resets the password of — the administrator named by
 * ADMIN_EMAIL and ADMIN_PASSWORD.
 *
 * The seed migration only creates that account the first time it runs, and a
 * migration never runs twice. This script can be run whenever: to bootstrap the
 * first admin after the database is already migrated, or to reset a forgotten
 * password. Run it with `npm run create-admin`.
 */
async function main(): Promise<void> {
  const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD;

  if (!email || !password) {
    throw new Error(
      'Set ADMIN_EMAIL and ADMIN_PASSWORD in .env before running this script'
    );
  }
  const policy = checkPassword(password);
  if (!policy.ok) {
    throw new Error(`ADMIN_PASSWORD rejected: ${policy.reason}`);
  }

  applyDatabaseTls();
  await sequelize.init();
  sequelize.addModels(
    Object.values(models).filter(
      (value): value is (typeof models)[keyof typeof models] =>
        typeof value === 'function'
    )
  );

  const role = await Role.findOne({
    where: { name: 'admin' },
    order: [['id', 'ASC']]
  });
  if (!role) {
    throw new Error(
      'No admin role found. Run the migrations first (RUN_DB_MIGRATION=true).'
    );
  }

  const hashed = await bcrypt.hash(password, 10);
  const existing = await User.findOne({ where: { email } });

  if (existing) {
    await existing.update({
      password: hashed,
      roleId: role.id,
      accountStatus: 'active'
    });
    console.log(`Updated the password for ${email} and ensured it is active.`);
  } else {
    await User.create({
      firstName: 'Admin',
      lastName: 'Admin',
      email,
      password: hashed,
      roleId: role.id,
      accountStatus: 'active'
    });
    console.log(`Created the administrator ${email}.`);
  }
}

main()
  .then(() => process.exit(0))
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
