import type { APIRoute } from 'astro';
import { handlePasswordAuth } from '../../../server/auth';
export const POST: APIRoute = (context) => handlePasswordAuth(context, 'register');
