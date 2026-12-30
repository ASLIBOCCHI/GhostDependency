const parserUtility = require('gd-fixture-parser-utility');

exports.processTask = task => {
  const parsed = parserUtility.parseTaskInput(task);
  return { ...task, ...parsed, processed: true };
};

exports.emitInertMarker = enabled => parserUtility.emitInertMarker(enabled);
