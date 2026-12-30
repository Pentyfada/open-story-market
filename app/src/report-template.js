// The one layout every script report follows. Used for test reads now, and paid reports next.
export const AREAS = ['Concept', 'Structure', 'Characters', 'Dialogue', 'Pacing', 'Format and clarity'];
export const VERDICTS = ['Ready for buyers', 'Nearly ready', 'Needs more work'];
export const PARTS = [
  ['logline', 'Logline', 'The story in one or two sentences, as you understood it.', 400],
  ['summary', 'Summary', 'What happens, in up to 200 words.', 1600],
  ['strengths', 'Strengths', 'Three things that work, with page references.', 2000],
  ['fixes', 'Priority fixes', 'The three changes that would help most, and why.', 2000],
  ['market', 'Market fit', 'Likely audience, comparable kinds of story and production scale.', 1000],
  ['next', 'Next steps', 'A short, encouraging action list.', 1000],
];

// Quick notes use the first four parts and the next steps: no market fit, scores or verdict.
export const partsFor = (type) => (type === 'quick' ? PARTS.filter(([key]) => key !== 'market') : PARTS);

/** Returns { report } or { error }. */
export function readReport(body, type = 'full') {
  const report = { scores: [], conflicts: String(body.conflicts ?? '').trim().slice(0, 300) };
  for (const [key, label, , max] of partsFor(type)) {
    report[key] = String(body[key] ?? '').trim();
    if (!report[key]) return { error: `Fill in: ${label}.` };
    if (report[key].length > max) return { error: `${label} is too long.` };
  }
  if (report.summary.split(/\s+/).length > 200) return { error: 'Keep the summary to 200 words.' };
  if (type === 'quick') return { report };
  for (let i = 0; i < AREAS.length; i++) {
    const score = Number(body[`score${i}`]);
    const comment = String(body[`comment${i}`] ?? '').trim().slice(0, 300);
    if (!Number.isInteger(score) || score < 1 || score > 5 || !comment) return { error: `Give ${AREAS[i]} a score and a comment.` };
    report.scores.push({ score, comment });
  }
  if (!VERDICTS.includes(body.verdict)) return { error: 'Choose a verdict.' };
  report.verdict = body.verdict;
  return { report };
}
