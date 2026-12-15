// Screen actions use the text transport to notify the agent. They are not speech.
export function isTravelUpdate(text: string) {
  return /^(Trip revision \d+\. |Travel operation \S+ has updated\. Call get_travel_status )/.test(text.trim());
}

type Line = { uid: string | number; turn_id?: string | number; text?: string };

// Reseller transcripts can contain a compacted Markdown list with no line breaks.
// Limit cleanup to assistant text and keep literal amounts, times and references.
function plainSpeech(text: string) {
  return text
    .replace(/\[([^\]]+)\]\(https?:\/\/[^)]+\)/gi, '$1')
    .replace(/^\s*(?:#{1,6}\s+|>\s*|[-*•]\s+|\d+[.)]\s+)/gm, '')
    .replace(/:1[.)]\s+(?=\*\*|__)/g, ': ')
    .replace(/:\s*[-•]\s+(?=\*\*|__)/g, ': ')
    .replace(/\s*[-•]\s+(?=\*\*|__)/g, ' · ')
    .replace(/([:!?])(?=\*\*|__)/g, '$1 ')
    .replace(/([a-z0-9)])(?:\*\*|__)(?=[A-Z][^*\n]{0,40}:)/g, '$1 · ')
    .replace(/\*{2,}|__|~~|`+/g, '')
    .replace(/(^|\s)[*_]([^*_\n]+)[*_](?=\s|[.,!?]|$)/g, '$1$2')
    .replace(/\b([A-Z0-9]{3,})([A-Z][a-z]{2,})\b/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim();
}

// A turn may arrive as a cumulative transcript, a correction, or overlapping
// segments. Match whole words so that short substrings inside prices survive.
function mergeSpeech(previous: string, next: string) {
  if (next.startsWith(previous)) return next;
  if (previous.endsWith(' ' + next)) return previous;
  const left = previous.split(/\s+/);
  const right = next.split(/\s+/);
  let prefix = 0;
  while (prefix < Math.min(left.length, right.length) && left[prefix] === right[prefix]) prefix++;
  if (prefix >= 2 && prefix >= left.length / 2 && right.length > prefix) return next;
  for (let size = Math.min(left.length, right.length); size > 0; size--) {
    if (left[left.length - size] !== right[0]) continue;
    if (left.slice(-size).every((word, i) => word === right[i])) {
      return [...left, ...right.slice(size)].join(' ');
    }
  }
  return previous + ' ' + next;
}

export function travelConversation<T extends Line>(lines: T[], agentUid: string) {
  const transcript: (T & { text: string })[] = [];
  for (const line of lines) {
    const raw = line.text?.trim();
    if (!raw || isTravelUpdate(raw)) continue;
    const text = String(line.uid) === agentUid ? plainSpeech(raw) : raw;
    if (!text) continue;
    const last = transcript.at(-1);
    if (last && last.uid === line.uid && line.turn_id != null && line.turn_id === last.turn_id) {
      transcript[transcript.length - 1] = { ...line, text: mergeSpeech(last.text, text) };
    } else {
      transcript.push({ ...line, text });
    }
  }
  const isAgent = (line: Line) => String(line.uid) === agentUid;
  const last = transcript.at(-1);
  const previous = transcript.at(-2);
  const showPair = last && isAgent(last) && previous && !isAgent(previous);
  const captions = transcript.slice(showPair ? -2 : -1).map(line => ({
    role: isAgent(line) ? 'agent' as const : 'user' as const,
    turn: line.turn_id,
    text: line.text,
  }));
  return { transcript, captions };
}

export function latestExchange(lines: Line[], agentUid: string) {
  return travelConversation(lines, agentUid).captions;
}
