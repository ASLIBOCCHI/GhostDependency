const config = Object.freeze({
  host: '127.0.0.1',
  port: Number.parseInt(process.env.TASKHUB_PORT || '3000', 10),
  demoToken: process.env.TASKHUB_DEMO_TOKEN || 'taskhub-local-demo-token',
});

module.exports = config;
