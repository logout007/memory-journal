import { createApp } from './app.ts';
import { googleVerifier } from './auth.ts';
import { loadConfig } from './config.ts';
import { groq } from './llm.ts';
import { MemoryStore, MongoStore, type Store } from './store.ts';

const cfg = loadConfig();

let store: Store;
if (cfg.mongoUri) {
  store = await MongoStore.connect(cfg.mongoUri, cfg.mongoDb);
} else {
  console.warn('MONGODB_URI is not set: using an in-memory store. Sessions and the key vault are lost on restart.');
  store = new MemoryStore();
}
if (!cfg.groqApiKey) console.warn('GROQ_API_KEY is not set: /api/recall will answer 503.');

const app = createApp({
  cfg,
  store,
  verifyGoogle: googleVerifier(cfg.googleClientIds),
  ask: cfg.groqApiKey ? groq(cfg.groqApiKey, cfg.groqModel) : null,
});

const server = app.listen(cfg.port, () => console.log(`memory-journal server on :${cfg.port}${cfg.webDir ? `, serving ${cfg.webDir}` : ''}`));

const stop = () => {
  server.close(() => store.close().finally(() => process.exit(0)));
  setTimeout(() => process.exit(0), 10_000).unref();
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
