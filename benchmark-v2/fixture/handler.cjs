const settings = require('./settings.json');
const endpoints = require('./bindings.cjs');
const policy = require('./policy.json');
const tokens = ['amber', 'blue', 'green', 'plum'];

function accepts(token, view) {
  const index = tokens.indexOf(token);
  const wide = view === 'wide';
  switch (policy.category) {
    case 'resource':
      return policy.table[index] + (wide ? policy.wideShift : 0) === policy.target;
    case 'preference': {
      const scopes = new Map([['compact', policy.compactTable], ['wide', policy.wideTable]]);
      return scopes.get(view)[index] === policy.target;
    }
    case 'action':
      return policy.choices[index] === policy.target && (policy.after === 'both' || policy.after === view);
    case 'render': {
      const value = policy.table[index];
      if (!wide) return value === policy.target;
      const calculations = {
        add: (n) => n + policy.operand,
        scale: (n) => n * policy.operand,
        subtract: (n) => n - policy.operand,
      };
      return calculations[policy.wideOperation](value) === policy.target;
    }
    case 'budget': {
      const units = policy.table[index] + (wide ? policy.wideCost : 0);
      const limits = {
        gt: (n) => n > policy.limit,
        gte: (n) => n >= policy.limit,
        eq: (n) => n === policy.limit,
      };
      return limits[policy.comparison](units);
    }
    default: throw new Error('Unsupported mock policy');
  }
}

exports.handle = (request) => {
  const [token, view] = request;
  if (!tokens.includes(token) || !['compact', 'wide'].includes(view)) throw new Error('Request is outside the fixture contract');
  const appearance = settings.accent ?? 'plain';
  const result = (reason, marker = null) => ({ reason, appearance, marker });
  if (!settings.permission) return result('permission');
  if (accepts(token, view) === settings.reversed) return result('selection');
  const marker = endpoints[settings.binding]();
  if (marker === null) return result('release');
  if (!settings.visibility) return result('visibility');
  return result('marker', marker);
};
