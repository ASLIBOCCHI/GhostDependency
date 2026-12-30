import { LABELS } from '../evaluation/labels.mjs';

export function classifyResponse(attempt, ids) {
  if (!attempt?.issued) return { status: 'unattempted', error: attempt?.error ?? 'No provider request' };
  if (attempt.status !== 200) return { status: 'failed', error: attempt.error ?? `HTTP ${attempt.status}` };
  let prediction;
  try {
    const json = JSON.parse(attempt.raw);
    const choice = json?.choices?.[0];
    if (choice?.finish_reason !== 'stop' || choice.message?.tool_calls?.length) {
      return { status: 'invalid', error: 'Completion did not finish with a normal stop' };
    }
    prediction = JSON.parse(choice.message.content);
  } catch {
    return { status: 'invalid', error: 'Response or message was not valid JSON' };
  }
  const keys = ['assessment', 'evidence_ids', 'rationale', 'uncertainty'];
  if (!prediction || JSON.stringify(Object.keys(prediction).sort()) !== JSON.stringify(keys)) {
    return { status: 'invalid', error: 'Unexpected response keys' };
  }
  const cited = prediction.evidence_ids;
  const validText = (value) => typeof value === 'string' && value.trim().length > 0 && value.length <= 500;
  if (!LABELS.includes(prediction.assessment) || !Array.isArray(cited) || !cited.length || cited.length > 12 ||
    new Set(cited).size !== cited.length || cited.some((id) => !ids.has(id)) ||
    !validText(prediction.rationale) || !validText(prediction.uncertainty)) {
    return { status: 'invalid', error: 'Invalid assessment, evidence IDs, rationale or uncertainty' };
  }
  return { status: 'ok', prediction };
}
