const formatUtility = require('gd-fixture-format-utility');

exports.createExport = (tasks, format = 'json') => {
  const selected = format === 'csv' ? 'csv' : 'json';
  return { format: selected, count: tasks.length, content: formatUtility.formatCollection(tasks, selected) };
};

exports.emitInertMarker = enabled => formatUtility.emitInertMarker(enabled);
