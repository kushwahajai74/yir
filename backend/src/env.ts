import 'dotenv/config';
import { z } from 'zod';

const schema = z.object({
  PORT: z.coerce.number().int().positive().default(3000),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  DB_PATH: z.string().min(1).default('./data/app.db'),
  AI_PROVIDER: z.enum(['gemini']).default('gemini'),
  AI_MODEL: z.string().min(1),
  AI_REASONING_MODEL: z.string().min(1).optional(),
  GEMINI_API_KEY: z.string().min(1),
  TRUST_PROXY: z.coerce.number().int().min(0).default(0), // how many reverse proxies sit in front (1 behind Caddy), so limits see the real visitor IP
  AI_DEBUG: z.string().optional(), // set to 1 to write full prompts/responses to <db dir>/ai-debug.log (contains your data)
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error('Invalid environment configuration (see backend/.env.example):');
  console.error(parsed.error.flatten().fieldErrors);
  process.exit(1);
}

export const env = parsed.data;
