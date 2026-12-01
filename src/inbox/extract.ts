/**
 * Rules-based candidate extraction. No LLM. Each candidate carries the line it came from.
 * Patterns are deliberately conservative: false negatives are cheaper than invented memories.
 */
export interface Candidate { type: string; title: string; content: string; confidence: number; line: number; rule: string }

const RULES: { rule: string; type: string; re: RegExp; confidence: number }[] = [
  { rule: 'decision-label', type: 'decision', re: /^\s*(?:[-*]\s*)?(?:\*\*)?decision(?:\*\*)?\s*[:\-–]\s*(.{8,})$/i, confidence: 0.8 },
  { rule: 'we-decided', type: 'decision', re: /\b(?:we|i)\s+(?:have\s+)?decided\s+(?:to\s+|that\s+)?(.{8,})$/i, confidence: 0.7 },
  { rule: 'lesson-label', type: 'lesson', re: /^\s*(?:[-*]\s*)?(?:\*\*)?(?:lesson(?: learned)?|takeaway)(?:\*\*)?\s*[:\-–]\s*(.{8,})$/i, confidence: 0.75 },
  { rule: 'preference', type: 'preference', re: /\bi\s+(?:always\s+|strongly\s+)?prefer\s+(.{5,})$/i, confidence: 0.7 },
  { rule: 'goal-label', type: 'goal', re: /^\s*(?:[-*]\s*)?(?:\*\*)?goal(?:\*\*)?\s*[:\-–]\s*(.{8,})$/i, confidence: 0.75 },
  { rule: 'bug-cause', type: 'problem', re: /^\s*(?:[-*]\s*)?(?:\*\*)?(?:bug|issue|problem)(?:\*\*)?\s*[:\-–]\s*(.{8,})$/i, confidence: 0.7 },
  { rule: 'fix-label', type: 'solution', re: /^\s*(?:[-*]\s*)?(?:\*\*)?(?:fix|solution|resolved)(?:\*\*)?\s*[:\-–]\s*(.{8,})$/i, confidence: 0.7 },
  { rule: 'fact-label', type: 'fact', re: /^\s*(?:[-*]\s*)?(?:\*\*)?(?:fact|note)(?:\*\*)?\s*[:\-–]\s*(.{8,})$/i, confidence: 0.65 },
  { rule: 'todo', type: 'task', re: /^\s*(?:[-*]\s*)?(?:\[ \]\s*|todo\s*[:\-–]\s*)(.{5,})$/i, confidence: 0.8 },
  { rule: 'remember', type: 'observation', re: /^\s*(?:[-*]\s*)?remember(?: that)?\s*[:\-–]?\s*(.{8,})$/i, confidence: 0.7 },
];

export function extractCandidates(text: string): Candidate[] {
  const out: Candidate[] = [];
  let inFence = false;
  text.split('\n').forEach((raw, i) => {
    if (/^\s*(```|~~~)/.test(raw)) { inFence = !inFence; return; }
    if (inFence) return;
    for (const r of RULES) {
      const m = r.re.exec(raw);
      if (!m) continue;
      const content = m[1].trim().replace(/\s+/g, ' ').replace(/\*\*$/, '');
      if (content.length > 600) continue;
      out.push({ type: r.type, title: content.length > 90 ? content.slice(0, 87).replace(/\s+\S*$/, '') + '…' : content.replace(/[.;]$/, ''), content, confidence: r.confidence, line: i + 1, rule: r.rule });
      break;
    }
  });
  return out;
}
