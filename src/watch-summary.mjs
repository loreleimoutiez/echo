import { randomBytes } from 'node:crypto';

const watchPrompt = 'Summarize this conversation for Echo in at most 200 words: goal, decisions, current status, blockers, and open questions. '
  + 'Use only the existing conversation. Do not run tools, change files, or include credentials.';

export function prepareWatchSummary(instruction = watchPrompt) {
  const token = randomBytes(5).toString('hex');
  const start = `ECHO_${token}_BEGIN`;
  const end = `ECHO_${token}_END`;
  const prompt = instruction + ' '
    + `Put "${start}" and "${end}" in separate paragraphs around the summary, with blank lines between them and the summary. Do not use quotes or code fences.`;
  return { start, end, prompt };
}

export function readWatchSummary(output, { start, end }) {
  const lines = output.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '').split('\n');
  const finish = lines.findLastIndex(line => line.trim() === end);
  if (finish < 0) return undefined;
  const begin = lines.slice(0, finish).findLastIndex(line => line.trim().replace(/^•\s+/, '') === start);
  if (begin < 0) return undefined;
  const summary = lines.slice(begin + 1, finish).map(line => line.trim()).join('\n').trim();
  return summary.slice(0, 2500).toWellFormed() || undefined;
}
