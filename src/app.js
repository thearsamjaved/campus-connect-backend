import express from 'express';
import helmet from 'helmet';
import { requireRole } from './auth.js';
import { authRoutes } from './routes/auth.js';
import { studentRoutes } from './routes/student.js';
import { adminRoutes } from './routes/admin.js';

export const API_PREFIX = '/api';
const HEALTH_TIMEOUT_MS = 3000;

export function createApp(deps) {
  const app = express();
  app.use(helmet());
  app.use(express.json({ limit: '20kb' }));

  const api = express.Router();
  // For uptime monitors: 200 when the API can reach its database, 503 when it cannot.
  api.get('/health', async (req, res) => {
    let timer;
    try {
      await Promise.race([
        deps.db.raw('select 1'),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timed out')), HEALTH_TIMEOUT_MS); }),
      ]);
      res.json({ status: 'ok', database: 'ok' });
    } catch (err) {
      console.error('Health check failed:', err.message);
      res.status(503).json({ status: 'error', database: 'unavailable' });
    } finally {
      clearTimeout(timer);
    }
  });
  api.use(authRoutes(deps));
  api.use('/me', requireRole('student', deps), studentRoutes(deps));
  api.use('/students', requireRole('admin', deps), adminRoutes(deps));
  app.use(API_PREFIX, api);

  app.use((req, res) => res.status(404).json({ error: 'Not found.' }));
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    const status = err.status >= 400 && err.status < 500 ? err.status : 500;
    if (status === 500) console.error(err);
    res.status(status).json({ error: status === 500 ? 'Something went wrong on the server.' : 'The request could not be read.' });
  });
  return app;
}
