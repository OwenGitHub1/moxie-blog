import type { APIRoute } from 'astro';
import { handleCallback } from '../../server/auth';

export const GET: APIRoute = async (context) => {
  return handleCallback(context);
};
