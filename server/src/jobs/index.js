import { Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';
import { sweepExpired } from '../services/message.service.js';

const EVERY_MS = env.SWEEP_INTERVAL_MS;

// Disappearing-message sweeper. With REDIS_URL: a BullMQ repeatable job (safe to run on many instances,
// only one worker executes each tick). Without Redis: a single-process timer (development only).
export async function startJobs() {
  const run = async () => {
    const r = await sweepExpired();
    if (r.removed || r.staleUploads) logger.info('Sweep complete', r);
    return r;
  };

  if (!env.REDIS_URL) {
    const t = setInterval(() => run().catch((e) => logger.error('Sweep failed', { error: e.message })), EVERY_MS);
    t.unref();
    logger.warn('REDIS_URL not set: using in-process timer for background jobs (not for multi-instance production)');
    return { mode: 'timer', stop: async () => clearInterval(t), run };
  }

  const connection = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });
  const queue = new Queue('maintenance', { connection });
  await queue.upsertJobScheduler('sweep-expired', { every: EVERY_MS }, { name: 'sweep-expired', opts: { removeOnComplete: 20, removeOnFail: 50 } });
  const worker = new Worker('maintenance', async (job) => (job.name === 'sweep-expired' ? run() : null), { connection, concurrency: 1 });
  worker.on('failed', (job, err) => logger.error('Job failed', { job: job?.name, error: err.message }));
  return { mode: 'bullmq', stop: async () => { await worker.close(); await queue.close(); connection.disconnect(); }, run };
}
