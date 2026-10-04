import type { StructuredPair } from '../domain/structured-pair.js';

const MAGIC = 254;
const MAGIC_WITH_GEARS = 253;

export interface PomaToolsSnapshotPair {
  trainerId: string;
  level: number;
  moveLevel: number;
  bonusLevel: number;
  superawakeningLevel: number;
  potential: number;
  rarity: number;
  exRoleEnabled: boolean;
  gear: { hp: number; attack: number; defense: number; specialAttack: number; specialDefense: number; speed: number };
  selectedGridIndices: number[];
}

export interface ImportedPomaToolsGrid extends PomaToolsSnapshotPair {
  pairId: string;
  pairName: string;
  selectedGridCellIds: number[];
}

function encodedData(linkOrData: string): string {
  const trimmed = linkOrData.trim();
  if (!trimmed.includes('data=')) return trimmed;
  const match = trimmed.match(/[?&]data=([^&#]+)/);
  if (!match) throw new Error('PoMaTools link has no data parameter.');
  return decodeURIComponent(match[1]!);
}

export function decodePomaToolsSnapshot(linkOrData: string): PomaToolsSnapshotPair[] {
  const normalized = encodedData(linkOrData).replace(/-/g, '+').replace(/_/g, '/');
  const binary = globalThis.atob(normalized);
  const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
  const magic = bytes[0];
  if (magic !== MAGIC && magic !== MAGIC_WITH_GEARS) throw new Error(`Unsupported PoMaTools snapshot format ${magic ?? 'empty'}.`);
  const hasGears = magic === MAGIC_WITH_GEARS;
  let offset = 1;
  const take = () => {
    const value = bytes[offset++];
    if (value === undefined) throw new Error('Truncated PoMaTools snapshot.');
    return value;
  };
  const take16 = () => take() << 8 | take();
  const count = take();
  const result: PomaToolsSnapshotPair[] = [];
  for (let slot = 0; slot < count; slot++) {
    if (take() === 0) continue;
    let trainerId = 0n;
    for (let index = 0; index < 6; index++) trainerId = trainerId << 8n | BigInt(take());
    const level = take();
    const bonusLevel = take();
    const moveLevel = Math.min(5, bonusLevel);
    const potential = take();
    const role = take();
    const rarity = role >>> 5 & 7;
    const exRoleEnabled = (role >>> 4 & 1) === 1;
    for (let index = 0; index < 4; index++) take(); // lucky skill/passive cookie id
    for (let index = 0; index < 4; index++) take(); // packed stat ranks
    take(); take(); // physical/special/sync boosts
    take(); take(); take(); // sync buff, HP%, status
    take(); // interference bit field
    const rebuffCount = take();
    for (let index = 0; index < rebuffCount; index++) { take(); take(); }
    const gear = hasGears ? {
      hp: take16(), attack: take16(), defense: take16(), specialAttack: take16(), specialDefense: take16(), speed: take16(),
    } : { hp: 100, attack: 40, defense: 40, specialAttack: 40, specialDefense: 40, speed: 40 };
    const gridCount = take();
    const selectedGridIndices = Array.from({ length: gridCount }, () => take());
    result.push({ trainerId: trainerId.toString(), level, moveLevel, bonusLevel,
      superawakeningLevel: Math.max(0, bonusLevel - 5), potential, rarity, exRoleEnabled, gear, selectedGridIndices });
  }
  return result;
}

export function importPomaToolsGrid(linkOrData: string, catalog: readonly StructuredPair[]): ImportedPomaToolsGrid[] {
  return decodePomaToolsSnapshot(linkOrData).map((snapshot) => {
    const pair = catalog.find((candidate) => candidate.id === snapshot.trainerId);
    if (!pair) throw new Error(`PoMaTools trainer ${snapshot.trainerId} is not in the local pair catalog.`);
    const selectedGridCellIds = snapshot.selectedGridIndices.map((index) => {
      const cell = pair.grid[index];
      if (!cell) throw new Error(`${pair.displayName} has no grid cell at PoMaTools index ${index}.`);
      return cell.cellId;
    });
    return { ...snapshot, pairId: pair.id, pairName: pair.displayName, selectedGridCellIds };
  });
}
