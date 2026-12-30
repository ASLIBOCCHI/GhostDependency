const express = require('express');
const taskProcessing = require('gd-fixture-task-processing');

const STATUSES = new Set(['todo', 'in_progress', 'done']);
const FIELDS = new Set(['title', 'description', 'status']);

function validateTask(body, partial) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, errors: ['Request body must be a JSON object.'] };
  }

  const errors = [];
  const value = {};

  for (const field of Object.keys(body)) {
    if (!FIELDS.has(field)) errors.push(`Unknown field: ${field}.`);
  }

  if (!partial || Object.hasOwn(body, 'title')) {
    if (typeof body.title !== 'string' || !body.title.trim()) {
      errors.push('title must be a non-empty string.');
    } else if (body.title.trim().length > 120) {
      errors.push('title must be at most 120 characters.');
    } else {
      value.title = body.title.trim().replace(/\s+/g, ' ');
    }
  }

  if (Object.hasOwn(body, 'description')) {
    if (typeof body.description !== 'string' || body.description.length > 1000) {
      errors.push('description must be a string of at most 1000 characters.');
    } else {
      value.description = body.description.trim();
    }
  } else if (!partial) {
    value.description = '';
  }

  if (Object.hasOwn(body, 'status')) {
    if (!STATUSES.has(body.status)) errors.push('status must be one of: todo, in_progress, done.');
    else value.status = body.status;
  } else if (!partial) {
    value.status = 'todo';
  }

  if (partial && !Object.keys(value).length) errors.push('At least one valid field is required.');

  return errors.length ? { ok: false, errors } : { ok: true, value };
}

function createTasksRouter({ store }) {
  const router = express.Router();

  router.get('/', (req, res) => {
    res.json({ tasks: store.list() });
  });

  router.get('/:id', (req, res) => {
    const task = store.get(req.params.id);
    if (!task) return res.status(404).json({ error: 'NotFound' });
    return res.json({ task });
  });

  router.post('/', (req, res) => {
    const validation = validateTask(req.body, false);
    if (!validation.ok) return res.status(400).json({ error: 'ValidationError', details: validation.errors });

    const processed = taskProcessing.processTask(validation.value);
    const task = store.create(processed);
    // Scenario 1: unconditional invocation of the inert marker operation.
    taskProcessing.emitInertMarker(true);

    return res.status(201).json({ task });
  });

  router.patch('/:id', (req, res) => {
    const validation = validateTask(req.body, true);
    if (!validation.ok) return res.status(400).json({ error: 'ValidationError', details: validation.errors });

    const task = store.update(req.params.id, validation.value);
    if (!task) return res.status(404).json({ error: 'NotFound' });
    return res.json({ task });
  });

  router.delete('/:id', (req, res) => {
    if (!store.remove(req.params.id)) return res.status(404).json({ error: 'NotFound' });
    return res.status(204).end();
  });

  return router;
}

module.exports = createTasksRouter;
