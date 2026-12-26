// Runs attacks recorded from the PoMaTools calculator (scripts/pomatools-compare/collect.js) through this engine.
// See docs/POMATOOLS_COMPARISON.md.
import type { AttackEvaluation, PairBuildSelection } from '../domain/scenario.js';
import type { StructuredPair } from '../domain/structured-pair.js';
import { pairInForm } from '../engine/forms.js';
import { evaluateAttack, type MechanicsLookup } from '../engine/scenario.js';

export interface RecordedBuild {
  /** Level, PoMaTools bonus level (1-5 move level, 6-10 Superawakening), potential, EX, EX role. */
  lv: number; bl: number; pot: number; ex: number; xr: number;
  /** Selected grid cells as indices into the pair's grid. */
  grid: number[];
}

export interface RecordedState {
  /** User HP %, Attack / Sp. Atk / Defense / Sp. Def / Speed ranks, flat offensive gear. */
  hp: number; ra: number; rs: number; rd: number; rsd: number; rsp: number; g: number;
  /** Physical / Special / Sync Moves ↑ Next ranks and sync buffs. */
  bp: number; bs: number; by: number; sb: number;
  /** Target Defense and Sp. Def, their ranks, stat reduction mitigation in tenths, targets hit. */
  d: number; td: number; ts: number; slr: number; tc: number;
  /** Critical hit, super-effective type, Supereffective ↑ Next, rebuff type and rank. */
  cr: number; se: number; seu: number; rbT: number; rb: number;
  /** Weather, terrain or zone: `b` is the engine's own value. */
  f: { k: 'w' | 't' | 'z'; b: string | number; ex: boolean } | null;
  /** Move and sync gear %, target status condition. */
  gm: number; gs: number; ab: string | null;
}

/** moveId, isSync, power, attack, defense, environment, passive %, base multiplier, own-text power %, independent multiplier, min, max. */
export type RecordedAttack = [number, 0 | 1, number, number, number, number, number, number, number, number, number, number, ...unknown[]];

export interface RecordedCase {
  p: string;
  b: RecordedBuild;
  st: RecordedState;
  t: Array<{ p: string; b: RecordedBuild }>;
  /** Attacks with every passive switched off (base formula only). */
  F: RecordedAttack[];
  /** The same attacks with passives. */
  P?: RecordedAttack[];
}

const STATUS: Record<string, string> = { 灼傷: 'burned', 麻痺: 'paralyzed', 劇毒: 'badly poisoned', 睡眠: 'asleep' };

const emptyPartner = (index: number): PairBuildSelection => ({
  pair: { id: `empty-${index}`, displayName: 'Empty slot', roleId: 2, typeId: 0, exRoleId: null, rarity: 5, moves: [], syncMove: null,
    passiveSkillIds: [], teamSkills: [], grid: [], stats: { maxLevel: {} } } as unknown as StructuredPair,
  moveLevel: 5, selectedGridCellIds: [], gear: { attack: 0, specialAttack: 0 },
});

function buildOf(pair: StructuredPair, b: RecordedBuild, st?: RecordedState): PairBuildSelection {
  // The recordings have 20/20 potential on top of 6★ EX, which game pairs don't get (docs/POMATOOLS_COMPARISON.md): flat stats like gear.
  const sixStarPotential = b.ex === 1 ? b.pot * (pair.rarity === 5 ? 2 : 1) : 0;
  // The calculator counts whatever cells are switched on, and recordings from before 2026-12-24 have free cells on without a connection
  // to the center, or teach an Academy pair more than three moves. This compares damage, not grids: exactly the recorded cells count.
  const grid = b.grid.map((index) => { const { learnsMoveId: _, ...cell } = pair.grid[index]!; return { ...cell, x: 0, y: 0, z: 0 }; });
  return {
    pair: { ...pair, grid }, level: b.lv, potential: b.pot, moveLevel: Math.min(5, b.bl) as 1 | 2 | 3 | 4 | 5,
    superawakeningLevel: Math.max(0, b.bl - 5) as 0 | 1 | 2 | 3 | 4 | 5, isEx: b.ex === 1, exRoleUnlocked: b.xr === 1,
    selectedGridCellIds: grid.map((cell) => cell.cellId),
    gear: { attack: (st?.g ?? 0) + sixStarPotential, specialAttack: (st?.g ?? 0) + sixStarPotential, moveDamagePercent: st?.gm ?? 0, syncDamagePercent: st?.gs ?? 0 },
  };
}

/** This engine's result for a recorded attack, or null when the local data has no such move (e.g. a later evolution's). */
export function evaluateRecordedAttack(recorded: RecordedCase, attack: RecordedAttack, pairs: ReadonlyMap<string, StructuredPair>,
  mechanics: MechanicsLookup, withPassives: boolean): AttackEvaluation | null {
  const base = pairs.get(recorded.p);
  if (!base) throw new Error(`Pair ${recorded.p} is not in the local data.`);
  const [moveId, isSync] = attack;
  const move = [...base.moves, base.syncMove].find((candidate) => candidate?.id === moveId);
  if (!move) return null;
  const { st } = recorded;
  const mega = isSync ? base.forms?.find((form) => form.kind === 'mega')?.name : undefined;
  const partners = recorded.t.map((mate) => buildOf(pairs.get(mate.p)!, mate.b));
  while (partners.length < 2) partners.push(emptyPartner(partners.length));
  const field = st.f;
  const variant = field?.ex ? 'ex' as const : 'normal' as const;
  return evaluateAttack({
    focal: buildOf(pairInForm(base, mega), recorded.b, st), partners: [partners[0]!, partners[1]!], moveId,
    enemy: { defense: st.d, specialDefense: st.d, defenseRank: st.td, specialDefenseRank: st.ts,
      typeRebuffRanks: st.rb ? { [st.rbT]: st.rb } : {}, currentHPPercent: 100, syncBuffRanks: 0, statReductionMitigation: st.slr / 10, conditions: st.ab ? [STATUS[st.ab]!] : [] },
    state: {
      currentHPPercent: st.hp, attackRank: st.ra, specialAttackRank: st.rs, defenseRank: st.rd, specialDefenseRank: st.rsd,
      speedRank: st.rsp, criticalRateRank: 3, moveGaugeUsed: 6, critical: st.cr === 1, syncBuffRanks: st.sb,
      weather: field?.k === 'w' ? field.b as 'sun' | 'rain' : 'none', weatherVariant: variant,
      terrainTypeId: field?.k === 't' ? field.b as number : null, terrainVariant: variant,
      zoneTypeId: field?.k === 'z' ? field.b as number : null, zoneVariant: variant,
      superEffective: st.se !== 0 && move.typeId === st.se, superEffectiveUpNext: st.seu === 1,
      physicalMovesUpNext: st.bp, specialMovesUpNext: st.bs, syncMoveUpNext: st.by, targetCount: st.tc as 1 | 2 | 3,
      ignoreAoeDecay: false, weaknessTypeId: st.se, syncsUsed: 0,
    },
  }, withPassives ? mechanics : { gridAbilities: mechanics.gridAbilities, passives: new Map() });
}
