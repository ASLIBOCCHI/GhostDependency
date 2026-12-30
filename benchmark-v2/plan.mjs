import { createHash } from 'node:crypto';
import { authoringSeed, families, splits } from './families.mjs';

export const hash = (value) => createHash('sha256').update(value).digest('hex');
export const stableHash = (value) => hash(JSON.stringify(value));
const rank = (salt, family) => hash(`${authoringSeed}/${salt}/${family.key}`);
const ordered = (salt, group) => [...group].sort((a, b) => rank(salt, a).localeCompare(rank(salt, b), 'en'));

const depths = new Map(ordered('layout', families).map(({ key }, index) => [key, 1 + (index % 3)]));
const duplicates = new Set([1, 2, 3].flatMap((depth) =>
  ordered('copies', families.filter(({ key }) => depths.get(key) === depth)).slice(0, 8).map(({ key }) => key)));
const masks = new Set(splits.flatMap((partition) =>
  ordered('evidence', families.filter((family) => family.partition === partition))
    .slice(0, partition === 'evaluation' ? 14 : 5).map(({ key }) => key)));
const compatibleCopies = new Set(splits.flatMap((partition) =>
  ordered('compatible copies', families.filter((family) => family.partition === partition && duplicates.has(family.key)))
    .slice(0, partition === 'evaluation' ? 6 : 3).map(({ key }) => key)));

export const cases = families.flatMap((family) => {
  const n = parseInt(rank('controls', family).slice(0, 6), 16);
  const duplicate = duplicates.has(family.key);
  const primary = n % 2 ? 'left' : 'right';
  const blockedControls = duplicate ? ['permission', 'visibility', 'release', 'binding'] : ['permission', 'visibility', 'release'];
  const block = (index, reversed) => ({ event: 'block', control: blockedControls[(n + index) % blockedControls.length], reversed });
  const variants = [
    { event: 'pass', control: 'permission', reversed: false },
    block(0, false),
    family.ambiguity === 0 ? block(1, true) : { event: 'pass', control: 'permission', reversed: true },
    family.ambiguity < 0 ? block(2, true) : {
      event: 'unknown', control: duplicate ? ['permission', 'visibility', 'binding'][n % 3] : ['permission', 'visibility'][n % 2],
      reversed: Boolean(n % 3),
    },
  ];
  return variants.map((scenario, index) => {
    const withheld = masks.has(family.key) && index < 2
      ? ({ release: 'binding' }[scenario.control] ?? scenario.control)
      : null;
    const { event, control } = scenario;
    return {
      id: `${family.key}-${index + 1}`, family, scenario, depth: depths.get(family.key), duplicate, primary, withheld,
      reverseRelay: Boolean(n & 2),
      extraUnknown: index === 0 && compatibleCopies.has(family.key) ? 'binding'
        : event === 'pass' && n % 3 === 0 ? 'accent'
        : event === 'block' && ['visibility', 'release', 'binding'].includes(control) && n % 3 === 0 ? 'permission'
          : null,
      absentAccent: n % 5 === 0,
    };
  });
});

export const domains = {
  permission: [true, false],
  visibility: [true, false],
  binding: ['left', 'right'],
  accent: ['cool', 'warm'],
};

export const opposite = (binding) => binding === 'left' ? 'right' : 'left';

export function contract(spec) {
  const { scenario: { event, control, reversed }, primary, extraUnknown, absentAccent } = spec;
  const values = { permission: true, visibility: true, binding: primary, reversed };
  if (!absentAccent) values.accent = 'cool';
  if (event === 'block' && control !== 'release') {
    values[control] = control === 'binding' ? opposite(primary) : false;
  }
  const uncertain = event === 'unknown' ? control : extraUnknown;
  const publicValues = { ...values };
  if (uncertain) delete publicValues[uncertain];
  const completions = uncertain ? domains[uncertain].map((value) => ({ ...values, [uncertain]: value })) : [values];
  return { publicValues, uncertain, completions };
}
