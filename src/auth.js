import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';

const USERNAME_REGEX = /^[a-zA-Z0-9_]{3,24}$/;

export function normalizeUsername(raw) {
  return String(raw ?? '').trim().toLowerCase();
}

export function isValidUsername(username) {
  return USERNAME_REGEX.test(username);
}

export async function hashPassword(password) {
  return bcrypt.hash(password, 10);
}

export async function verifyPassword(password, hash) {
  return bcrypt.compare(password, hash);
}

export function signToken(user, jwtSecret) {
  return jwt.sign(
    {
      sub: user.id,
      username: user.username,
      displayName: user.display_name,
    },
    jwtSecret,
    { expiresIn: '30d' }
  );
}

export function verifyToken(token, jwtSecret) {
  return jwt.verify(token, jwtSecret);
}

export function createAuthMiddleware(jwtSecret, db) {
  return (req, res, next) => {
    const header = req.headers.authorization ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    if (!token) {
      return res.status(401).json({ error: 'Authentication required' });
    }
    try {
      const payload = verifyToken(token, jwtSecret);
      const user = db.findUserById(payload.sub);
      if (!user) {
        return res.status(401).json({ error: 'User no longer exists' });
      }
      req.user = user;
      return next();
    } catch {
      return res.status(401).json({ error: 'Invalid or expired token' });
    }
  };
}
