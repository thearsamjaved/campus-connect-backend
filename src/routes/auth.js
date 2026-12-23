import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import bcrypt from 'bcryptjs';
import { issueToken } from '../auth.js';
import { isDuplicate } from '../db.js';

const cleanEmail = (value) => (typeof value === 'string' ? value.trim().toLowerCase() : '');
const text = (value) => (typeof value === 'string' ? value : '');
// Compared against when the account does not exist, so both cases take the same time.
const DUMMY_HASH = bcrypt.hashSync('no such account', 10);

export function authRoutes({ db, activity, config }) {
  const router = Router();

  // Keyed by account rather than IP: behind the web app every request arrives from the same address.
  const loginLimit = rateLimit({
    windowMs: 15 * 60_000,
    limit: 10,
    skipSuccessfulRequests: true,
    keyGenerator: (req) => `${req.path.toLowerCase()}|${cleanEmail(req.body?.email)}`,
    message: { error: 'Too many failed attempts. Try again in 15 minutes.' },
  });

  router.post('/register', async (req, res) => {
    const name = text(req.body?.name).trim();
    const email = cleanEmail(req.body?.email);
    const password = text(req.body?.password);

    if (!name || name.length > 100) return res.status(400).json({ error: 'Enter your name (up to 100 characters).' });
    if (email.length > 254 || !/^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(email)) return res.status(400).json({ error: 'Enter a valid email address.' });
    // bcrypt ignores everything past 72 bytes
    if (password.length < 8 || Buffer.byteLength(password) > 72) return res.status(400).json({ error: 'Use a password of 8 to 72 characters.' });

    let id;
    try {
      [{ id }] = await db('students')
        .insert({ name, email, password_hash: await bcrypt.hash(password, 10), created_at: new Date().toISOString() })
        .returning('id');
    } catch (err) {
      if (isDuplicate(err)) return res.status(409).json({ error: 'An account with this email already exists.' });
      throw err;
    }
    await activity.record(email, 'REGISTERED');
    res.status(201).json({ token: issueToken(config.jwtSecret, 'student', id), user: { name, email, role: 'student' } });
  });

  router.post('/login', loginLimit, async (req, res) => {
    const student = await db('students').where({ email: cleanEmail(req.body?.email) }).first();
    const ok = await bcrypt.compare(text(req.body?.password), student?.password_hash ?? DUMMY_HASH);
    if (!student || !ok) {
      if (student) await activity.record(student.email, 'LOGIN_FAILED');
      return res.status(401).json({ error: 'Email or password is incorrect.' });
    }
    await activity.record(student.email, 'LOGIN');
    res.json({
      token: issueToken(config.jwtSecret, 'student', student.id),
      user: { name: student.name, email: student.email, role: 'student' },
    });
  });

  router.post('/admin/login', loginLimit, async (req, res) => {
    const admin = await db('admins').where({ email: cleanEmail(req.body?.email) }).first();
    const ok = await bcrypt.compare(text(req.body?.password), admin?.password_hash ?? DUMMY_HASH);
    if (!admin || !ok) return res.status(401).json({ error: 'Email or password is incorrect.' });
    res.json({ token: issueToken(config.jwtSecret, 'admin', admin.id), user: { name: 'Admin', email: admin.email, role: 'admin' } });
  });

  return router;
}
