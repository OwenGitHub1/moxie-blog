import type { APIRoute } from 'astro';
import { handleLogout } from '../../server/auth';

export const POST: APIRoute = async (context) => {
  return handleLogout(context);
};
