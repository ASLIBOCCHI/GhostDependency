const tokenUtility = require('gd-fixture-token-utility');

exports.verifyToken = (token, expected) => tokenUtility.compareTokens(token, expected);

exports.emitInertMarker = enabled => tokenUtility.emitInertMarker(enabled);
