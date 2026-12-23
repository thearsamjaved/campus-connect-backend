import fs from 'node:fs';
import path from 'node:path';
import knex from 'knex';
import bcrypt from 'bcryptjs';
import { COURSES } from './courses.js';

export function createDb({ type, url, name, user, password, trustServerCertificate }) {
  if (type === 'sqlite') {
    fs.mkdirSync(url, { recursive: true });
    return knex({
      client: 'better-sqlite3',
      connection: { filename: path.join(url, `${name}.sqlite`) },
      useNullAsDefault: true,
    });
  }
  // Accept the forms Azure shows: "host", "host:1433", "tcp:host,1433"
  const [server, port] = url.replace(/^(tcp:|\w+:\/\/)/, '').replace(/\/$/, '').split(/[:,]/);
  return knex({
    client: 'mssql',
    connection: {
      server, user, password,
      port: Number(port || 1433),
      database: name,
      options: { encrypt: true, trustServerCertificate, connectTimeout: 30_000 },
    },
    pool: { min: 0, max: 10 },
  });
}

/** Paused serverless Azure SQL databases refuse connections for up to a minute while they resume. */
export async function waitForDb(db, attempts = 8) {
  for (let i = 1; ; i++) {
    try {
      return await db.raw('select 1');
    } catch (err) {
      if (i >= attempts || err.code === 'ELOGIN') throw err;
      console.warn(`Database not ready (${err.message}); retry ${i}/${attempts - 1}`);
      await new Promise((r) => setTimeout(r, 10_000));
    }
  }
}

// Dates and times are ISO strings so both databases store and return identical values.
const TABLES = {
  students: (t) => {
    t.increments('id');
    t.string('name', 100).notNullable();
    t.string('email', 254).notNullable().unique();
    t.string('password_hash', 100).notNullable();
    t.string('created_at', 30).notNullable();
  },
  admins: (t) => {
    t.increments('id');
    t.string('email', 254).notNullable().unique();
    t.string('password_hash', 100).notNullable();
  },
  courses: (t) => {
    t.increments('id');
    t.string('code', 20).notNullable().unique();
    t.string('title', 150).notNullable();
    t.string('instructor', 100).notNullable();
    t.string('room', 50).notNullable();
    t.integer('credits').notNullable();
  },
  course_sessions: (t) => {
    t.increments('id');
    t.integer('course_id').unsigned().notNullable().references('courses.id');
    t.integer('day_of_week').notNullable(); // 0 = Sunday
    t.string('start_time', 5).notNullable();
    t.string('end_time', 5).notNullable();
  },
  enrollments: (t) => {
    t.increments('id');
    t.integer('student_id').unsigned().notNullable().references('students.id');
    t.integer('course_id').unsigned().notNullable().references('courses.id');
    t.string('created_at', 30).notNullable();
    t.unique(['student_id', 'course_id']);
  },
  attendance: (t) => {
    t.increments('id');
    t.integer('student_id').unsigned().notNullable().references('students.id');
    t.integer('session_id').unsigned().notNullable().references('course_sessions.id');
    t.string('class_date', 10).notNullable();
    t.string('created_at', 30).notNullable();
    t.unique(['student_id', 'session_id', 'class_date']);
  },
};

export async function setupDb(db, admin) {
  for (const [name, define] of Object.entries(TABLES)) {
    if (!(await db.schema.hasTable(name))) await db.schema.createTable(name, define);
  }

  // Added after the first release, so existing databases need them too.
  for (const [column, length] of [['photo_url', 1000], ['photo_upload_id', 36], ['photo_status', 10]]) {
    if (!(await db.schema.hasColumn('students', column))) {
      await db.schema.alterTable('students', (t) => { t.string(column, length).nullable(); });
    }
  }

  if (!(await db('courses').first('id'))) {
    await db.transaction(async (trx) => {
      for (const { sessions, ...course } of COURSES) {
        const [{ id }] = await trx('courses').insert(course).returning('id');
        for (const [day_of_week, start_time, end_time] of sessions) {
          await trx('course_sessions').insert({ course_id: id, day_of_week, start_time, end_time });
        }
      }
    });
  }

  // The configured admin is the only admin, so changing the settings and restarting rotates it.
  const current = await db('admins').where({ email: admin.email }).first();
  await db('admins').whereNot({ email: admin.email }).del();
  if (!current) {
    await db('admins').insert({ email: admin.email, password_hash: await bcrypt.hash(admin.password, 10) });
  } else if (!(await bcrypt.compare(admin.password, current.password_hash))) {
    await db('admins').where({ id: current.id }).update({ password_hash: await bcrypt.hash(admin.password, 10) });
  }
}

export const isDuplicate = (err) =>
  err.code === 'SQLITE_CONSTRAINT_UNIQUE' || err.number === 2627 || err.number === 2601;
