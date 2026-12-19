import { app } from './app.js';
import { db } from './db/sqlite.js';
import { env } from './env.js';

const server = app.listen(env.PORT, () => console.log(`API listening on :${env.PORT} (${env.NODE_ENV})`));

// `docker stop` / systemd send SIGTERM: stop taking requests, let in-flight ones finish, then close SQLite cleanly (flushes the WAL).
function shutdown(signal: string) {
  console.log(`${signal} received, shutting down`);
  const force = setTimeout(() => process.exit(1), 10_000);
  force.unref();
  server.close(() => {
    db.close();
    process.exit(0);
  });
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
