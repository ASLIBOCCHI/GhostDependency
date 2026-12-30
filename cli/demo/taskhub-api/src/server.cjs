const config = require('./config/index.cjs');
const { createApp } = require('./app.cjs');

const app = createApp();
const server = app.listen(config.port, config.host, () => {
  console.log(`TaskHub API listening on http://${config.host}:${config.port}`);
});

function shutdown() {
  server.close(() => process.exit(0));
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
