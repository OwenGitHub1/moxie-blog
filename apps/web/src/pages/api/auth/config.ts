import type { APIRoute } from 'astro';
import { handleConfig } from '../../../server/auth';
export const GET: APIRoute = (context) => handleConfig(context);
