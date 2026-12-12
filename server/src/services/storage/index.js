import { env } from '../../config/env.js';
import { localDriver } from './local.js';

let driver;
export async function getStorage() {
  if (driver) return driver;
  if (env.STORAGE_DRIVER === 'cloudinary') driver = (await import('./cloudinary.js')).cloudinaryDriver;
  else if (env.STORAGE_DRIVER === 's3') driver = (await import('./s3.js')).s3Driver; // lazy: keeps AWS SDK out of dev/test startup
  else driver = localDriver;
  return driver;
}
