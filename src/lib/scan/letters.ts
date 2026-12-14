/** The letters the reading model can give, from the list in its settings file. */
export function parseLetters(settings: string): string[] {
  const list = settings.slice(settings.indexOf('character_dict:')).split('\n').slice(1);
  const letters: string[] = [];
  for (const line of list) {
    const item = /^\s*- (.*)$/.exec(line.replace(/\r$/, ''));
    if (!item) break;
    const value = item[1]!;
    if (/^'.*'$/s.test(value)) letters.push(value.slice(1, -1).replaceAll("''", "'"));
    else if (/^".*"$/s.test(value)) letters.push(JSON.parse(value) as string);
    else letters.push(value);
  }
  return [...letters, ' '];
}

/**
 * The text of one line, from the model's scores for each letter at each step along it.
 * Score 0 means "no new letter here", and the same letter twice in a row is one letter that spans two steps.
 */
export function decodeLine(scores: Float32Array, steps: number, letters: string[]): { text: string; sure: number } {
  const choices = scores.length / steps;
  let text = '';
  let total = 0;
  let count = 0;
  let last = 0;
  for (let step = 0; step < steps; step++) {
    let best = 0;
    for (let i = 1; i < choices; i++) if (scores[step * choices + i]! > scores[step * choices + best]!) best = i;
    if (best && best !== last) {
      text += letters[best - 1] ?? '';
      total += scores[step * choices + best]!;
      count++;
    }
    last = best;
  }
  return { text, sure: count ? total / count : 0 };
}
