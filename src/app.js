import http from 'node:http';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { Server } from 'socket.io';
import { loadConfig } from './config.js';
import { createDatabase } from './db.js';
import { createApiRouter } from './routes/api.js';
import { attachSignaling } from './socket/signaling.js';

export function createApp(configOverrides = {}) {
  const config = loadConfig(configOverrides);
  const db = createDatabase(config.dbPath);

  const app = express();
  app.use(helmet());
  app.use(cors({ origin: config.corsOrigin }));
  app.use(express.json());

  const httpServer = http.createServer(app);
  const io = new Server(httpServer, {
    cors: {
      origin: config.corsOrigin,
      methods: ['GET', 'POST'],
    },
  });

  const { presence } = attachSignaling({ io, config, db });
  app.get('/', (_req, res) => {
    res.json({
      name: 'vybee-dating-backend',
      status: 'ok',
      health: '/api/health',
    });
  });
  app.use('/api', createApiRouter({ config, db, presence }));
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Endpoint not found' });
  });
  app.use((err, _req, res, _next) => {
    if (err?.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'Invalid JSON body' });
    }
    console.error('Unhandled error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  });

  return {
    app,
    httpServer,
    io,
    db,
    config,
    close() {
      return new Promise((resolve) => {
        io.close(() => {
          db.close();
          resolve();
        });
      });
    },
  };
}
