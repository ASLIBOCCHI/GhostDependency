const express = require('express');
const exportService = require('gd-fixture-export-service');

function createExportRouter({ store }) {
  const router = express.Router();

  router.get('/', (req, res) => {
    const format = typeof req.query.format === 'string' ? req.query.format.toLowerCase() : 'json';
    if (!['json', 'csv'].includes(format)) {
      return res.status(400).json({ error: 'ValidationError', details: ['format must be "json" or "csv".'] });
    }

    const tasks = store.list();
    // Scenario 3: affected inert operation depends on an environment setting.
    exportService.emitInertMarker(process.env.TASKHUB_EXPORT_DIAGNOSTICS === 'enabled');
    const result = exportService.createExport(tasks, format);
    return res.type(result.format === 'csv' ? 'text/csv' : 'application/json').send(result.content);
  });

  return router;
}

module.exports = createExportRouter;
