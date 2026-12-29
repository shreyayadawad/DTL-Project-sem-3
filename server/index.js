'use strict';
const { loadConfig } = require('./config');
const { createApp } = require('./app');
const { seedDemo, removeDemoData } = require('./seed');

const cfg = loadConfig();
const { server, db } = createApp(cfg);
if (cfg.nodeEnv === 'production') removeDemoData(db);
else if (cfg.seedDemo) seedDemo(db);

server.listen(cfg.port, () => console.log(`Pass It On running at http://localhost:${cfg.port} (${cfg.nodeEnv})`));
process.on('SIGINT', () => { server.close(); db.close(); process.exit(0); });
