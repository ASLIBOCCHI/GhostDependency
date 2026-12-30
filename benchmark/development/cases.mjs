export default [
  { family: 'd01', layout: 'direct', route: 'gate', variants: [
    { id: 'd01a', config: { enabled: true } },
    { id: 'd01b', config: { enabled: false } },
  ] },
  { family: 'd02', layout: 'nested', route: 'plain', variants: [
    { id: 'd02a', versions: ['2.0.0', '1.1.0'] },
    { id: 'd02b', versions: ['1.1.0', '2.0.0'] },
  ] },
  { family: 'd03', layout: 'hoisted', route: 'remap', variants: [
    { id: 'd03a', config: { aliases: { red: 'blue', blue: 'green' } } },
    { id: 'd03b', config: { aliases: { red: 'green', blue: 'red' } } },
  ] },
  { family: 'd04', layout: 'deep', route: 'gate', variants: [
    { id: 'd04a', config: {}, completions: [{ enabled: true }, { enabled: false }] },
    { id: 'd04b', config: { enabled: false }, hidden: ['app.cjs'] },
  ] },
];
