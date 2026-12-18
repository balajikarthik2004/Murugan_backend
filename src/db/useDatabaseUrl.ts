// Imported first by every entry point, before node-server-engine, whose
// database settings are read from SQL_* at import time.
import { expandDatabaseUrl } from './databaseUrl';

expandDatabaseUrl();
