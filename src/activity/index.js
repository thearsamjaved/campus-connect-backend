import { randomUUID } from 'node:crypto';
import { createLocalStore } from './local.js';
import { createCosmosStore } from './cosmos.js';

/**
 * Both stores hold the same JSON documents, partitioned by student email:
 *   { id, email, type, details, timestamp }
 */
export async function createActivityLog(config) {
  const store = config.store === 'cosmos' ? await createCosmosStore(config) : await createLocalStore(config);
  return {
    /** A logging outage must not stop a student from enrolling, so failures are reported, not thrown. */
    async record(email, type, details = {}) {
      try {
        await store.append({ id: randomUUID(), email, type, details, timestamp: new Date().toISOString() });
      } catch (err) {
        console.error(`Could not record ${type} activity:`, err.message);
      }
    },
    list: (email, limit = 100) => store.list(email, limit),
  };
}
