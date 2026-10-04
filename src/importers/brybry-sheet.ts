import { basename } from 'node:path';
import type { ImportWarning, Move, NormalizedPair, PairForm, PowerRange, Stats, SyncMove, TextEffect } from '../domain/pair.js';
import { anchoredSection, extractTables, extractType, headedSections, plainText } from './bbcode.js';

const STAT_KEYS: Record<string, keyof Stats> = {
  hp: 'hp', attack: 'attack', defense: 'defense',
  'sp. atk.': 'specialAttack', 'sp. def.': 'specialDefense', speed: 'speed',
};

function numberFrom(value: string): number | null {
  const match = plainText(value).match(/\d+/);
  return match ? Number(match[0]) : null;
}

function powerFrom(value: string): PowerRange | null {
  const numbers = plainText(value).match(/\d+/g)?.map(Number) ?? [];
  if (numbers.length === 0) return null;
  return { min: numbers[0]!, max: numbers[1] ?? numbers[0]! };
}

function parseCategory(value: string): Move['category'] {
  const category = extractType(value);
  if (category === 'physique') return 'physical';
  if (category === 'special') return 'special';
  if (category === 'statut') return 'status';
  return 'unknown';
}

function usesFrom(value: string): number | null {
  const text = plainText(value);
  if (text === '–' || text === '-') return null;
  return numberFrom(value);
}

function gaugeFrom(value: string): number | null {
  const imageValue = value.match(/jauge-capa-(\d+)\.png/i)?.[1];
  return imageValue ? Number(imageValue) : numberFrom(value);
}

function parseMoveRow(row: string[]): Move | null {
  if (row.length < 9) return null;
  const name = plainText(row[0]!);
  if (!name || name === 'Nom') return null;
  return {
    name,
    type: extractType(row[1]!),
    category: parseCategory(row[2]!),
    power: powerFrom(row[3]!),
    accuracy: numberFrom(row[4]!),
    gauge: gaugeFrom(row[5]!),
    target: plainText(row[6]!),
    description: plainText(row[7]!),
    uses: usesFrom(row[8]!),
  };
}

function parseStats(content: string, warnings: ImportWarning[], source: string): Map<string, PairForm['stats']> {
  const result = new Map<string, PairForm['stats']>();
  for (const table of extractTables(content)) {
    const formName = plainText(table.rows[0]?.[0] ?? '');
    const values: Partial<Record<keyof Stats, [number, number]>> = {};
    for (const row of table.rows) {
      const key = STAT_KEYS[plainText(row[0] ?? '').toLowerCase()];
      const first = numberFrom(row[1] ?? '');
      const second = numberFrom(row[2] ?? '');
      if (key && first !== null && second !== null) values[key] = [first, second];
    }
    const keys = Object.values(STAT_KEYS);
    if (formName && keys.every((key) => values[key])) {
      result.set(formName, {
        fiveStar: Object.fromEntries(keys.map((key) => [key, values[key]![0]])) as unknown as Stats,
        fiveStarPlus: Object.fromEntries(keys.map((key) => [key, values[key]![1]])) as unknown as Stats,
      });
    }
  }
  if (result.size === 0) warnings.push({ code: 'missing-stats', message: 'No complete form stat table parsed.', source });
  return result;
}

function parsePassives(body: string): TextEffect[] {
  const table = extractTables(body)[0];
  if (!table) return [];
  return table.rows.flatMap((row) => {
    if (row.length !== 2) return [];
    const name = plainText(row[0]!);
    const description = plainText(row[1]!);
    if (!name || name === 'Nom' || name.includes('Talents passifs')) return [];
    return [{ name, description, structured: false as const }];
  });
}

function parseMoves(body: string): Move[] {
  const table = extractTables(body).find((candidate) => candidate.rows.some((row) => row.length >= 9));
  return table?.rows.map(parseMoveRow).filter((move): move is Move => move !== null) ?? [];
}

function parseSyncMove(content: string): SyncMove | null {
  const table = extractTables(content).find((candidate) =>
    candidate.rows.some((row) => plainText(row[0] ?? '').includes('Capacité Duo')));
  const row = table?.rows.find((candidate) => candidate.length >= 7 && plainText(candidate[0] ?? '') !== 'Nom');
  if (!row) return null;
  return {
    name: plainText(row[0]!), type: extractType(row[1]!), category: parseCategory(row[2]!),
    power: powerFrom(row[3]!), target: 'An opponent', description: plainText(row[4]!),
    exEffect: plainText(row[5]!) === 'undefined' ? null : plainText(row[5]!),
    exRoleEffect: plainText(row[6]!) || null,
  };
}

export function parseBrybrySheet(content: string, filename: string): NormalizedPair {
  const source = basename(filename);
  const warnings: ImportWarning[] = [];
  const displayName = plainText(content.match(/\[title\][^>]*>\s*([\s\S]*?)\[\/title\]/i)?.[1] ?? source.replace(/\.txt$/i, ''));
  const [trainerName = displayName, pokemonPart = ''] = displayName.split(/\s+&\s+/, 2);
  const pokemonNames = pokemonPart.split(',').map((name) => name.trim()).filter(Boolean);

  const overview = extractTables(content)[0];
  const metadataRow = overview?.rows.find((row) => row.length >= 6 && row.some((cell) => /images\/roles\//i.test(cell)));
  const role = metadataRow ? metadataRow[0]!.match(/images\/roles\/([^/.]+)/i)?.[1] ?? null : null;
  const type = metadataRow ? extractType(metadataRow[2]!) : null;
  const weakness = metadataRow ? extractType(metadataRow[3]!) : null;

  const stats = parseStats(anchoredSection(content, 'stats', 'talents'), warnings, source);
  const passiveSections = new Map(headedSections(anchoredSection(content, 'talents', 'capacites')).map((section) => [section.heading, parsePassives(section.body)]));
  const moveSections = new Map(headedSections(anchoredSection(content, 'capacites', 'plateau')).map((section) => [section.heading, parseMoves(section.body)]));
  const formNames = new Set([...stats.keys(), ...passiveSections.keys(), ...moveSections.keys()]);
  const forms: PairForm[] = [...formNames].map((name) => ({
    name,
    stats: stats.get(name)!,
    passiveSkills: passiveSections.get(name) ?? [],
    moves: moveSections.get(name) ?? [],
  })).filter((form) => form.stats !== undefined);

  if (forms.some((form) => form.moves.length === 0)) warnings.push({ code: 'missing-form-moves', message: 'At least one stat form has no parsed move table.', source });
  if (forms.some((form) => form.passiveSkills.length === 0)) warnings.push({ code: 'missing-form-passives', message: 'At least one stat form has no parsed passive table.', source });
  if (content.includes('A_MODIFIER')) warnings.push({ code: 'source-placeholder', message: 'Source contains presentation placeholder A_MODIFIER.', source });

  const gridSection = anchoredSection(content, 'plateau');
  const gridNodeCount = extractTables(gridSection).flatMap((table) => table.rows)
    .filter((row) => row.length >= 5 && plainText(row[0] ?? '') !== 'Amélioration' && !/Boost$|Passive$|Move$/.test(plainText(row[0] ?? ''))).length;

  return {
    schemaVersion: 1,
    id: source.replace(/\.txt$/i, '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''),
    displayName, trainerName, pokemonNames, role, type, weakness, forms,
    syncMove: parseSyncMove(anchoredSection(content, 'capacites', 'plateau')),
    gridNodeCount,
    source: { provider: 'brybry-sheet', file: source },
    warnings,
  };
}
