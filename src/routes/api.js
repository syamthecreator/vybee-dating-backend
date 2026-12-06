import express from 'express';
import { v4 as uuidv4 } from 'uuid';
import {
  createAuthMiddleware,
  hashPassword,
  isValidUsername,
  normalizeUsername,
  signToken,
  verifyPassword,
} from '../auth.js';

export function createApiRouter({ config, db, presence }) {
  const router = express.Router();
  const requireAuth = createAuthMiddleware(config.jwtSecret, db);

  router.get('/health', (_req, res) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
  });

  router.post('/auth/register', async (req, res) => {
    try {
      const username = normalizeUsername(req.body?.username);
      const displayName = String(req.body?.displayName ?? username).trim();
      const password = String(req.body?.password ?? '');

      if (!isValidUsername(username)) {
        return res.status(400).json({
          error: 'Username must be 3-24 characters (letters, numbers, underscores)',
        });
      }
      if (displayName.length < 1 || displayName.length > 40) {
        return res.status(400).json({ error: 'Display name must be 1-40 characters' });
      }
      if (password.length < 4) {
        return res.status(400).json({ error: 'Password must be at least 4 characters' });
      }

      const existing = db.findUserByUsername(username);
      if (existing) {
        return res.status(409).json({ error: 'Username is already taken' });
      }

      const passwordHash = await hashPassword(password);
      const user = db.createUser({
        id: uuidv4(),
        username,
        displayName,
        passwordHash,
      });

      const token = signToken(user, config.jwtSecret);
      return res.status(201).json({ token, user });
    } catch (err) {
      console.error('Register error:', err);
      return res.status(500).json({ error: 'Internal server error' });
    }
  });

  router.post('/auth/login', async (req, res) => {
    try {
      const username = normalizeUsername(req.body?.username);
      const password = String(req.body?.password ?? '');

      const userWithHash = db.findUserByUsername(username);
      if (!userWithHash) {
        return res.status(401).json({ error: 'Invalid username or password' });
      }

      const valid = await verifyPassword(password, userWithHash.password_hash);
      if (!valid) {
        return res.status(401).json({ error: 'Invalid username or password' });
      }

      db.updateLastSeen(userWithHash.id);
      const user = db.findUserById(userWithHash.id);
      const token = signToken(user, config.jwtSecret);
      return res.json({ token, user });
    } catch (err) {
      console.error('Login error:', err);
      return res.status(500).json({ error: 'Internal server error' });
    }
  });

  router.get('/auth/me', requireAuth, (req, res) => {
    res.json({ user: req.user });
  });

  router.get('/users', requireAuth, (req, res) => {
    const users = db.listUsersExcept(req.user.id).map((u) => ({
      ...u,
      online: presence.isUserOnline(u.id),
      inCall: presence.isUserInCall(u.id),
    }));
    res.json({ users });
  });

  router.get('/calls', requireAuth, (req, res) => {
    const calls = db.getCallHistoryForUser(req.user.id, 50);
    res.json({ calls });
  });

  router.get('/ice-servers', requireAuth, (_req, res) => {
    res.json({ iceServers: config.iceServers });
  });

  return router;
}
