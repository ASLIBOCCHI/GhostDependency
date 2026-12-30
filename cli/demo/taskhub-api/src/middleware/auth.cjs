const authHelper = require('gd-fixture-auth-helper');
const config = require('../config/index.cjs');

// Scenario 2: an explicit constant guard keeps the inert diagnostic operation off.
const ENABLE_LEGACY_AUTH_DIAGNOSTICS = false;

function createAuthMiddleware(options = {}) {
  const demoToken = options.demoToken || config.demoToken;

  return function authenticate(req, res, next) {
    const header = req.get('authorization') || '';
    const token = header.startsWith('Bearer ') ? header.slice('Bearer '.length).trim() : '';

    if (!token || !authHelper.verifyToken(token, demoToken)) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    if (ENABLE_LEGACY_AUTH_DIAGNOSTICS) {
      authHelper.emitInertMarker(true);
    }

    return next();
  };
}

module.exports = createAuthMiddleware;
