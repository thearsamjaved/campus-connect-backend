import { Router } from 'express';
import { isDuplicate } from '../db.js';
import { photoInfo, sendPhoto, uploadPhoto } from '../photos.js';
import { campusNow, recentClasses } from '../classes.js';

const SESSION_COLUMNS = {
  sessionId: 's.id', dayOfWeek: 's.day_of_week', startTime: 's.start_time', endTime: 's.end_time',
  courseId: 'c.id', code: 'c.code', title: 'c.title', instructor: 'c.instructor', room: 'c.room',
};

export function studentRoutes({ db, activity, storage, config }) {
  const router = Router();

  const schedule = (studentId) => db('enrollments as e')
    .join('courses as c', 'c.id', 'e.course_id')
    .join('course_sessions as s', 's.course_id', 'c.id')
    .where('e.student_id', studentId)
    .select(SESSION_COLUMNS)
    .orderBy([{ column: 's.day_of_week' }, { column: 's.start_time' }]);

  router.get('/profile', (req, res) => res.json({ name: req.user.name, email: req.user.email, ...photoInfo(req.user) }));
  router.post('/photo', uploadPhoto({ db, activity, storage }));
  router.get('/photo', (req, res) => sendPhoto(storage, req.user, res));

  // The full catalogue, with `enrolled` marking the student's own courses.
  router.get('/courses', async (req, res) => {
    const [courses, sessions, mine] = await Promise.all([
      db('courses').select('id', 'code', 'title', 'instructor', 'room', 'credits').orderBy('code'),
      db('course_sessions').orderBy([{ column: 'day_of_week' }, { column: 'start_time' }]),
      db('enrollments').where({ student_id: req.user.id }).pluck('course_id'),
    ]);
    res.json(courses.map((course) => ({
      ...course,
      enrolled: mine.includes(course.id),
      sessions: sessions.filter((s) => s.course_id === course.id)
        .map((s) => ({ dayOfWeek: s.day_of_week, startTime: s.start_time, endTime: s.end_time })),
    })));
  });

  router.param('courseId', async (req, res, next, value) => {
    req.course = /^\d{1,9}$/.test(value) ? await db('courses').where({ id: Number(value) }).first() : null;
    if (!req.course) return res.status(404).json({ error: 'Course not found.' });
    next();
  });

  router.put('/courses/:courseId/enrollment', async (req, res) => {
    const { course, user } = req;
    try {
      await db('enrollments').insert({ student_id: user.id, course_id: course.id, created_at: new Date().toISOString() });
      await activity.record(user.email, 'COURSE_ENROLLED', { code: course.code, title: course.title });
    } catch (err) {
      if (!isDuplicate(err)) throw err; // already enrolled: nothing to do
    }
    res.status(204).end();
  });

  router.delete('/courses/:courseId/enrollment', async (req, res) => {
    const { course, user } = req;
    const removed = await db('enrollments').where({ student_id: user.id, course_id: course.id }).del();
    if (removed) await activity.record(user.email, 'COURSE_DROPPED', { code: course.code, title: course.title });
    res.status(204).end();
  });

  router.get('/schedule', async (req, res) => res.json(await schedule(req.user.id)));

  // `attended` is the full history; `open` is recent classes the student can still mark.
  router.get('/attendance', async (req, res) => {
    const [attended, sessions] = await Promise.all([
      db('attendance as a')
        .join('course_sessions as s', 's.id', 'a.session_id')
        .join('courses as c', 'c.id', 's.course_id')
        .where('a.student_id', req.user.id)
        .select({ ...SESSION_COLUMNS, classDate: 'a.class_date' })
        .orderBy([{ column: 'a.class_date', order: 'desc' }, { column: 's.start_time', order: 'desc' }]),
      schedule(req.user.id),
    ]);
    const done = new Set(attended.map((a) => `${a.sessionId}|${a.classDate}`));
    const open = recentClasses(sessions, campusNow(config.timezone)).filter((c) => !done.has(`${c.sessionId}|${c.classDate}`));
    res.json({ attended, open });
  });

  router.post('/attendance', async (req, res) => {
    const { sessionId, classDate } = req.body ?? {};
    const match = recentClasses(await schedule(req.user.id), campusNow(config.timezone))
      .find((c) => c.sessionId === sessionId && c.classDate === classDate);
    if (!match) return res.status(400).json({ error: 'You can only mark your own classes from the last 7 days.' });
    try {
      await db('attendance').insert({
        student_id: req.user.id, session_id: match.sessionId, class_date: match.classDate, created_at: new Date().toISOString(),
      });
    } catch (err) {
      if (isDuplicate(err)) return res.status(409).json({ error: 'You already marked this class.' });
      throw err;
    }
    await activity.record(req.user.email, 'CLASS_ATTENDED', { code: match.code, title: match.title, classDate: match.classDate });
    res.status(201).json(match);
  });

  return router;
}
