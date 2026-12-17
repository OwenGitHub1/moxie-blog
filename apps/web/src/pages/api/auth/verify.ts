import type { APIRoute } from 'astro';
import { handleVerifyEmail } from '../../../server/auth';
export const POST: APIRoute = (context) => handleVerifyEmail(context);
