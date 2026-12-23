import { randomUUID } from 'node:crypto';
import multer from 'multer';

const MAX_MB = 10;
const receive = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_MB * 1024 * 1024, files: 1 } }).single('photo');

/** Checks the file's own bytes; the name and type sent by the browser prove nothing. */
function imageType(b) {
  if (b.subarray(0, 3).toString('hex') === 'ffd8ff') return ['jpg', 'image/jpeg'];
  if (b.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') return ['png', 'image/png'];
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return ['webp', 'image/webp'];
  return null;
}

export const photoInfo = (student) => ({ photoUrl: student.photo_url, photoStatus: student.photo_status });

/** Stores the original in the temporary container and queues it for the image function. */
export function uploadPhoto({ db, activity, storage }) {
  return [
    (req, res, next) => (storage ? next() : res.status(503).json({ error: 'Photo uploads are not set up on this server.' })),
    (req, res, next) => receive(req, res, (err) => {
      if (err?.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: `Choose an image smaller than ${MAX_MB} MB.` });
      if (err) return res.status(400).json({ error: 'The upload could not be read.' });
      next();
    }),
    async (req, res) => {
      const type = req.file && imageType(req.file.buffer);
      if (!type) return res.status(400).json({ error: 'Choose a JPEG, PNG or WebP image.' });
      const [extension, contentType] = type;
      const { id, email } = req.user;
      const uploadId = randomUUID();
      const blobName = `${id}/${uploadId}.${extension}`;

      await storage.putTemp(blobName, req.file.buffer, contentType);
      await db('students').where({ id }).update({ photo_upload_id: uploadId, photo_status: 'processing' });
      try {
        await storage.enqueue({ studentId: id, uploadId, blobName });
      } catch (err) {
        await db('students').where({ id, photo_upload_id: uploadId }).update({ photo_status: 'failed' });
        throw err;
      }
      await activity.record(email, 'PHOTO_UPLOADED');
      res.status(202).json({ photoStatus: 'processing' });
    },
  ];
}

/** The container is private, so photos are read through the API. */
export async function sendPhoto(storage, student, res) {
  if (!storage || !student?.photo_url) return res.status(404).json({ error: 'No photo.' });
  res.type('image/webp').set('Cache-Control', 'private, no-cache').send(await storage.readPhoto(student.photo_url));
}
