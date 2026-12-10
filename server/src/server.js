import http from 'node:http';
import { env } from './config/env.js';
import { connectDb, disconnectDb } from './config/db.js';
import { createApp } from './app.js';
import { logger } from './utils/logger.js';
import { attachSocketServer } from './sockets/index.js';

await connectDb();
const server = http.createServer(createApp());
attachSocketServer(server);

server.listen(env.PORT, () => logger.info(`Vaani API listening on :${env.PORT}`, { env: env.NODE_ENV }));

async function shutdown(signal) {
  logger.info(`${signal} received, shutting down`);
  server.close(async () => {
    await disconnectDb();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('unhandledRejection', (r) => logger.error('Unhandled rejection', { error: String(r) }));
