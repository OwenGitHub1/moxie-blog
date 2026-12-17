import type { APIRoute } from 'astro';
import { handleResetPassword } from '../../../server/auth';
export const POST: APIRoute = (context) => handleResetPassword(context);
