const { randomUUID } = require('node:crypto');

function copy(task) {
  return task ? { ...task } : null;
}

function createTaskStore() {
  const tasks = new Map();

  return {
    list() {
      return [...tasks.values()].map(copy);
    },
    get(id) {
      return copy(tasks.get(id));
    },
    create(input) {
      const now = new Date().toISOString();
      const task = {
        id: randomUUID(),
        title: input.title,
        description: input.description,
        status: input.status,
        createdAt: now,
        updatedAt: now,
      };
      tasks.set(task.id, task);
      return copy(task);
    },
    update(id, changes) {
      const current = tasks.get(id);
      if (!current) return null;
      const updated = { ...current, ...changes, id: current.id, createdAt: current.createdAt,
        updatedAt: new Date().toISOString() };
      tasks.set(id, updated);
      return copy(updated);
    },
    remove(id) {
      return tasks.delete(id);
    },
  };
}

module.exports = { createTaskStore };
