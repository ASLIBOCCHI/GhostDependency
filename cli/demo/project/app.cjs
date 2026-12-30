const allowed = require('gd-demo-allowed');
const guarded = require('gd-demo-guarded');
const unknown = require('gd-demo-unknown');
const displayEnabled = false;

exports.show = () => allowed.display(true);
exports.guarded = () => {
  if (displayEnabled) return guarded.display(true);
  return 'quiet';
};
exports.unknown = () => unknown.display(process.env.DEMO_DISPLAY === 'enabled');
