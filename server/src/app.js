import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { env } from './config/env.js';
import routes from './routes/index.js';
import { csrfProtection } from './middleware/csrf.js';
import { apiLimiter } from './middleware/rateLimit.js';
import { errorHandler, notFound } from './middleware/errorHandler.js';
import mediaLocal from './routes/mediaLocal.js';
import mediaProxy from './routes/mediaProxy.js';

export function createApp() {
  const app = express();
  app.set('trust proxy', env.TRUST_PROXY);
  app.disable('x-powered-by');

  app.use(helmet());
  app.use(cors({ origin: [env.CLIENT_ORIGIN], credentials: true, methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'] }));
  // Dev-only signed upload/download URLs: raw streams, so they must come before the JSON parser and CSRF.
  app.use('/api/media/local', mediaLocal);
  app.use('/api/media/proxy', mediaProxy);
  app.use(express.json({ limit: '20kb' }));
  app.use(cookieParser());
  app.use('/api', apiLimiter, csrfProtection, routes);
  app.use(notFound);
  app.use(errorHandler);
  return app;
}
