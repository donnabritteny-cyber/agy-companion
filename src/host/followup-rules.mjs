/**
 * Ultra-lightweight, zero-LLM rule matcher for explicit line-start follow-up prefixes only.
 * Conversational phrases ("先记一下这个思路") are handled contextually by the AI via MCP.
 */

const PREFIX_RE = /^(?:TODO|FOLLOW[- ]?UP|MEMO|待办|跟进|备忘)\s*[:：]\s*(.+)$/i;

function stripCodeBlocks(text) {
  return String(text || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`\n]+`/g, ' ');
}

function cleanTitle(raw, maxLen = 88) {
  const singleLine = String(raw || '')
    .replace(/\r?\n+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s\-–—,:：;；"'`]+|[\s\-–—,:：;；"'`]+$/g, '')
    .trim();
  if (singleLine.length <= maxLen) return singleLine;
  return singleLine.slice(0, maxLen - 1).trimEnd() + '…';
}

/**
 * Inspect a single user prompt and extract a follow-up title only when an explicit line-start prefix matches.
 */
export function detectFollowupCandidate(rawText) {
  const cleaned = stripCodeBlocks(rawText).trim();
  if (!cleaned || cleaned.length < 4) {
    return { matched: false, title: '', trigger: '' };
  }

  const lines = cleaned.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  for (const line of lines) {
    const m = PREFIX_RE.exec(line);
    if (m && m[1]) {
      const title = cleanTitle(m[1]);
      if (title.length >= 3) {
        return { matched: true, title, trigger: 'prefix' };
      }
    }
  }

  return { matched: false, title: '', trigger: '' };
}
