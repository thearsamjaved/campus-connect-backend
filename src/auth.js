import jwt from 'jsonwebtoken';

export const issueToken = (secret, role, id) =>
  jwt.sign({ role }, secret, { subject: String(id), expiresIn: '8h', algorithm: 'HS256' });

/** Requires a valid token for `role`, and that the account still exists. Sets req.user. */
export function requireRole(role, { db, config }) {
  const table = role === 'admin' ? 'admins' : 'students';
  return async (req, res, next) => {
    let claims;
    try {
      claims = jwt.verify((req.get('authorization') || '').replace(/^Bearer /, ''), config.jwtSecret, { algorithms: ['HS256'] });
    } catch {
      return res.status(401).json({ error: 'Please log in.' });
    }
    if (claims.role !== role) return res.status(403).json({ error: `This needs ${role} access.` });
    req.user = await db(table).where({ id: Number(claims.sub) }).first();
    if (!req.user) return res.status(401).json({ error: 'Please log in.' });
    next();
  };
}
