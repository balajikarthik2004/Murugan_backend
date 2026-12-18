// Must stay first: turns DATABASE_URL into the SQL_* settings the engine reads on import.
import 'db/useDatabaseUrl';
import {
  reportError,
  reportInfo,
  sequelize,
  runPendingMigrations
} from 'node-server-engine';
import { createServer, productionConfigProblems, useJwksFromEnv } from 'app';
import * as models from 'db/models';
import { applyDatabaseTls } from 'db/databaseTls';

// Handle unhandled promise rejections to prevent crashes from database issues
process.on('unhandledRejection', (reason) => {
  reportError('Unhandled Promise Rejection (process will continue)');
  reportError(reason);
});

// An uncaught exception leaves the process in a state nothing can vouch for:
// a half-finished write, a request never answered, a pool in an unknown state.
// Node's guidance (and OWASP's) is to log it and exit, and let the platform
// start a clean instance, rather than keep serving from that state.
process.on('uncaughtException', (error) => {
  reportError('Uncaught Exception; exiting so a clean instance takes over');
  reportError(error);
  process.exit(1);
});

// Refuse to serve production on settings whose engine default is the insecure
// one. Checked before anything listens, so a bad deploy never takes traffic.
const configProblems = productionConfigProblems();
if (configProblems.length > 0) {
  for (const problem of configProblems)
    reportError(`Refusing to start: ${problem}`);
  process.exit(1);
}

// JWKS given as an environment variable (Render) becomes the file the engine reads.
useJwksFromEnv();

// Start the HTTP server first to pass Cloud Run health checks
createServer()
  .init()
  .then(async () => {
    reportInfo('HTTP server started successfully');

    const shouldInitDb = process.env.RUN_DB_MIGRATION?.toLowerCase() === 'true';

    if (shouldInitDb) {
      reportInfo('Database initialization enabled');
      try {
        // Verified TLS for a remote Postgres (Neon), set before the client exists.
        applyDatabaseTls();
        await sequelize.init();
        // Only the model classes: a constant exported beside them is not a model.
        const modelArray = Object.values(models).filter(
          (value): value is (typeof models)[keyof typeof models] =>
            typeof value === 'function'
        );
        await sequelize.addModels(modelArray);
        reportInfo('Database migration started');
        await runPendingMigrations();
        reportInfo('Database initialized and migrations completed');
      } catch (dbError) {
        reportError('Database initialization failed');
        reportError(dbError);
        // Exit if database is required but failed
        process.exit(1);
      }
    } else {
      reportInfo(
        'Database initialization skipped (RUN_DB_MIGRATION not set to true)'
      );
    }
  })
  .catch((error) => {
    reportError('Failed to start HTTP server');
    reportError(error);
    process.exit(1);
  });
