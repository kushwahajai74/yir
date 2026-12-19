// Dev/UI-test server: the real app + real SQLite, but a FAKE AI provider, so clicking around the UI costs no Gemini quota.
// Run: PORT=3000 NODE_ENV=production npx tsx scripts/serve-fake.ts   (build the frontend first for production mode)
const { app } = await import('../src/app.js');
const { env } = await import('../src/env.js');
const { setAIProvider } = await import('../src/services/ai/index.js');
const { fake } = await import('./fake-provider.js');
setAIProvider(fake);
app.listen(env.PORT, () => console.log(`FAKE-AI server on :${env.PORT} (${env.NODE_ENV}), db ${env.DB_PATH}`));
