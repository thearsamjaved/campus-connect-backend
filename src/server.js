import { loadConfig } from './config.js';
import { createDb, setupDb, waitForDb } from './db.js';
import { createActivityLog } from './activity/index.js';
import { createStorage } from './storage.js';
import { createApp } from './app.js';

try {
  const config = await loadConfig();
  const db = createDb(config.db);
  await waitForDb(db);
  await setupDb(db, config.admin);
  const activity = await createActivityLog(config.activity);

  const server = createApp({ db, activity, storage: createStorage(config.uploads), config }).listen(config.port, config.host, (err) => {
    if (err) {
      console.error('Backend failed to start:', err.message);
      process.exit(1);
    }
    console.log(`Backend on http://${config.host}:${config.port}/api (database: ${config.db.type}, activity: ${config.activity.store})`);
  });
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, () => {
      server.close(() => db.destroy().then(() => process.exit(0)));
      server.closeIdleConnections();
    });
  }
} catch (err) {
  console.error('Backend failed to start:', err.message);
  process.exit(1);
}
