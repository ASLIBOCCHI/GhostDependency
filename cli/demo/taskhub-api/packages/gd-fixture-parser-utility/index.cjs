exports.parseTaskInput = task => ({
  title: String(task.title ?? '').trim().replace(/\s+/g, ' '),
  description: String(task.description ?? '').trim(),
});

exports.emitInertMarker = enabled => enabled === true ? 'INERT_PARSER_UTILITY_MARKER' : 'quiet';
