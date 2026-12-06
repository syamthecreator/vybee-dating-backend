import { createApp } from './app.js';

const instance = createApp();
const { httpServer, config } = instance;

httpServer.listen(config.port, '0.0.0.0', () => {
  console.log(`VideoCall signaling server listening on http://0.0.0.0:${config.port}`);
});

async function shutdown(signal) {
  console.log(`Received ${signal}, shutting down...`);
  await instance.close();
  process.exit(0);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
