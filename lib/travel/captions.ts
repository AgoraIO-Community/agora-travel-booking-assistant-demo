// Screen actions use the text transport to notify the agent. They are not speech.
export function isTravelUpdate(text: string) {
  return /^(Trip revision \d+\. |Travel operation \S+ has updated\. Call get_travel_status )/.test(text.trim());
}

type Line = { uid: string | number; turn_id?: string | number; text?: string };

export function latestExchange(lines: Line[], agentUid: string) {
  const turns: { role: 'agent' | 'user'; text: string; turn?: Line['turn_id'] }[] = [];
  for (const line of lines) {
    const role = String(line.uid) === agentUid ? 'agent' : 'user';
    const text = line.text?.trim();
    if (!text || isTravelUpdate(text)) continue;
    const last = turns.at(-1);
    if (last && last.role === role && line.turn_id != null && line.turn_id === last.turn) {
      if (!last.text.endsWith(text)) last.text = text.startsWith(last.text) ? text : last.text + ' ' + text;
    } else turns.push({ role, text, turn: line.turn_id });
  }
  return turns.slice(turns.at(-1)?.role === 'agent' && turns.at(-2)?.role === 'user' ? -2 : -1);
}
