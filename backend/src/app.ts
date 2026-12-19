import express, { type ErrorRequestHandler } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import { ZodError } from 'zod';
import { env } from './env.js';
import { AIError } from './services/ai/index.js';
import { aiRouter } from './routes/ai.routes.js';
import { seedRouter } from './routes/seed.routes.js';
import { sourcesRouter } from './routes/sources.routes.js';
import { HttpError, workspacesRouter } from './routes/workspaces.routes.js';

export const app = express();
if (env.TRUST_PROXY) app.set('trust proxy', env.TRUST_PROXY);
app.disable('x-powered-by');

// Security headers (no dependency): the app loads only its own scripts, fonts and API; it cannot be framed; nothing sniffs types or leaks referrers.
// style-src allows inline because React sets style attributes (CSS variables for the animations); scripts stay strictly same-origin.
const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'";
app.use((req, res, next) => {
  res.setHeader('Content-Security-Policy', CSP);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  if (req.secure) res.setHeader('Strict-Transport-Security', 'max-age=15552000'); // only when the request arrived over HTTPS (via the proxy)
  next();
});
// API responses can contain private notes: never let a browser or shared cache store them.
app.use('/api', (_req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });
app.use(express.json({ limit: '2mb' }));

app.get('/api/health', (_req, res) => {
  res.json({
    status: 'ok',
    aiProvider: env.AI_PROVIDER,
    aiModel: env.AI_MODEL,
    reasoningModel: env.AI_REASONING_MODEL ?? env.AI_MODEL,
  });
});

app.use('/api', workspacesRouter);
app.use('/api', sourcesRouter);
app.use('/api', seedRouter);
app.use('/api', aiRouter);

app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'Not found' });
});

// Production: serve the built frontend on the same port; any non-/api GET falls back to index.html (SPA routes like /share/:token).
if (env.NODE_ENV === 'production') {
  const dist = path.resolve(import.meta.dirname, '../../frontend/dist');
  if (fs.existsSync(dist)) {
    // Vite names files in /assets by content hash, so they can be cached for a year; index.html must always be revalidated.
    app.use(
      express.static(dist, {
        index: false,
        setHeaders: (res, file) => res.setHeader('Cache-Control', file.includes(`${path.sep}assets${path.sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache'),
      }),
    );
    app.use((req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') return next();
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(dist, 'index.html'));
    });
  } else {
    console.warn(`NODE_ENV=production but ${dist} is missing. Run "npm run build" first.`);
  }
}

const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err instanceof ZodError) {
    res.status(400).json({ error: 'Invalid request', details: err.flatten() });
  } else if (err instanceof multer.MulterError) {
    res.status(err.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({ error: err.message });
  } else if (err instanceof AIError) {
    const status = { AI_RATE_LIMITED: 429, AI_TIMEOUT: 504, AI_PARSE_ERROR: 502, AI_UPSTREAM_ERROR: 502 }[err.code];
    res.status(status).json({ error: err.message, code: err.code });
  } else if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.message });
  } else {
    console.error(err);
    res.status(500).json({ error: 'Internal server error' });
  }
};
app.use(errorHandler);
