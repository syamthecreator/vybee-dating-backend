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
  app.use('/api', createApiRouter({ config, db, presence }));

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
