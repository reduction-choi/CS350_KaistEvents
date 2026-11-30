/** Creates all tables in the database at DATABASE_URL (idempotent). */
import { closePool, migrate } from '../db/pool.js';

migrate()
  .then(() => console.log('Database schema is up to date.'))
  .catch((error) => {
    console.error(`Schema setup failed: ${error.message}`);
    process.exitCode = 1;
  })
  .finally(() => closePool());
