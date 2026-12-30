const crypto = require('node:crypto');

exports.compareTokens = (actual, expected) => {
  if (typeof actual !== 'string' || typeof expected !== 'string' || !actual || !expected) return false;
  const left = Buffer.from(actual, 'utf8');
  const right = Buffer.from(expected, 'utf8');
  return left.length === right.length && crypto.timingSafeEqual(left, right);
};

exports.emitInertMarker = enabled => enabled === true ? 'INERT_TOKEN_UTILITY_MARKER' : 'quiet';
