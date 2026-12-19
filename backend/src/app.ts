import express, { type ErrorRequestHandler } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import { ZodError } from 'zod';
import { env } from './env.js';
import { seedRouter } from './routes/seed.routes.js';
import { sourcesRouter } from './routes/sources.routes.js';
import { HttpError, workspacesRouter } from './routes/workspaces.routes.js';

export const app = express();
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

app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'Not found' });
});

// Production: serve the built frontend (present from Task 5 on) on the same port.
if (env.NODE_ENV === 'production') {
  const dist = path.resolve(process.cwd(), '../frontend/dist');
  if (fs.existsSync(dist)) {
    app.use(express.static(dist));
    app.get('*', (_req, res) => res.sendFile(path.join(dist, 'index.html')));
  }
}

const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err instanceof ZodError) {
    res.status(400).json({ error: 'Invalid request', details: err.flatten() });
  } else if (err instanceof multer.MulterError) {
    res.status(err.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({ error: err.message });
  } else if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.message });
  } else {
    console.error(err);
    res.status(500).json({ error: 'Internal server error' });
  }
};
app.use(errorHandler);
