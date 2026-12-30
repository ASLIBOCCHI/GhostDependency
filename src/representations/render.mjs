import assert from 'node:assert/strict';

export function render(record, style) {
  assert.ok(style === 'text' || style === 'graph');
  const rows = record.nodes.map(({ id, kind, value, source }) => `${id} | ${kind} | ${JSON.stringify(value)} | ${source}`);
  for (const { id, from, kind, to, value, source } of record.edges) {
    const relation = style === 'text' ? `From ${from} to ${to}` : `${from} -> ${to}`;
    rows.push(`${id} | ${relation} | ${kind} | ${JSON.stringify(value)} | ${source}`);
  }
  return [`Evidence schema ${record.schema}`, ...rows].join('\n');
}

export function parse(rendered, style) {
  const [header, ...lines] = rendered.split('\n');
  const record = { schema: Number(header.replace('Evidence schema ', '')), nodes: [], edges: [] };
  for (const line of lines) {
    const [id, ...rest] = line.split(' | ');
    if (id.startsWith('N')) {
      const [kind, value, source] = rest;
      record.nodes.push({ id, kind, value: JSON.parse(value), source });
    } else {
      const [relation, kind, value, source] = rest;
      const pattern = style === 'text' ? /^From (N\d+) to (N\d+)$/ : /^(N\d+) -> (N\d+)$/;
      const [, from, to] = relation.match(pattern);
      record.edges.push({ id, from, kind, to, value: JSON.parse(value), source });
    }
  }
  return record;
}

export function equivalentRepresentations(record) {
  const text = render(record, 'text');
  const graph = render(record, 'graph');
  assert.deepEqual(parse(text, 'text'), record);
  assert.deepEqual(parse(graph, 'graph'), record);
  const sizes = [Buffer.byteLength(text), Buffer.byteLength(graph)];
  assert.ok(Math.max(...sizes) / Math.min(...sizes) <= 1.15, 'Paired evidence exceeds byte budget ratio');
  assert.ok(Math.max(...sizes) <= 9_000, 'Evidence exceeds the per-request byte cap');
  return { text, graph };
}
