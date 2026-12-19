// Import this FIRST in every test file: src/env.ts reads process.env at import time.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yir-test-'));
process.env.DB_PATH = path.join(dir, 'app.db');
process.env.GEMINI_API_KEY ??= 'test-key';
process.env.AI_MODEL ??= 'test-model';
process.env.AI_REASONING_MODEL ??= 'test-reasoning';
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
