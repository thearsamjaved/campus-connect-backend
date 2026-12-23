// Runs on throwaway SQLite + local activity files by default. Set DB_* / ACTIVITY_STORE / COSMOS_*
// to run the same tests against SQL Server, Azure SQL, or Cosmos DB.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { applyKeyVault, buildConfig } from '../src/config.js';
import { createDb, setupDb } from '../src/db.js';
import { createActivityLog } from '../src/activity/index.js';
import { createApp } from '../src/app.js';
import { campusNow, recentClasses } from '../src/classes.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'campusconnect-'));
const external = process.env.TEST_EXTERNAL === '1';
const env = {
  DB_TYPE: 'sqlite', DB_URL: dir, DB_NAME: 'test', ACTIVITY_STORE: 'local', ACTIVITY_FILE: path.join(dir, 'activity.jsonl'),
  ...(external ? process.env : {}),
  JWT_SECRET: 'x'.repeat(32), ADMIN_EMAIL: 'admin@test.local', ADMIN_PASSWORD: 'admin-password',
};
const config = buildConfig(env);
const email = `ada+${Date.now()}@example.com`;
let db, server, base, student, admin;
const stored = { temp: [], queue: [] };
const storage = {
  putTemp: async (...args) => { stored.temp.push(args); },
  enqueue: async (message) => { stored.queue.push(message); },
  readPhoto: async (url) => Buffer.from(url),
};

const call = async (method, url, { token, body } = {}) => {
  const res = await fetch(base + url, {
    method,
    headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) },
    body: body && JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};

before(async () => {
  db = createDb(config.db);
  await setupDb(db, config.admin);
  await setupDb(db, config.admin); // restarting must be harmless
  const activity = await createActivityLog(config.activity);
  server = createApp({ db, activity, storage, config }).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api`;
});
after(async () => {
  server?.close();
  await db?.destroy();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('register validates input and rejects duplicates', async () => {
  const good = { name: 'Ada', email: email.toUpperCase(), password: 'correct-horse' };
  assert.equal((await call('POST', '/register', { body: { ...good, email: 'nope' } })).status, 400);
  assert.equal((await call('POST', '/register', { body: { ...good, password: 'short' } })).status, 400);
  assert.equal((await call('POST', '/register', { body: { ...good, email: { a: 1 } } })).status, 400);
  const res = await call('POST', '/register', { body: good });
  assert.equal(res.status, 201);
  assert.equal(res.body.user.email, email);
  assert.equal((await call('POST', '/register', { body: good })).status, 409);
});

test('login for students and admin', async () => {
  assert.equal((await call('POST', '/login', { body: { email, password: 'wrong' } })).status, 401);
  student = (await call('POST', '/login', { body: { email, password: 'correct-horse' } })).body.token;
  admin = (await call('POST', '/admin/login', { body: { email: 'admin@test.local', password: 'admin-password' } })).body.token;
  assert.ok(student && admin);
  assert.equal((await call('POST', '/admin/login', { body: { email, password: 'correct-horse' } })).status, 401);
});

test('roles are enforced', async () => {
  assert.equal((await call('GET', '/students')).status, 401);
  assert.equal((await call('GET', '/students', { token: student })).status, 403);
  assert.equal((await call('GET', `/students/${email}`, { token: student })).status, 403);
  assert.equal((await call('GET', '/me/courses', { token: admin })).status, 403);
  assert.equal((await call('GET', '/me/courses', { token: 'junk' })).status, 401);
});

test('enrol, schedule, attend, drop', async () => {
  const courses = (await call('GET', '/me/courses', { token: student })).body;
  assert.equal(courses.length, 6);
  assert.ok(courses.every((c) => c.sessions.length === 2 && !c.enrolled));
  const { id } = courses[0];
  assert.equal((await call('PUT', '/me/courses/999999/enrollment', { token: student })).status, 404);
  for (let i = 0; i < 2; i++) assert.equal((await call('PUT', `/me/courses/${id}/enrollment`, { token: student })).status, 204);

  const schedule = (await call('GET', '/me/schedule', { token: student })).body;
  assert.equal(schedule.length, 2);
  assert.match(schedule[0].startTime, /^\d\d:\d\d$/);

  const { open } = (await call('GET', '/me/attendance', { token: student })).body;
  assert.ok(open.length >= 1);
  const pick = { sessionId: open[0].sessionId, classDate: open[0].classDate };
  assert.equal((await call('POST', '/me/attendance', { token: student, body: { ...pick, classDate: '2020-01-01' } })).status, 400);
  assert.equal((await call('POST', '/me/attendance', { token: student, body: pick })).status, 201);
  assert.equal((await call('POST', '/me/attendance', { token: student, body: pick })).status, 409);

  assert.equal((await call('DELETE', `/me/courses/${id}/enrollment`, { token: student })).status, 204);
  const later = (await call('GET', '/me/attendance', { token: student })).body;
  assert.equal(later.attended.length, 1, 'history survives dropping the course');
  assert.equal(later.open.length, 0);
});

test('photo upload checks the file, queues it, and serves the linked result', async () => {
  const send = async (bytes) => {
    const body = new FormData();
    body.append('photo', new Blob([bytes], { type: 'image/png' }), 'me.png');
    return fetch(`${base}/me/photo`, { method: 'POST', headers: { authorization: `Bearer ${student}` }, body });
  };
  assert.equal((await send(Buffer.from('<svg onload=alert(1)>'))).status, 400);
  assert.equal((await send(Buffer.alloc(11 * 1024 * 1024))).status, 413);
  assert.equal(stored.temp.length, 0);
  assert.equal((await call('GET', '/me/photo', { token: student })).status, 404);

  assert.equal((await send(Buffer.from('89504e470d0a1a0a00', 'hex'))).status, 202);
  const [message] = stored.queue;
  assert.equal(stored.temp[0][0], message.blobName);
  assert.equal((await call('GET', '/me/profile', { token: student })).body.photoStatus, 'processing');

  await db('students').where({ id: message.studentId, photo_upload_id: message.uploadId }).update({ photo_url: 'the-url', photo_status: 'ready' });
  const auth = (token) => ({ headers: { authorization: `Bearer ${token}` } });
  assert.equal(await (await fetch(`${base}/me/photo`, auth(student))).text(), 'the-url');
  assert.equal(await (await fetch(`${base}/students/${encodeURIComponent(email)}/photo`, auth(admin))).text(), 'the-url');
  assert.equal((await fetch(`${base}/students/${encodeURIComponent(email)}/photo`, auth(student))).status, 403);
});

test('admin sees students and their activity, newest first', async () => {
  const list = (await call('GET', '/students', { token: admin })).body;
  const row = list.find((s) => s.email === email);
  assert.equal(Number(row.attendedCount), 1);
  assert.ok(!JSON.stringify(list).includes('hash'));
  for (const url of [`/students/${encodeURIComponent(email)}`, `/students/email/${email}`]) {
    const { status, body } = await call('GET', url, { token: admin });
    assert.equal(status, 200);
    assert.deepEqual(body.activity.map((a) => a.type),
      ['PHOTO_UPLOADED', 'COURSE_DROPPED', 'CLASS_ATTENDED', 'COURSE_ENROLLED', 'LOGIN', 'LOGIN_FAILED', 'REGISTERED']);
  }
  assert.equal((await call('GET', '/students/nobody@example.com', { token: admin })).status, 404);
});

test('repeated failed logins are blocked per account', async () => {
  const body = { email: 'victim@example.com', password: 'guess' };
  const codes = [];
  for (let i = 0; i < 11; i++) codes.push((await call('POST', '/login', { body })).status);
  assert.deepEqual([codes[9], codes[10]], [401, 429]);
  assert.equal((await call('POST', '/login', { body: { email, password: 'correct-horse' } })).status, 200);
});

test('health is 200 when the database answers, 503 when it fails or hangs', async () => {
  assert.deepEqual(await call('GET', '/health'), { status: 200, body: { status: 'ok', database: 'ok' } });
  for (const raw of [async () => { throw new Error('down'); }, () => new Promise(() => {})]) {
    const broken = createApp({ db: { raw }, config }).listen(0, '127.0.0.1');
    await new Promise((r) => broken.once('listening', r));
    const res = await fetch(`http://127.0.0.1:${broken.address().port}/api/health`);
    assert.equal(res.status, 503);
    assert.deepEqual(await res.json(), { status: 'error', database: 'unavailable' });
    broken.close();
  }
});

test('malformed JSON is a 400', async () => {
  const res = await fetch(`${base}/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{' });
  assert.equal(res.status, 400);
});

test('changing the admin settings replaces the admin', async () => {
  await setupDb(db, { email: 'new@test.local', password: 'another-password' });
  assert.equal((await call('GET', '/students', { token: admin })).status, 401);
  assert.equal((await call('POST', '/admin/login', { body: { email: 'new@test.local', password: 'another-password' } })).status, 200);
});

test('only classes that have started are open', () => {
  const sessions = [{ sessionId: 1, dayOfWeek: 3, startTime: '09:00' }];
  assert.equal(recentClasses(sessions, { date: '2026-12-23', time: '08:59' }).length, 0);
  assert.equal(recentClasses(sessions, { date: '2026-12-23', time: '09:00' })[0].classDate, '2026-12-23');
  assert.deepEqual(campusNow('Asia/Tokyo', new Date('2026-12-23T20:05:00Z')), { date: '2026-12-24', time: '05:05' });
});

test('Key Vault overrides env, and missing secrets fall back', async () => {
  const client = { getSecret: async (name) => {
    if (name === 'DB-PASSWORD') return { value: 'from-vault' };
    throw Object.assign(new Error('missing'), { statusCode: 404 });
  } };
  const merged = await applyKeyVault({ DB_PASSWORD: 'env', DB_USER: 'env-user' }, client);
  assert.deepEqual([merged.DB_PASSWORD, merged.DB_USER], ['from-vault', 'env-user']);
  await assert.rejects(applyKeyVault({}, { getSecret: async () => { throw new Error('denied'); } }));
});
