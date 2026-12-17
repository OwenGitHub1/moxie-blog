import type { APIRoute } from 'astro';
import { handleGoogleStart } from '../../../server/auth';
export const GET: APIRoute = (context) => handleGoogleStart(context);
