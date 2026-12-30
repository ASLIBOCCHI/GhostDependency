export default [
  { family: 'e01', layout: 'direct', route: 'reject', variants: [
    { id: 'e01a', config: { deny: 'red' } }, { id: 'e01b', config: { deny: 'blue' } },
  ] },
  { family: 'e02', layout: 'hoisted', route: 'fixed', variants: [
    { id: 'e02a', config: { fixed: 'blue' } }, { id: 'e02b', config: { fixed: 'red' } },
  ] },
  { family: 'e03', layout: 'deep', route: 'foldReject', variants: [
    { id: 'e03a', config: { deny: 'BLUE' } }, { id: 'e03b', config: { deny: 'blue' } },
  ] },
  { family: 'e04', layout: 'nested', route: 'rejectFold', variants: [
    { id: 'e04a', config: { deny: 'blue' }, versions: ['2.0.0', '1.2.0'] },
    { id: 'e04b', config: { deny: 'blue' }, versions: ['2.0.0', '2.1.0'] },
  ] },
  { family: 'e05', layout: 'nested', route: 'publish', variants: [
    { id: 'e05a', config: { publish: true }, versions: ['1.2.0', '1.2.0'] },
    { id: 'e05b', config: { publish: false }, versions: ['1.2.0', '1.2.0'] },
  ] },
  { family: 'e06', layout: 'dual', route: 'choose', variants: [
    { id: 'e06a', config: { preferOuter: false }, versions: ['2.0.0', '1.2.0'] },
    { id: 'e06b', config: { preferOuter: true }, versions: ['2.0.0', '1.2.0'] },
  ] },
  { family: 'e07', layout: 'deep', route: 'remapReject', variants: [
    { id: 'e07a', config: { aliases: { red: 'blue', blue: 'green' }, deny: 'green' } },
    { id: 'e07b', config: { aliases: { red: 'blue', blue: 'green' }, deny: 'blue' } },
  ] },
  { family: 'e08', layout: 'hoisted', route: 'rejectRemap', variants: [
    { id: 'e08a', config: { aliases: { red: 'blue', blue: 'green' }, deny: 'blue' } },
    { id: 'e08b', config: { aliases: { red: 'blue', blue: 'green' }, deny: 'red' } },
  ] },
  { family: 'e09', layout: 'nested', route: 'fixed', variants: [
    { id: 'e09a', config: { fixed: 'blue' }, hidden: ['app.cjs'], versions: ['2.1.0', '1.3.0'] },
    { id: 'e09b', config: { fixed: 'red' }, hidden: ['app.cjs'], versions: ['2.1.0', '1.3.0'] },
  ] },
  { family: 'e10', layout: 'deep', route: 'remap', variants: [
    { id: 'e10a', config: {}, completions: [{ aliases: { red: 'blue' } }, { aliases: { blue: 'green' } }] },
    { id: 'e10b', config: { aliases: { blue: 'green' } } },
  ] },
  { family: 'e11', layout: 'dual', route: 'choose', variants: [
    { id: 'e11a', config: {}, versions: ['1.3.0', '2.1.0'], completions: [{ preferOuter: true }, { preferOuter: false }] },
    { id: 'e11b', config: { preferOuter: true }, versions: ['1.3.0', '2.1.0'] },
  ] },
  { family: 'e12', layout: 'direct', route: 'alternate', variants: [
    { id: 'e12a', versions: ['1.0.0'] }, { id: 'e12b', versions: ['2.0.0'] },
  ] },
];
