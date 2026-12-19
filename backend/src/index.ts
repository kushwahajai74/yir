import { app } from './app.js';
import { db } from './db/sqlite.js';
import { env } from './env.js';

const server = app.listen(env.PORT, () => console.log(`API listening on :${env.PORT} (${env.NODE_ENV})`));

// `docker stop` / systemd send SIGTERM: stop taking requests, let in-flight ones finish, then close SQLite cleanly (flushes the WAL).
function shutdown(signal: string, code = 0) {
  console.log(`${signal} received, shutting down`);
  const force = setTimeout(() => process.exit(1), 10_000);
  force.unref();
  server.close(() => {
    db.close();
    process.exit(code);
  });
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

// Last-resort handlers: a stray rejection is logged and the server keeps running; an uncaught exception leaves the process in an unknown state, so shut down cleanly and exit 1.
process.on('unhandledRejection', (reason) => console.error('Unhandled promise rejection:', reason));
process.on('uncaughtException', (err) => {
  console.error('Uncaught exception:', err);
  shutdown('uncaughtException', 1);
});
