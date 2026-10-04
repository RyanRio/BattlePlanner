export interface BbTable {
  rows: string[][];
}

const decodeEntities = (value: string): string => value
  .replaceAll('&amp;', '&')
  .replaceAll('&lt;', '<')
  .replaceAll('&gt;', '>')
  .replaceAll('&quot;', '"')
  .replaceAll('&#039;', "'")
  .replaceAll('\u00a0', ' ');

export function plainText(value: string): string {
  return decodeEntities(value
    .replace(/\[br\]/gi, '\n')
    .replace(/\[img(?:\|[^\]]*)?\][\s\S]*?\[\/img\]/gi, '')
    .replace(/\[include=[^\]]*\]/gi, '')
    .replace(/\[tooltip=[^\]]*\]/gi, '')
    .replace(/\[\/?(?:b|i|u|center|color|tooltip)(?:=[^\]]*)?\]/gi, '')
    .replace(/\[[^\]]+\]/g, '')
    .replace(/\r/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim());
}

export function extractType(value: string): string | null {
  return value.match(/\[type=([^|\]]+)/i)?.[1]?.toLowerCase() ?? null;
}

export function extractTables(value: string): BbTable[] {
  return [...value.matchAll(/\[table(?:\|[^\]]*)?\]([\s\S]*?)\[\/table\]/gi)].map((table) => ({
    rows: [...table[1]!.matchAll(/\[tr(?:\|[^\]]*)?\]([\s\S]*?)\[\/tr\]/gi)].map((row) =>
      [...row[1]!.matchAll(/\[(?:td|th)(?:\|[^\]]*)?\]([\s\S]*?)\[\/(?:td|th)\]/gi)]
        .map((cell) => cell[1]!.trim())),
  }));
}

export function anchoredSection(value: string, anchor: string, nextAnchor?: string): string {
  const startPattern = new RegExp(`\\[ancre=${anchor}\\]`, 'i');
  const start = value.search(startPattern);
  if (start < 0) return '';
  const remainder = value.slice(start);
  if (nextAnchor) {
    const end = remainder.search(new RegExp(`\\[ancre=${nextAnchor}\\]`, 'i'));
    if (end > 0) return remainder.slice(0, end);
  }
  return remainder;
}

export function headedSections(value: string): Array<{ heading: string; body: string }> {
  const matches = [...value.matchAll(/\[h3\]([\s\S]*?)\[\/h3\]/gi)];
  return matches.map((match, index) => ({
    heading: plainText(match[1]!),
    body: value.slice(match.index! + match[0].length, matches[index + 1]?.index ?? value.length),
  }));
}
