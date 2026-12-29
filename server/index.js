'use strict';
const { loadConfig } = require('./config');
const { createApp } = require('./app');
const { seedDemo } = require('./seed');

async function start() {
  const cfg = loadConfig();
  const app = await createApp(cfg);
  if (cfg.seedDemo && cfg.nodeEnv !== 'production') await seedDemo(app.db);

  app.server.listen(cfg.port, () => console.log(`Pass It On running on port ${app.server.address().port} (${cfg.nodeEnv})`));
  const stop = async () => {
    app.server.close();
    await app.db.close();
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}

start().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
