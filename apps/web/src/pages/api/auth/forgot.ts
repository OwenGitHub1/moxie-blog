import type { APIRoute } from 'astro';
import { handleForgotPassword } from '../../../server/auth';
export const POST: APIRoute = (context) => handleForgotPassword(context);
