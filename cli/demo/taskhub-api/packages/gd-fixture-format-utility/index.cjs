function escapeCsv(value) {
  const text = String(value ?? '');
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

exports.formatTask = (task, format = 'json') => {
  if (format === 'csv') return [task.id, task.title, task.status].map(escapeCsv).join(',');
  return JSON.stringify({ id: task.id, title: task.title, description: task.description, status: task.status });
};

exports.formatCollection = (tasks, format = 'json') => {
  if (format === 'csv') {
    return ['id,title,status', ...tasks.map(task => exports.formatTask(task, 'csv'))].join('\n');
  }
  return JSON.stringify(tasks.map(task => JSON.parse(exports.formatTask(task, 'json'))), null, 2);
};

exports.emitInertMarker = enabled => enabled === true ? 'INERT_FORMAT_UTILITY_MARKER' : 'quiet';
