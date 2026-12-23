import { Router } from 'express';
import { photoInfo, sendPhoto } from '../photos.js';

export function adminRoutes({ db, activity, storage }) {
  const router = Router();

  router.get('/', async (req, res) => {
    res.json(await db('students as s').select({
      id: 's.id', name: 's.name', email: 's.email', createdAt: 's.created_at',
      courseCount: db('enrollments as e').count('*').whereRaw('e.student_id = s.id'),
      attendedCount: db('attendance as a').count('*').whereRaw('a.student_id = s.id'),
    }).orderBy('s.name'));
  });

  const findStudent = (email) => db('students').where({ email: email.trim().toLowerCase() }).first();

  router.get('/:email/photo', async (req, res) => sendPhoto(storage, await findStudent(req.params.email), res));

  // The student's profile, courses and activity feed.
  router.get(['/:email', '/email/:email'], async (req, res) => {
    const student = await findStudent(req.params.email);
    if (!student) return res.status(404).json({ error: 'No student has this email.' });
    const [courses, feed] = await Promise.all([
      db('enrollments as e').join('courses as c', 'c.id', 'e.course_id')
        .where('e.student_id', student.id).select('c.code', 'c.title').orderBy('c.code'),
      activity.list(student.email),
    ]);
    res.json({
      student: { id: student.id, name: student.name, email: student.email, createdAt: student.created_at, ...photoInfo(student) },
      courses,
      activity: feed,
    });
  });

  return router;
}
