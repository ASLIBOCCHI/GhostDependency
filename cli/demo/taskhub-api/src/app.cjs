const express = require('express');
const config = require('./config/index.cjs');
const createAuthMiddleware = require('./middleware/auth.cjs');
const createExportRouter = require('./routes/export.cjs');
const createTasksRouter = require('./routes/tasks.cjs');
const { createTaskStore } = require('./services/task-store.cjs');

function createApp(options = {}) {
  const app = express();
  const activeConfig = { ...config, ...options.config };
  const store = options.store || createTaskStore();
  const auth = createAuthMiddleware({ demoToken: activeConfig.demoToken });

  app.disable('x-powered-by');
  app.use(express.json({ limit: '16kb' }));

  app.get('/health', (req, res) => {
    res.json({ status: 'ok', service: 'TaskHub API' });
  });

  app.use('/api/tasks/export', auth, createExportRouter({ store }));
  app.use('/api/tasks', auth, createTasksRouter({ store }));

  app.use((req, res) => {
    res.status(404).json({ error: 'NotFound' });
  });

  app.use((err, req, res, next) => {
    if (err.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'InvalidJson' });
    }
    if (err.type === 'entity.too.large') {
      return res.status(413).json({ error: 'PayloadTooLarge' });
    }
    return res.status(500).json({ error: 'InternalServerError' });
  });

  return app;
}

module.exports = { createApp };
