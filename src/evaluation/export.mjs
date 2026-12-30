import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { conditionNames } from './metrics.mjs';

export async function output(file, content) {
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, content, 'utf8');
}

export async function csv(file, rows, fields = [...new Set(rows.flatMap(Object.keys))]) {
  const escape = (value) => {
    if (value === undefined || value === null) return '';
    const text = String(value);
    return /[,"\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  };
  const lines = [fields.join(','), ...rows.map((row) => fields.map((field) => escape(row[field])).join(','))];
  await output(file, `${lines.join('\n')}\n`);
}

const escapeXml = (str) => String(str).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const palette = { first: '#23776F', second: '#674B90', background: '#FFFFFF', ink: '#172535', grid: '#CFD7DE' };

export function chart(metrics, { title, subtitle, keys, caption, tokenScale = false }) {
  const width = 920;
  const plot = { left: 244, top: 112, width: 530, gap: 85 };
  const conditions = Object.keys(conditionNames).filter((condition) => metrics.some((row) => row.condition === condition && keys.some(([key]) => key === row.metric)));
  const height = plot.top + plot.gap * conditions.length + 105;
  const values = metrics.filter(({ metric, value }) => keys.some(([key]) => key === metric) && value !== null);
  const tokenMax = Math.max(1, ...values.map(({ value }) => value));
  const power = 10 ** Math.floor(Math.log10(tokenMax));
  const axisMax = tokenScale ? Math.ceil(tokenMax / power) * power : 1;
  const ticks = Array.from({ length: 6 }, (_, index) => {
    const frac = index / 5;
    const x = plot.left + frac * plot.width;
    const y = plot.top + plot.gap * conditions.length;
    const label = tokenScale ? Math.round(frac * axisMax).toLocaleString('en-US') : `${20 * index}%`;
    return `<line x1="${x}" y1="${plot.top - 8}" x2="${x}" y2="${y}" stroke="${palette.grid}"/><text x="${x}" y="${y + 20}" text-anchor="middle" font-size="13">${label}</text>`;
  });
  const bars = conditions.flatMap((condition, row) => {
    const y = plot.top + row * plot.gap;
    const name = `<text x="30" y="${y + 28}" font-size="17" font-weight="650">${condition} · ${conditionNames[condition]}</text>`;
    const series = keys.map(([key], index) => {
      const record = metrics.find((item) => item.condition === condition && item.metric === key);
      const yBar = y + 12 + index * 27;
      const color = index === 0 ? palette.first : palette.second;
      if (record?.value === null || record?.value === undefined) {
        return `<text x="${plot.left + 6}" y="${yBar + 13}" fill="${color}" font-size="14">Unavailable</text>`;
      }
      const length = record.value / axisMax * plot.width;
      const label = tokenScale ? record.value.toLocaleString('en-US') : `${record.numerator}/${record.denominator}`;
      return `<rect x="${plot.left}" y="${yBar}" width="${length}" height="19" rx="2" fill="${color}"/><text x="${plot.left + length + 7}" y="${yBar + 14}" font-size="14">${label}</text>`;
    });
    return [name, ...series];
  });
  const legend = keys.map(([, label], index) => {
    const x = 30 + index * 375;
    const y = height - 49;
    return `<rect x="${x}" y="${y - 12}" width="16" height="16" rx="2" fill="${index ? palette.second : palette.first}"/><text x="${x + 23}" y="${y}" font-size="15">${escapeXml(label)}</text>`;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-labelledby="title desc">
<title id="title">${escapeXml(title)}</title><desc id="desc">${escapeXml(subtitle)}. ${escapeXml(caption)}</desc>
<rect width="${width}" height="${height}" fill="${palette.background}"/>
<g font-family="Arial, Helvetica, sans-serif" fill="${palette.ink}">
<text x="30" y="45" font-size="29" font-weight="700">${escapeXml(title)}</text>
<text x="30" y="75" font-size="16">${escapeXml(subtitle)}</text>
${[...ticks, ...bars, ...legend].join('\n')}
<text x="30" y="${height - 19}" font-size="13">${escapeXml(caption)}</text>
</g>
</svg>\n`;
}

export function markdownTable(headings, rows) {
  return [headings, headings.map(() => '---'), ...rows].map((row) => `| ${row.join(' | ')} |`).join('\n');
}
