'use strict';
const { loadConfig } = require('./config');
const { createApp } = require('./app');
const { seedDemo, removeDemoData } = require('./seed');

const cfg = loadConfig();
const { server, db } = createApp(cfg);
removeDemoData(db);
if (cfg.seedDemo && cfg.nodeEnv !== 'production') seedDemo(db);

server.listen(cfg.port, () => console.log(`Pass It On running at http://localhost:${cfg.port} (${cfg.nodeEnv})`));
process.on('SIGINT', () => { server.close(); db.close(); process.exit(0); });
