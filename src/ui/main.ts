import './styles.css';
import './rolls.css';
import './team-library.css';
import './grid-view.css';
import './mechanics-dev.css';
import type { PlannerAction, PlannerBattleState, TimedField } from '../domain/battle-state.js';
import { upgradeBattleReference, type BattleReference, type BattleReferenceV1 } from '../domain/battle-reference.js';
import type { TypedMechanic } from '../domain/mechanics.js';
import type { EnemyState, PairBuildSelection } from '../domain/scenario.js';
import type { StructuredMove, StructuredPair } from '../domain/structured-pair.js';
import { POKEMON_TYPES, STELLAR_TYPE_ID, pokemonTypeName } from '../domain/pokemon-types.js';
import { effectiveProcChance, moveStatDropMultiplier, targetProtectionBypasses, type ProcEffectKind, type TargetProtection } from '../engine/proc-chance.js';
import { LUCKY_SKILLS } from '../domain/lucky-skills.js';
import { createLibraryId, emptyTeamLibrary, parseTeamLibrary, upsertTeam, upsertBuild, resolveTeamBuilds, deleteBuild, mergeTeamLibraries,
  type SavedPairLoadout, type SavedTeam, type TeamLibrary } from '../domain/team-library.js';
import { actionTargetIds, actionsForBuilds, evaluateActionDamage, evaluateActionDamageAcross, type ActionDamageContext } from '../engine/action-damage.js';
import { applyOpponentAction, applyHpChange, applyFormChange, recordMoveMaximums, applyInterferenceEvent, applyFlinchEvent, applyStatusInfliction, advanceBattleTime, mpRefreshOutcomes, moveGaugeRefreshOutcomes, applyActionWithTeamTriggers, applyTeamEntryMechanics, initialBattleState, resolveVariableGaugeAction } from '../engine/battle-state.js';
import { enemyStatRanks, enemyWithBattleRanks } from '../engine/action-damage.js';
import { mechanicsByTeam } from '../engine/pair-mechanics.js';
import { recalculateStartingSyncBuffs } from '../engine/recalculate-sync-buffs.js';
import { resolvePassiveMechanics } from '../engine/resolve-passives.js';
import { effectiveAttackGaugeCost } from '../engine/battle-state.js';
import { validateGridSelection } from '../engine/grid.js';
import { activeGridCells } from '../engine/grid.js';
import { superawakeningBonuses } from '../engine/superawakening.js';
import { applyMechanicOverrides, emptyMechanicOverrides, parseMechanicList, parseMechanicOverrides,
  type MechanicOverrideDocument } from '../engine/mechanic-overrides.js';
import { developerNav, renderDeveloperGuide, renderMechanicsCatalog } from './developer-pages.js';
import { importPomaToolsGrid } from '../importers/pomatools-link.js';

interface MechanicsJson {
  passives: Array<{ id: number; name: string; description: string; childIds?: number[]; mechanics: TypedMechanic[] }>;
  gridAbilities: Array<{ abilityId: string; mechanic: TypedMechanic }>;
}

interface SlotInput {
  pairId: string;
  level: number;
  potential: number;
  moveLevel: 1 | 2 | 3 | 4 | 5;
  superawakeningLevel: 0 | 1 | 2 | 3 | 4 | 5;
  luckySkillId: number | null;
  isEx: boolean;
  exRoleUnlocked: boolean;
  gridUrl: string;
  gear: { attack: number; specialAttack: number; moveDamagePercent: number; syncDamagePercent: number };
  typeRebuffRanks?: Record<number, number>;
  statusConditions?: string[];
  superEffectiveUpNext?: boolean;
  ranks: { currentHPPercent?: number; attack: number; specialAttack: number; defense?: number; specialDefense?: number; speed?: number; evasiveness?: number; criticalRate: number; physicalNext: number; specialNext: number; syncNext: number };
}

interface SetupState {
  slots: [SlotInput, SlotInput, SlotInput];
  enemy: EnemyState;
  weaknessTypeId: number;
  opponentCount: 1 | 2 | 3;
  /** Optional max HP per enemy (0 = not entered). */
  enemyHp?: number[];
  syncCountdown: number;
  syncBuffRanks: number;
  enforceGauge: boolean;
  initialFields?: TimedField[];
  moveGauge?: number;
  initialTerrain: 'none' | 'normal-grass' | 'ex-grass';
}

interface EnemyRuntime extends EnemyState {
  /** 'enemy' (first / only enemy), 'enemy-2', 'enemy-3'. */
  id: string;
  label: string;
  /** Entered max HP (enemies share Def / Sp. Def / weakness but differ in HP). */
  maxHp?: number;
  /** Fainted or off the field: not a target, not counted in the opponents on the field. */
  fainted?: boolean;
  conditions: string[];
  attackRank: number;
  specialAttackRank: number;
}

interface Outcome {
  id: string;
  label: string;
  optional: boolean;
  /** Options of one random pick: at most one can be ticked. */
  group?: string;
  /** The enemy a move proc lands on (each hit enemy gets its own). */
  enemyId?: string;
  /** Kind of move effect, for passives that spread it to every enemy (Ripple Effect, Go Viral). */
  effect?: 'stat-drop' | 'status-condition' | 'interference';
  apply(enemy: EnemyRuntime): void;
}

interface PendingAction {
  baseAction: PlannerAction;
  action: PlannerAction;
  gaugeUsed: number;
  /** The selected target's evaluation (assumptions and calculation audit). */
  damage: ReturnType<typeof evaluateActionDamage>;
  /** Damage per enemy hit and the total; each enemy has its own roll. */
  across: ReturnType<typeof evaluateActionDamageAcross>;
  hitIds: string[];
  outcomes: Outcome[];
  selected: Set<string>;
  observedDamage: number | null;
  durationSeconds: number;
  note: string;
  error?: string;
}

interface HistoryEntry {
  action: PlannerAction;
  before: PlannerBattleState;
  enemiesBefore: EnemyRuntime[];
  after: PlannerBattleState;
  enemiesAfter: EnemyRuntime[];
  /** Selected target of an action that reaches opponents (null otherwise). */
  targetId: string | null;
  perEnemy: Array<{ targetId: string; range: [number, number]; rolls: Array<{ roll: number; damage: number }> }>;
  calculatedDamage: number;
  observedDamage: number | null;
  durationSeconds: number;
  note: string;
  selectedOutcomeIds: string[];
  range: [number, number] | null;
  rolls: Array<{ roll: number; damage: number }>;
  outcomes: string[];
}

interface Session {
  builds: [PairBuildSelection, PairBuildSelection, PairBuildSelection];
  actions: PlannerAction[];
  mechanicsByPair: ReadonlyMap<string, readonly TypedMechanic[]>;
  battle: PlannerBattleState;
  enemies: EnemyRuntime[];
  /** Selected target enemy id. */
  target: string;
  initialBattle: PlannerBattleState;
  initialEnemies: EnemyRuntime[];
  context: ActionDamageContext;
  history: HistoryEntry[];
  pending: PendingAction | null;
}

const app = document.querySelector<HTMLDivElement>('#app')!;
const AUTOSAVE_KEY = 'battleplanner.simulator.reference.v1';
const TEAM_LIBRARY_KEY = 'battleplanner.team-library.v2';
const LEGACY_TEAM_LIBRARY_KEY = 'battleplanner.team-library.v1';
const MECHANIC_OVERRIDES_KEY = 'battleplanner.mechanic-overrides.v1';
const numberWords: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };
const count = (value: string) => Number(value) || numberWords[value.toLowerCase()] || 0;
const clone = <T>(value: T): T => structuredClone(value);
const escape = (value: unknown) => String(value).replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]!);

/* ---------- enemies (multi-enemy battles) ---------- */
const aliveEnemies = (s: Session) => s.enemies.filter((enemy) => !enemy.fainted);
const selectedEnemy = (s: Session): EnemyRuntime => {
  const alive = aliveEnemies(s);
  const enemy = alive.find((e) => e.id === s.target) ?? alive[0];
  if (!enemy) throw new Error('No enemy is left on the field.');
  return enemy;
};
const enemyLabel = (s: Session, id: string) => s.enemies.find((e) => e.id === id)?.label ?? id;
/** Every enemy on the field as an attack target; enemies outside `hitIds` were not hit by this action. */
function enemyContexts(s: Session, hitIds?: readonly string[]) {
  return aliveEnemies(s).map((enemy) => ({ targetId: enemy.id, weaknessTypeId: s.context.weaknessTypeId, typeRebuffRanks: enemy.typeRebuffRanks,
    statRanks: enemyStatRanks(enemy), conditions: enemy.conditions, ...(hitIds && !hitIds.includes(enemy.id) ? { successful: false } : {}) }));
}
/** Pull each enemy's ranks, rebuffs and conditions from battle state (spec effects write there). */
function syncEnemies(s: Session): void {
  s.enemies = s.enemies.map((enemy) => {
    const next = enemyWithBattleRanks(enemy, s.battle, enemy.id);
    const rebuffs = s.battle.opponentRebuffRanks?.[enemy.id];
    return rebuffs ? { ...next, typeRebuffRanks: { ...rebuffs } } : next;
  });
  if (aliveEnemies(s).length) s.context.enemy = selectedEnemy(s);
}
/** Write each enemy's ranks, rebuffs and conditions back to battle state (after move procs). */
function writeEnemies(s: Session): void {
  s.battle.opponentRebuffRanks = { ...s.battle.opponentRebuffRanks };
  s.battle.opponentStatRanks = { ...s.battle.opponentStatRanks };
  s.battle.opponentConditions = { ...s.battle.opponentConditions };
  for (const enemy of s.enemies) {
    s.battle.opponentRebuffRanks[enemy.id] = { ...enemy.typeRebuffRanks };
    s.battle.opponentStatRanks[enemy.id] = enemyStatRanks(enemy);
    s.battle.opponentConditions[enemy.id] = [...enemy.conditions];
  }
  s.battle.opponentsOnField = aliveEnemies(s).length;
}
/** Damage (per enemy hit) and the enemies an action reaches. */
function previewDamage(s: Session, battle: PlannerBattleState, action: PlannerAction) {
  const alive = aliveEnemies(s);
  const target = selectedEnemy(s).id;
  const across = action.damageCategory ? evaluateActionDamageAcross(battle, action, { ...s.context, enemy: selectedEnemy(s) }, alive, target) : null;
  const damage = across?.perEnemy.find((hit) => hit.targetId === target)?.evaluation ?? null;
  const hitIds = across?.hitIds ?? actionTargetIds(action, alive, target);
  return { across, damage, hitIds };
}

let catalog: StructuredPair[] = [];
let mechanics: ActionDamageContext['mechanics'];
let passiveNames = new Map<number, string>();
let passiveRecords = new Map<number, MechanicsJson['passives'][number]>();
let importedPassiveMechanics = new Map<number, TypedMechanic[]>();
let mechanicOverrides: MechanicOverrideDocument = emptyMechanicOverrides();
let catalogPairId = '';
let catalogFilter: 'all' | 'unsupported' | 'typed' | 'overridden' = 'unsupported';
let catalogSearch = '';
let setup: SetupState;
let session: Session | null = null;
let teamLibrary: TeamLibrary = emptyTeamLibrary();
let activeTeamId: string | null = null;
let slotBuildIds: [string | null, string | null, string | null] = [null, null, null];
let builderTab: 'builds' | 'teams' = 'builds';
let builderSearch = '';
let editingBuildId: string | null = null;
let buildDraft: SlotInput | null = null;
let buildDraftName = '';
let editingTeamId: string | null = null;
let teamDraft: { name: string; ids: string[]; battle?: SavedTeam['battle'] } | null = null;


const blankSlot = (pairId: string): SlotInput => ({ pairId, level: 200, potential: 20, moveLevel: 5, superawakeningLevel: 0, luckySkillId: null, isEx: true, exRoleUnlocked: true, gridUrl: '',
  gear: { attack: 0, specialAttack: 0, moveDamagePercent: 0, syncDamagePercent: 0 },
  ranks: { attack: 0, specialAttack: 0, speed: 0, criticalRate: 0, physicalNext: 0, specialNext: 0, syncNext: 0 } });

function defaultSetup(): SetupState {
  return {
    slots: [blankSlot('10286400000'), blankSlot('10367000000'), blankSlot('10282100000')],
    enemy: { defense: 83, specialDefense: 83, defenseRank: 0, specialDefenseRank: 0, typeRebuffRanks: {}, statReductionMitigation: 0.5 },
    weaknessTypeId: 5, opponentCount: 3, enemyHp: [0, 0, 0], syncCountdown: 9, syncBuffRanks: 0, enforceGauge: false, initialTerrain: 'none',
  };
}

function pairName(id: string): string { return catalog.find((pair) => pair.id === id)?.displayName ?? id; }
function moveForAction(action: PlannerAction, build: PairBuildSelection): StructuredMove | null {
  const id = Number(action.id.split('@')[0]);
  return build.pair.moves.find((move) => move.id === id) ?? (build.pair.syncMove?.id === id ? build.pair.syncMove : null);
}

function outcomesFor(action: PlannerAction, builds: readonly PairBuildSelection[]): Outcome[] {
  const build = builds.find((entry) => entry.pair.id === action.actorPairId);
  const move = build ? moveForAction(action, build) : null;
  const description = move?.description ?? '';
  const outcomes: Outcome[] = [];
  const actorMechanics = session?.mechanicsByPair.get(action.actorPairId) ?? [];
  // "Has a chance (30%) of …": the base chance, raised by the user's On a Roll / Aggravation passives.
  const procChance = (text: string, kind: ProcEffectKind | null): number | null => {
    const base = text.match(/chance \((\d+)%\)/i);
    return base ? effectiveProcChance(Number(base[1]), kind, actorMechanics) : null;
  };
  const procLabel = (chance: number | null) => chance === null ? 'Proc: ' : `Proc (${Math.round(chance * 100) / 100}%): `;
  const statPattern = /(Has a chance \(\d+%\) of lowering|Lowers) the target.s (Defense|Sp\.\s*Def|Attack|Sp\.\s*Atk) by (\w+) stat ranks?/gi;
  for (const match of description.matchAll(statPattern)) {
    const chance = /^Has a chance/i.test(match[1]!) ? procChance(match[1]!, 'stat-lowering') : 100;
    const optional = chance === null || chance < 100;
    const stat = match[2]!.replace(/\s/g, '').toLowerCase();
    // The Bridge Between Pokémon and Humans (×6) / "Lunge" Stat ↓×3 multiply drops from the user's own move effects.
    const ranks = count(match[3]!) * (move && action.kind !== 'trainer-move' ? moveStatDropMultiplier(move.id, actorMechanics) : 1);
    const key = stat === 'defense' ? 'defenseRank' : stat === 'sp.def' ? 'specialDefenseRank'
      : stat === 'attack' ? 'attackRank' : 'specialAttackRank';
    outcomes.push({ id: `${action.id}:${key}:${outcomes.length}`, optional, effect: 'stat-drop',
      label: `${optional ? procLabel(chance) : ''}enemy ${match[2]} −${ranks}`,
      apply(enemy) { enemy[key] = Math.max(-6, (enemy[key] ?? 0) - ranks); } });
  }
  for (const [pattern, condition] of [
    [/Leaves the target paralyzed/i, 'Paralyzed'], [/Puts the target to sleep/i, 'Asleep'],
    [/Leaves the target trapped/i, 'Trapped'], [/making the target flinch/i, 'Flinching'],
  ] as const) if (pattern.test(description)) {
    const around = description.slice(Math.max(0, description.search(pattern) - 80), description.search(pattern) + 30);
    const interference = condition === 'Trapped' || condition === 'Flinching';
    const chance = /chance/i.test(around) ? procChance(around, interference ? 'interference' : null) : 100;
    const optional = chance === null || chance < 100;
    outcomes.push({ id: `${action.id}:condition:${condition}`, optional, effect: interference ? 'interference' : 'status-condition', label: `${optional ? procLabel(chance) : ''}${condition}`,
      apply(enemy) { if (!enemy.conditions.includes(condition)) enemy.conditions.push(condition); } });
  }
  for (const outcome of moveGaugeRefreshOutcomes(action, session?.mechanicsByPair.get(action.actorPairId) ?? [])) {
    if (outcome.chance === 1) continue; // Guaranteed restoration executes automatically.
    outcomes.push({ id: outcome.id, optional: true,
      label: `Proc (${Math.round(outcome.chance * 100)}%): gauge +${outcome.amount}`, apply() {} });
  }
  for (const outcome of mpRefreshOutcomes(action, session?.mechanicsByPair.get(action.actorPairId) ?? [])) {
    outcomes.push({ id: outcome.id, optional: true,
      label: `Proc (${Math.round(outcome.chance * 100)}%): MP +${outcome.amount}`, apply() {} });
  }
  return outcomes;
}

function input(label: string, value: number, path: string, min?: number, max?: number): string {
  return `<label><span>${escape(label)}</span><input type="number" data-path="${path}" value="${value}" ${min === undefined ? '' : `min="${min}"`} ${max === undefined ? '' : `max="${max}"`}></label>`;
}

function pairOptions(selected: string): string {
  return [...catalog].sort((a, b) => a.displayName.localeCompare(b.displayName)).map((pair) =>
    `<option value="${pair.id}" ${pair.id === selected ? 'selected' : ''}>${escape(pair.displayName)}</option>`).join('');
}

function gridMechanicLabel(pair: StructuredPair, abilityId: string): string {
  const mechanic = mechanics?.gridAbilities.get(abilityId);
  if (!mechanic) return abilityId;
  if (mechanic.kind === 'stat-add') return `${mechanic.stat.replace('special', 'Sp. ')} +${mechanic.value}`;
  if (mechanic.kind === 'move-power-add') return `${pair.moves.find((move) => move.id === mechanic.moveId)?.name ?? 'Move'} +${mechanic.value}`;
  if (mechanic.kind === 'move-accuracy-add') return `Accuracy +${mechanic.value}`;
  if (mechanic.kind === 'passive-reference' || mechanic.kind === 'additional-move-effect') return passiveNames.get(mechanic.passiveSkillId) ?? `Passive ${mechanic.passiveSkillId}`;
  return mechanic.kind.replaceAll('-', ' ');
}

function gridMapContents(slot: SlotInput, pair: StructuredPair): string {
  if (!pair.grid.length) return '<div class="empty">No sync grid available.</div>';
  let selected = new Set<number>();
  if (slot.gridUrl) try {
    selected = new Set(importPomaToolsGrid(slot.gridUrl, catalog).find((entry) => entry.pairId === pair.id)?.selectedGridCellIds ?? []);
  } catch { /* Build validation reports malformed links. */ }
  const points = pair.grid.map((cell) => ({ cell, left: cell.x * 44, top: (cell.z + cell.x / 2) * 50 }));
  const minLeft = Math.min(...points.map((point) => point.left)); const minTop = Math.min(...points.map((point) => point.top));
  const maxLeft = Math.max(...points.map((point) => point.left)); const maxTop = Math.max(...points.map((point) => point.top));
  const nodes = points.map(({ cell, left, top }) => {
    const automatic = cell.energyCost === 0 && cell.requiredMoveLevel <= slot.moveLevel;
    const active = automatic || selected.has(cell.cellId); const label = gridMechanicLabel(pair, cell.abilityId);
    return `<div class="grid-node ${active ? 'active' : ''} ${automatic ? 'automatic' : ''}" style="left:${left - minLeft + 8}px;top:${top - minTop + 8}px" title="${escape(label)} · ${cell.energyCost} energy · move level ${cell.requiredMoveLevel}"><span>${escape(label)}</span><b>${cell.energyCost}</b></div>`;
  }).join('');
  const energy = pair.grid.filter((cell) => selected.has(cell.cellId)).reduce((sum, cell) => sum + cell.energyCost, 0);
  return `<div class="grid-modal-head"><div><div class="eyebrow">Imported sync grid</div><h2>${escape(pair.displayName)}</h2></div><strong>${energy} energy · Move level ${slot.moveLevel} · Superawakening ${slot.superawakeningLevel}</strong></div>
    <div class="grid-scroll"><div class="grid-map" style="width:${maxLeft - minLeft + 78}px;height:${maxTop - minTop + 72}px">${nodes}</div></div>
    <div class="grid-legend"><span>Selected</span><span>Automatic zero-energy</span><span>Inactive</span></div>`;
}

function renderGridButton(slot: SlotInput, pair: StructuredPair, index: number): string {
  if (!pair.grid.length) return '<div class="muted grid-view-button">No sync grid available</div>';
  let energy = 0;
  if (slot.gridUrl) try {
    const imported = importPomaToolsGrid(slot.gridUrl, catalog).find((entry) => entry.pairId === pair.id);
    const selected = new Set(imported?.selectedGridCellIds ?? []);
    energy = pair.grid.filter((cell) => selected.has(cell.cellId)).reduce((sum, cell) => sum + cell.energyCost, 0);
  } catch { /* Build validation reports malformed links. */ }
  return `<button class="grid-view-button" data-view-grid="${index}">View sync grid · ${energy} energy</button>`;
}
const typeOptions = (selected: number): string => POKEMON_TYPES.map(([id, name]) =>
  `<option value="${id}" ${id === selected ? 'selected' : ''}>${name}</option>`).join('');
const luckySkillOptions = (selected: number | null): string => `<option value="">None</option>${LUCKY_SKILLS.map((skill) =>
  `<option value="${skill.id}" ${skill.id === selected ? 'selected' : ''}>${skill.name}</option>`).join('')}`;
const ticketOptions = (buffs: number): string => `${[0, 2, 5].includes(buffs) ? '' : `<option value="${buffs}" selected>Custom · ${buffs} starting sync buffs</option>`}${[0, 2, 5].map((value, index) =>
  `<option value="${value}" ${buffs === value ? 'selected' : ''}>${index + 1} ticket${index ? 's' : ''} · ${value} starting sync buffs</option>`).join('')}`;

const activeTeam = (): SavedTeam | undefined => teamLibrary.teams.find((team) => team.id === activeTeamId);
const slotLoadout = (slot: SlotInput, id: string, name: string): SavedPairLoadout => ({ id, name, pairId: slot.pairId,
  level: slot.level, potential: slot.potential, moveLevel: slot.moveLevel, superawakeningLevel: slot.superawakeningLevel, isEx: slot.isEx,
  luckySkillId: slot.luckySkillId, exRoleUnlocked: slot.exRoleUnlocked, gridUrl: slot.gridUrl, gear: clone(slot.gear), ranks: clone(slot.ranks), typeRebuffRanks: clone(slot.typeRebuffRanks ?? {}), statusConditions: clone(slot.statusConditions ?? []), superEffectiveUpNext: slot.superEffectiveUpNext ?? false });
const applyLoadout = (index: number, loadout: SavedPairLoadout): void => {
  setup.slots[index] = { pairId: loadout.pairId, level: loadout.level ?? 200,
    potential: loadout.isEx ? 20 : (loadout.potential ?? 0), moveLevel: loadout.moveLevel,
    superawakeningLevel: loadout.superawakeningLevel, luckySkillId: loadout.luckySkillId ?? null, isEx: loadout.isEx, exRoleUnlocked: loadout.exRoleUnlocked,
    gridUrl: loadout.gridUrl, gear: clone(loadout.gear), ranks: clone(loadout.ranks), typeRebuffRanks: clone(loadout.typeRebuffRanks ?? {}), statusConditions: clone(loadout.statusConditions ?? []), superEffectiveUpNext: loadout.superEffectiveUpNext ?? false };
};
const persistTeams = (): void => localStorage.setItem(TEAM_LIBRARY_KEY, JSON.stringify(teamLibrary));

function snapshotTeam(id: string, name: string): SavedTeam {
  const slots = setup.slots.map((slot, index) => {
    const linked = teamLibrary.builds.find(b => b.id === slotBuildIds[index] && b.pairId === slot.pairId);
    if (linked) return { pairId: slot.pairId, activeLoadoutId: linked.id };
    const build = slotLoadout(slot, createLibraryId('loadout'), `${name} / ${pairName(slot.pairId)}`);
    teamLibrary = upsertBuild(teamLibrary, build);
    slotBuildIds[index] = build.id;
    return { pairId: slot.pairId, activeLoadoutId: build.id };
  }) as SavedTeam['slots'];
  return { id, name, updatedAt: new Date().toISOString(), slots,
    battle: { enemy: clone(setup.enemy), weaknessTypeId: setup.weaknessTypeId, opponentCount: setup.opponentCount,
      syncCountdown: setup.syncCountdown, syncBuffRanks: setup.syncBuffRanks, enforceGauge: setup.enforceGauge,
      initialTerrain: setup.initialTerrain, initialFields: clone(setup.initialFields ?? []), moveGauge: setup.moveGauge ?? 6 } };
}

function saveTeam(saveAs: boolean): void {
  const existing = saveAs ? undefined : activeTeam();
  const name = existing?.name ?? prompt('Team name', `Team ${teamLibrary.teams.length + 1}`)?.trim();
  if (!name) return;
  const id = existing?.id ?? createLibraryId('team');
  const snapshot = snapshotTeam(id, name);
  teamLibrary = upsertTeam(teamLibrary, snapshot);
  activeTeamId = id; persistTeams(); renderSetup();
}

function loadTeam(id: string): void {
  const team = teamLibrary.teams.find((candidate) => candidate.id === id);
  if (!team) return;
  resolveTeamBuilds(teamLibrary, team).forEach((build, index) => { applyLoadout(index, build); slotBuildIds[index] = build.id; });
  setup.enemy = clone(team.battle.enemy); setup.weaknessTypeId = team.battle.weaknessTypeId;
  setup.opponentCount = team.battle.opponentCount; setup.syncCountdown = team.battle.syncCountdown;
  setup.syncBuffRanks = team.battle.syncBuffRanks; setup.enforceGauge = team.battle.enforceGauge;
  setup.initialFields = clone(team.battle.initialFields ?? []); setup.moveGauge = team.battle.moveGauge ?? 6;
  setup.initialTerrain = team.battle.initialTerrain; activeTeamId = id; renderSetup();
}

function saveLoadout(index: number, duplicate = false): void {
  const slot = setup.slots[index]!;
  const previous = duplicate ? undefined : teamLibrary.builds.find(b => b.id === slotBuildIds[index] && b.pairId === slot.pairId);
  const name = prompt(`Build name for ${pairName(slot.pairId)}`, previous?.name ?? 'Damage build')?.trim();
  if (!name) return;
  try {
    buildForSlot(slot);
    const build = slotLoadout(slot, previous?.id ?? createLibraryId('loadout'), name);
    teamLibrary = upsertBuild(teamLibrary, build); slotBuildIds[index] = build.id;
    slotBuildIds.forEach((id, i) => { if (id === build.id) applyLoadout(i, build); });
    persistTeams(); renderSetup();
  } catch (error) { alert(error instanceof Error ? error.message : String(error)); }
}

function downloadTeamLibrary(): void {
  const blob = new Blob([JSON.stringify(teamLibrary, null, 2)], { type: 'application/json' });
  const link = document.createElement('a'); link.href = URL.createObjectURL(blob); link.download = 'battleplanner-teams.json';
  link.click(); URL.revokeObjectURL(link.href);
}

function activePassiveSources(): Array<{ id: number; pair: string; source: string }> {
  const result: Array<{ id: number; pair: string; source: string }> = [];
  for (const slot of setup.slots) {
    const build = buildForSlot(slot);
    const add = (id: number, source: string) => result.push({ id, pair: build.pair.displayName, source });
    build.pair.passiveSkillIds.forEach((id) => add(id, 'Innate passive'));
    if (build.luckySkillId) add(build.luckySkillId, 'Lucky Skill');
    superawakeningBonuses(build).passiveSkillIds.forEach((id) => add(id, 'Superawakening'));
    for (const cell of activeGridCells(build.pair, build.selectedGridCellIds, build.moveLevel)) {
      const grid = mechanics.gridAbilities.get(cell.abilityId);
      if (grid?.kind === 'passive-reference' || grid?.kind === 'additional-move-effect') {
        add(grid.passiveSkillId, `Grid cell ${cell.cellId}${grid.kind === 'additional-move-effect' ? ' (move-specific)' : ''}`);
      }
    }
  }
  return result;
}

function activeDirectGridTiles(): Array<{ pair: string; cellId: number; energy: number; automatic: boolean; mechanic: TypedMechanic }> {
  const result: Array<{ pair: string; cellId: number; energy: number; automatic: boolean; mechanic: TypedMechanic }> = [];
  for (const slot of setup.slots) {
    const build = buildForSlot(slot);
    for (const cell of activeGridCells(build.pair, build.selectedGridCellIds, build.moveLevel)) {
      const mechanic = mechanics.gridAbilities.get(cell.abilityId);
      if (!mechanic || mechanic.kind === 'passive-reference' || mechanic.kind === 'additional-move-effect') continue;
      result.push({ pair: build.pair.displayName, cellId: cell.cellId, energy: cell.energyCost,
        automatic: cell.energyCost === 0, mechanic });
    }
  }
  return result;
}

let mechanicsAgentPoll: ReturnType<typeof setTimeout> | undefined;
let refreshedAgentRun = '';

async function refreshImportedMechanics(): Promise<void> {
  const response = await fetch('/mechanics-catalog.json', { cache: 'no-store' });
  if (!response.ok) throw new Error('Could not refresh generated mechanics.');
  const raw = await response.json() as MechanicsJson;
  passiveNames = new Map(raw.passives.map((entry) => [entry.id, entry.name]));
  passiveRecords = new Map(raw.passives.map((entry) => [entry.id, entry]));
  importedPassiveMechanics = resolvePassiveMechanics(raw.passives);
  mechanics = { passives: applyMechanicOverrides(importedPassiveMechanics, mechanicOverrides),
    gridAbilities: new Map(raw.gridAbilities.map((entry) => [entry.abilityId, entry.mechanic])) };
}

async function updateMechanicsAgent(start = false, resumeFamily?: string, researchFamily?: string, retryResearch = false): Promise<void> {
  clearTimeout(mechanicsAgentPoll);
  const output = document.querySelector<HTMLElement>('#mechanics-agent-output');
  const button = document.querySelector<HTMLButtonElement>('#run-team-mechanics');
  const resume = document.querySelector<HTMLButtonElement>('#resume-team-mechanics');
  const saved = document.querySelector<HTMLElement>('#saved-mechanics-attempt');
  if (!output || !button || !resume || !saved) return;
  button.disabled = true;
  resume.disabled = true;
  const researchSubmit = document.querySelector<HTMLButtonElement>('#answer-mechanics-research');
  if (researchSubmit) researchSubmit.disabled = true;
  const retryButton = document.querySelector<HTMLButtonElement>('#retry-deferred-mechanics');
  if (retryButton) retryButton.disabled = true;
  try {
    const pairs = [...new Set(setup.slots.map((slot) => slot.pairId))];
    const query = new URLSearchParams(); pairs.forEach((pair) => query.append('pair', pair));
    const response = await fetch(`/api/mechanics-agent?${query}`, start ? {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pairs, action: retryResearch ? 'retry-research' : researchFamily ? 'research' : resumeFamily ? 'resume' : 'batch', familyId: researchFamily ?? resumeFamily,
        answers: researchFamily ? [...document.querySelectorAll<HTMLTextAreaElement>('#mechanics-research textarea')].map((input) => input.value) : undefined,
        maxTokens: Number(document.querySelector<HTMLInputElement>('#mechanics-token-limit')!.value),
        familiesPerPrompt: Number(document.querySelector<HTMLSelectElement>('#mechanics-group-size')!.value) }),
    } : {});
    if (!(response.headers.get('content-type') ?? '').includes('application/json')) {
      throw new Error('The mechanics agent is available locally. Start BattlePlanner with npm run dev.');
    }
    const data = await response.json() as { error?: string;
      research?: Array<{ familyId: string; name: string; questions: string[]; notes?: string }>;
      resumable?: Array<{ familyId: string; name: string; totalTokens: number }>; job?: {
      status: string; pairs: string[]; output: string; startedAt: string;
    } | null };
    if (!response.ok) throw new Error(data.error ?? 'Could not contact the mechanics agent.');
    if (data.job?.status === 'completed' && data.job.startedAt !== refreshedAgentRun) {
      await refreshImportedMechanics();
      refreshedAgentRun = data.job.startedAt;
      renderMechanicsInspector();
      return;
    }
    button.disabled = data.job?.status === 'running';
    const attempt = data.resumable?.[0];
    resume.hidden = !attempt;
    resume.disabled = data.job?.status === 'running' || !attempt;
    resume.dataset.family = attempt?.familyId ?? '';
    saved.textContent = attempt ? `Saved attempt: ${attempt.name}. Tokens used so far: ${attempt.totalTokens.toLocaleString()}. Resume uses the same thread and partial work; the token limit is cumulative and must exceed this usage. After it merges, run the team batch for remaining families.` : '';
    const research = document.querySelector<HTMLElement>('#mechanics-research')!;
    const picker = document.querySelector<HTMLSelectElement>('#mechanics-research-task');
    const selectedResearch = picker?.value;
    if (data.research && picker) {
      const options = data.research.filter((item) => item.questions.length);
      const signature = JSON.stringify(options.map((item) => [item.familyId, item.name]));
      if (picker.dataset.options !== signature) {
        picker.dataset.options = signature;
        picker.innerHTML = options.map((item) => `<option value="${escape(item.familyId)}">${escape(item.name)}</option>`).join('');
        if (options.some((item) => item.familyId === selectedResearch)) picker.value = selectedResearch!;
      }
    }
    const task = data.research?.find((item) => item.familyId === picker?.value) ?? data.research?.find((item) => item.questions.length);
    const questionSignature = task ? JSON.stringify([task.familyId, task.questions]) : '';
    if (data.research && research.dataset.questions !== questionSignature) {
      research.dataset.questions = questionSignature;
      research.dataset.task = task?.familyId ?? '';
      research.innerHTML = task ? `<h3>Research answers needed</h3><p>${escape(task.name)}</p>
        ${task.notes ? `<details><summary>Saved research notes</summary><p>Historical notes may mention healing. Pure healing is ignored under the current policy.</p><p style="white-space:pre-wrap">${escape(task.notes)}</p></details>` : ''}
        ${task.questions.map((question) => `<label>${escape(question)}<textarea rows="3" required></textarea></label>`).join('')}
        <p>Your answers are saved as game-rule evidence for this task. Continuing creates a fresh scoped batch and merges verified work.</p>
        <button id="answer-mechanics-research" class="primary">Submit answers and continue</button>` : '';
      research.querySelector('button')?.addEventListener('click', () => {
        const invalid = [...research.querySelectorAll('textarea')].find((input) => !input.value.trim());
        if (invalid) { invalid.reportValidity(); invalid.focus(); return; }
        void updateMechanicsAgent(true, undefined, research.dataset.task);
      });
    }
    const answerButton = research.querySelector<HTMLButtonElement>('button');
    if (answerButton) answerButton.disabled = data.job?.status === 'running';
    output.textContent = data.job
      ? `${data.job.status.toUpperCase()} · ${data.job.pairs.map(pairName).join(', ')}\n${data.job.output}\n${data.job.status === 'completed' ? 'Run finished. Review the output for deferred research or limits. Verified mechanics refreshed; start a new battle to use them.' : ''}`
      : 'Ready to run for the selected team.';
    if (task && data.job?.status !== 'running') output.textContent += '\nWaiting for research answers. Complete the questions above to continue.';
    const retry = document.querySelector<HTMLButtonElement>('#retry-deferred-mechanics');
    if (retry) retry.disabled = data.job?.status === 'running';
    if (data.job?.status === 'running') mechanicsAgentPoll = setTimeout(() => void updateMechanicsAgent(), 2000);
  } catch (error) {
    output.textContent = error instanceof Error ? error.message : String(error);
    button.disabled = !start;
    resume.disabled = !start || !resume.dataset.family;
    if (researchSubmit) researchSubmit.disabled = !start;
    if (retryButton) retryButton.disabled = !start;
  }
}

function renderMechanicsInspector(): void {
  const target = document.querySelector<HTMLDivElement>('#mechanics-modal-content')!;
  try {
    const grouped = new Map<number, { pair: Set<string>; source: Set<string> }>();
    for (const item of activePassiveSources()) {
      const group = grouped.get(item.id) ?? { pair: new Set(), source: new Set() };
      group.pair.add(item.pair); group.source.add(item.source); grouped.set(item.id, group);
    }
    const cards = [...grouped].map(([id, usage]) => {
      const record = passiveRecords.get(id);
      const decoded = mechanics.passives.get(id) ?? [{ kind: 'unsupported', sourceId: String(id), reason: 'No mechanic record' } as const];
      const overridden = Object.hasOwn(mechanicOverrides.passives, String(id));
      const unsupported = decoded.some((entry) => entry.kind === 'unsupported');
      return `<article class="mechanic-card ${unsupported ? 'unsupported' : 'supported'}">
        <div class="mechanic-title"><div><div class="eyebrow">Passive ${id} · ${escape([...usage.source].join(', '))}</div><h3>${escape(record?.name ?? `Passive ${id}`)}</h3>
          <small>${escape([...usage.pair].join(' · '))}</small></div><span class="mechanic-status">${overridden ? 'Local override' : unsupported ? 'Needs decoding' : 'Typed'}</span></div>
        <p>${escape(record?.description ?? 'No resolved source description.')}</p>
        ${decoded.some((entry) => entry.kind === 'ignored-healing') ? '<p>Healing intentionally ignored · no simulated effect.</p>' : ''}
        ${decoded.some((entry) => entry.kind === 'ignored-passive') ? '<p>Standalone gauge/status/incoming-damage effect intentionally ignored · no simulated effect.</p>' : ''}
        <label><span>Typed mechanic JSON</span><textarea class="mechanic-json" data-mechanic-json="${id}">${escape(JSON.stringify(decoded, null, 2))}</textarea></label>
        <div class="inline"><button class="primary" data-save-mechanic="${id}">Validate and apply</button>
          ${overridden ? `<button data-reset-mechanic="${id}">Reset to imported decoder</button>` : ''}<span class="mechanic-message" data-mechanic-message="${id}"></span></div>
      </article>`;
    }).join('');
    const unresolved = [...grouped.keys()].filter((id) => !mechanics.passives.has(id)
      || mechanics.passives.get(id)!.some((entry) => entry.kind === 'unsupported'));
    const unsupportedCount = unresolved.length;
    const directTiles = activeDirectGridTiles();
    const directCards = directTiles.map((tile) => `<tr><td>${escape(tile.pair)}</td><td>${tile.cellId}</td>
      <td>${tile.automatic ? 'Automatic' : `${tile.energy} energy`}</td><td><code>${escape(JSON.stringify(tile.mechanic))}</code></td></tr>`).join('');
    target.innerHTML = `<div class="mechanics-head"><div><div class="eyebrow">Developer mechanics inspector</div><h2>Active passive language</h2>
      <p>${grouped.size} active passive records · ${unsupportedCount} need decoding · ${directTiles.length} active direct grid tiles. Overrides are local to this browser and affect newly started battles.</p></div></div>
      <p>Needs decoding in this loadout: ${unresolved.length ? escape(unresolved.map((id) => passiveRecords.get(id)?.name ?? String(id)).join('; ')) : 'None'}.</p>
      <button id="refresh-imported-mechanics">Refresh decoded mechanics</button><span id="refresh-mechanics-message" role="status"></span>
      <section class="mechanic-card"><h3>Decode team mechanics</h3>
        <p>Run the local agent for undecoded mechanics across this team's full kits, including all grid tiles and Superawakening. Uses your local API key and merges verified changes. Browser overrides are separate. Research questions are deferred; existing scope exclusions and batch time/token limits still apply.</p>
        <button id="run-team-mechanics" class="primary" disabled>Run agent for team</button>
        <label>Families per prompt <select id="mechanics-group-size"><option>1</option><option>2</option><option selected>3</option><option>4</option><option>5</option></select></label>
        <label>Total token limit per workspace / resumed session <input id="mechanics-token-limit" type="number" min="100000" max="10000000" step="100000" value="2000000"></label>
        <p>Grouping shares context across families. The batch limit remains 3,000,000 tokens. A running turn can exceed a limit.</p>
        <p>Pure healing, move-gauge and status-only passives are permanently omitted by local policy before model calls. Mixed damage, SMUN and stat effects remain in scope.</p>
        <p id="saved-mechanics-attempt"></p>
        <button id="resume-team-mechanics" hidden disabled>Resume saved attempt and merge</button>
        <label>Saved research task <select id="mechanics-research-task"></select></label>
        <div id="mechanics-research" data-task=""></div>
        <p>Normal runs skip previously deferred research. Answer a saved task above, or explicitly revisit deferred mechanics with the current rules. A retry uses API tokens and may ask for evidence again.</p>
        <button id="retry-deferred-mechanics">Retry deferred mechanics</button>
        <pre id="mechanics-agent-output" role="status" style="white-space:pre-wrap;max-height:20rem;overflow:auto">Checking local agent…</pre>
      </section>
      <details class="language-help"><summary>Mechanic language quick reference</summary><pre>${escape(`Always-on damage:
[{"kind":"damage-boost","scope":"move","additive":0.2,"condition":{"kind":"always"}}]

Entry field:
[{"kind":"entry-field","field":{"kind":"circle","id":"Galar Circle (Defensive)"},"extensionSeconds":50}]

Entry countdown:
[{"kind":"countdown-reduction","trigger":"entry","ranks":1,"sourceName":"Head Start 1"}]

Multiple clauses belong in the same array. Values use decimals: 0.2 = 20%.` )}</pre></details>
      <details class="direct-grid"><summary>Active direct grid tiles (${directTiles.length})</summary>
        <p>These numeric effects are decoded from the grid record itself and do not require passive-language overrides.</p>
        <div class="mechanic-table-scroll"><table><thead><tr><th>Pair</th><th>Cell</th><th>Activation</th><th>Typed effect</th></tr></thead>
          <tbody>${directCards || '<tr><td colspan="4">No direct tiles active.</td></tr>'}</tbody></table></div></details>
      <div class="mechanic-list">${cards || '<div class="empty">No active passives found.</div>'}</div>`;
    bindMechanicsInspector();
    document.querySelector('#refresh-imported-mechanics')?.addEventListener('click', async () => {
      try { await refreshImportedMechanics(); renderMechanicsInspector(); }
      catch (error) { document.querySelector('#refresh-mechanics-message')!.textContent = String(error); }
    });
    document.querySelector('#run-team-mechanics')?.addEventListener('click', () => void updateMechanicsAgent(true));
    document.querySelector<HTMLButtonElement>('#resume-team-mechanics')?.addEventListener('click', (event) =>
      void updateMechanicsAgent(true, (event.currentTarget as HTMLButtonElement).dataset.family));
    document.querySelector('#retry-deferred-mechanics')?.addEventListener('click', () => void updateMechanicsAgent(true, undefined, undefined, true));
    document.querySelector('#mechanics-research-task')?.addEventListener('change', () => void updateMechanicsAgent());
    void updateMechanicsAgent();
  } catch (error) { target.innerHTML = `<div class="error">${escape(error instanceof Error ? error.message : String(error))}</div>`; }
}

function refreshMechanicView(): void {
  if (location.hash.startsWith('#/mechanics-catalog')) renderMechanicsCatalogPage();
  else renderMechanicsInspector();
}

function bindMechanicsInspector(): void {
  document.querySelectorAll<HTMLButtonElement>('[data-save-mechanic]').forEach((button) => button.addEventListener('click', () => {
    const id = Number(button.dataset.saveMechanic); const message = document.querySelector<HTMLElement>(`[data-mechanic-message="${id}"]`)!;
    try {
      const value = document.querySelector<HTMLTextAreaElement>(`[data-mechanic-json="${id}"]`)!.value;
      mechanicOverrides.passives[String(id)] = parseMechanicList(value);
      localStorage.setItem(MECHANIC_OVERRIDES_KEY, JSON.stringify(mechanicOverrides));
      mechanics.passives = applyMechanicOverrides(importedPassiveMechanics, mechanicOverrides);
      refreshMechanicView();
    } catch (error) { message.textContent = error instanceof Error ? error.message : String(error); }
  }));
  document.querySelectorAll<HTMLButtonElement>('[data-reset-mechanic]').forEach((button) => button.addEventListener('click', () => {
    delete mechanicOverrides.passives[button.dataset.resetMechanic!];
    localStorage.setItem(MECHANIC_OVERRIDES_KEY, JSON.stringify(mechanicOverrides));
    mechanics.passives = applyMechanicOverrides(importedPassiveMechanics, mechanicOverrides); refreshMechanicView();
  }));
}

function downloadMechanicOverrides(): void {
  const blob = new Blob([JSON.stringify(mechanicOverrides, null, 2)], { type: 'application/json' });
  const link = document.createElement('a'); link.href = URL.createObjectURL(blob); link.download = 'battleplanner-mechanic-overrides.json';
  link.click(); URL.revokeObjectURL(link.href);
}

function renderMechanicsCatalogPage(): void {
  const pair = catalog.find((entry) => entry.id === catalogPairId) ?? catalog[0];
  if (!pair) return;
  catalogPairId = pair.id;
  app.innerHTML = renderMechanicsCatalog({ catalog, pair, records: passiveRecords, passives: mechanics.passives,
    gridAbilities: mechanics.gridAbilities, overriddenIds: new Set(Object.keys(mechanicOverrides.passives).map(Number)),
    filter: catalogFilter, search: catalogSearch });
  bindMechanicsInspector();
  document.querySelector<HTMLSelectElement>('#catalog-pair')?.addEventListener('change', (event) => {
    catalogPairId = (event.target as HTMLSelectElement).value; catalogSearch = ''; renderMechanicsCatalogPage();
  });
  const ordered = [...catalog].sort((a, b) => a.displayName.localeCompare(b.displayName));
  const movePair = (offset: number) => { const index = ordered.findIndex((entry) => entry.id === catalogPairId);
    catalogPairId = ordered[(index + offset + ordered.length) % ordered.length]!.id; catalogSearch = ''; renderMechanicsCatalogPage(); };
  document.querySelector('#previous-pair')?.addEventListener('click', () => movePair(-1));
  document.querySelector('#next-pair')?.addEventListener('click', () => movePair(1));
  document.querySelector<HTMLSelectElement>('#mechanic-filter')?.addEventListener('change', (event) => {
    catalogFilter = (event.target as HTMLSelectElement).value as typeof catalogFilter; renderMechanicsCatalogPage();
  });
  document.querySelector<HTMLInputElement>('#mechanic-search')?.addEventListener('change', (event) => {
    catalogSearch = (event.target as HTMLInputElement).value; renderMechanicsCatalogPage();
  });
  document.querySelector('#export-mechanics')?.addEventListener('click', downloadMechanicOverrides);
  document.querySelector<HTMLInputElement>('#import-mechanics')?.addEventListener('change', async (event) => {
    try { const file = (event.target as HTMLInputElement).files?.[0]; if (!file) return;
      mechanicOverrides = parseMechanicOverrides(await file.text()); localStorage.setItem(MECHANIC_OVERRIDES_KEY, JSON.stringify(mechanicOverrides));
      mechanics.passives = applyMechanicOverrides(importedPassiveMechanics, mechanicOverrides); renderMechanicsCatalogPage();
    } catch (error) { alert(error instanceof Error ? error.message : String(error)); }
  });
}

function openBuildEditor(build?: SavedPairLoadout): void {
  editingBuildId = build?.id ?? null;
  buildDraftName = build?.name ?? '';
  buildDraft = build ? { ...blankSlot(build.pairId), ...clone(build), luckySkillId: build.luckySkillId ?? null } : blankSlot(catalog[0]!.id);
  renderTeambuilder();
}

function renderTeambuilder(): void {
  const query = builderSearch.toLowerCase();
  const filtered = teamLibrary.builds.filter(b => `${b.name} ${pairName(b.pairId)}`.toLowerCase().includes(query));
  const options = (selected: string) => `<option value="">Choose a saved build</option>${teamLibrary.builds.map(b => `<option value="${escape(b.id)}" ${b.id === selected ? 'selected' : ''}>${escape(pairName(b.pairId))} / ${escape(b.name)}</option>`).join('')}`;
  const usage = (id: string) => teamLibrary.teams.filter(t => t.slots.some(s => s.activeLoadoutId === id));
  const buildCards = filtered.map(b => `<article class="panel library-card"><div class="eyebrow">${escape(pairName(b.pairId))}</div><h2>${escape(b.name)}</h2>
    <p>${b.moveLevel}/5 moves · ${escape(LUCKY_SKILLS.find(s => s.id === b.luckySkillId)?.name ?? 'No lucky skill')} · ${b.gridUrl ? 'Custom grid' : 'Default grid'}</p>
    <p class="muted">${usage(b.id).length} team${usage(b.id).length === 1 ? '' : 's'}${usage(b.id).length ? `: ${escape(usage(b.id).map(t => t.name).join(', '))}` : ''}</p>
    <div class="inline"><button data-edit-build="${escape(b.id)}">Edit</button><button data-copy-build="${escape(b.id)}">Duplicate</button>
    <select aria-label="Simulator slot" data-use-slot="${escape(b.id)}"><option value="0">Slot 1</option><option value="1">Slot 2</option><option value="2">Slot 3</option></select><button data-use-build="${escape(b.id)}">Use in simulator</button>
    <button class="danger" data-remove-build="${escape(b.id)}" ${usage(b.id).length ? 'disabled title="Replace this build in its teams first"' : ''}>Delete</button></div></article>`).join('');
  const teamCards = teamLibrary.teams.filter(t => `${t.name} ${resolveTeamBuilds(teamLibrary, t).map(b => `${pairName(b.pairId)} ${b.name}`).join(' ')}`.toLowerCase().includes(query)).map(t => `<article class="panel library-card"><h2>${escape(t.name)}</h2>
    <ol>${resolveTeamBuilds(teamLibrary, t).map(b => `<li><strong>${escape(pairName(b.pairId))}</strong><br><span class="muted">${escape(b.name)}</span></li>`).join('')}</ol>
    <div class="inline"><button class="primary" data-use-team="${escape(t.id)}">Use in simulator</button><button data-edit-team="${escape(t.id)}">Edit</button><button data-copy-team="${escape(t.id)}">Duplicate</button><button class="danger" data-remove-team="${escape(t.id)}">Delete</button></div></article>`).join('');
  const usedIn = editingBuildId ? usage(editingBuildId) : [];
  app.innerHTML = `<header class="topbar"><div><div class="brand">BattlePlanner</div><h1>Teambuilder</h1></div><a class="builder-link" href="#/simulator">Simulator</a></header>
    <main><section class="hero"><div><div class="eyebrow">Your collection</div><h2>Build once. Use across teams.</h2><p>Save sync pair variations, assemble teams, and send them to the simulator. Updating a shared build updates every team that uses it.</p><p class="muted">Saved in this browser. Export your library to back it up or move it to another device.</p></div></section>
    <section class="panel builder-toolbar"><div class="inline"><button data-builder-tab="builds" class="${builderTab === 'builds' ? 'primary' : ''}">Sync pair builds (${teamLibrary.builds.length})</button><button data-builder-tab="teams" class="${builderTab === 'teams' ? 'primary' : ''}">Teams (${teamLibrary.teams.length})</button></div>
      <div class="inline"><input id="library-search" aria-label="Search library" placeholder="Search names or sync pairs" value="${escape(builderSearch)}"><button id="new-library-item" class="primary">${builderTab === 'builds' ? 'New build' : 'New team'}</button><button id="export-teams">Export library</button><label class="file-button">Import library<input id="import-teams" type="file" accept="application/json,.json"></label></div></section>
    ${buildDraft ? `<section class="panel builder-editor"><div class="inline"><h2>${editingBuildId ? 'Edit build' : 'New build'}</h2><button id="close-build-editor">Close</button></div><label><span>Build name</span><input id="build-name" value="${escape(buildDraftName)}" placeholder="e.g. Sync damage / Head Start"></label>
      <p>${usedIn.length ? `Saving updates ${usedIn.length} team${usedIn.length === 1 ? '' : 's'}: ${escape(usedIn.map(t => t.name).join(', '))}.` : 'Save this build to reuse it in any team.'}</p>
      ${renderPairEditor(buildDraft, 0, true)}<div id="builder-error" class="error" role="alert"></div><button id="save-build-editor" class="primary">${editingBuildId ? 'Save shared build' : 'Save build'}</button></section>` : ''}
    ${teamDraft ? `<section class="panel builder-editor"><div class="inline"><h2>${editingTeamId ? 'Edit team' : 'New team'}</h2><button id="close-team-editor">Close</button></div><label><span>Team name</span><input id="team-name" value="${escape(teamDraft.name)}"></label><div class="grid three">${[0, 1, 2].map(i => `<label><span>Slot ${i + 1}</span><select data-team-build="${i}">${options(teamDraft!.ids[i] ?? '')}</select></label>`).join('')}</div><p class="muted">Each slot follows its shared build. Duplicate a build for an independent variation.</p><div id="team-builder-error" class="error" role="alert"></div><button id="save-team-editor" class="primary">Save team</button></section>` : ''}
    <div class="library-grid">${builderTab === 'builds' ? buildCards || '<div class="panel library-card"><h2>No builds yet</h2><p>Create a sync pair build or save one from simulator setup.</p></div>' : teamCards || '<div class="panel library-card"><h2>No teams yet</h2><p>Save sync pair builds, then choose three to make a team.</p></div>'}</div></main>
    <dialog id="grid-modal"><button data-close-grid>Close</button><div id="grid-modal-content"></div></dialog>`;
  if (buildDraft) {
    const editorState: SetupState = { ...setup, slots: [buildDraft, setup.slots[1], setup.slots[2]] };
    bindSetup(editorState, () => { buildDraft = editorState.slots[0]; renderTeambuilder(); });
    app.querySelector<HTMLInputElement>('#build-name')!.addEventListener('input', e => { buildDraftName = (e.target as HTMLInputElement).value; });
    if (usedIn.length) app.querySelector<HTMLSelectElement>('.pair-select')!.disabled = true;
  } else {
    // Bind library import/export without a pair editor.
    bindSetup(setup, renderTeambuilder);
  }
  const fail = (error: unknown, target = '#builder-error') => { app.querySelector(target)!.textContent = error instanceof Error ? error.message : String(error); };
  app.querySelectorAll<HTMLButtonElement>('[data-builder-tab]').forEach(b => b.addEventListener('click', () => { builderTab = b.dataset.builderTab as typeof builderTab; builderSearch = ''; renderTeambuilder(); }));
  app.querySelector<HTMLInputElement>('#library-search')!.addEventListener('input', e => {
    const input = e.target as HTMLInputElement; const position = input.selectionStart; builderSearch = input.value; renderTeambuilder();
    const next = app.querySelector<HTMLInputElement>('#library-search')!; next.focus(); next.setSelectionRange(position, position);
  });
  app.querySelector('#new-library-item')!.addEventListener('click', () => {
    if (builderTab === 'builds') openBuildEditor();
    else { editingTeamId = null; teamDraft = { name: '', ids: ['', '', ''] }; renderTeambuilder(); }
  });
  app.querySelector('#close-build-editor')?.addEventListener('click', () => { buildDraft = null; renderTeambuilder(); });
  app.querySelector('#close-team-editor')?.addEventListener('click', () => { teamDraft = null; renderTeambuilder(); });
  app.querySelector('#save-build-editor')?.addEventListener('click', () => {
    try {
      if (!buildDraftName.trim()) throw new Error('Give this build a name.');
      const invalid = [...app.querySelectorAll<HTMLInputElement>('input[data-path]')].find(input => !input.checkValidity() || input.value === '');
      if (invalid) { invalid.reportValidity(); throw new Error('Enter valid values for the build settings.'); }
      buildForSlot(buildDraft!);
      const build = slotLoadout(buildDraft!, editingBuildId ?? createLibraryId('loadout'), buildDraftName.trim());
      teamLibrary = upsertBuild(teamLibrary, build);
      slotBuildIds.forEach((id, i) => { if (id === build.id) applyLoadout(i, build); });
      persistTeams(); buildDraft = null; renderTeambuilder();
    } catch (error) { fail(error); }
  });
  app.querySelectorAll<HTMLButtonElement>('[data-edit-build], [data-copy-build]').forEach(b => b.addEventListener('click', () => {
    const build = teamLibrary.builds.find(v => v.id === (b.dataset.editBuild ?? b.dataset.copyBuild))!;
    openBuildEditor(build);
    if (b.dataset.copyBuild) { editingBuildId = null; buildDraftName = `${build.name} (copy)`; renderTeambuilder(); }
  }));
  app.querySelectorAll<HTMLButtonElement>('[data-use-build]').forEach(b => b.addEventListener('click', () => {
    const build = teamLibrary.builds.find(v => v.id === b.dataset.useBuild)!;
    const select = [...app.querySelectorAll<HTMLSelectElement>('[data-use-slot]')].find(s => s.dataset.useSlot === build.id)!;
    const index = Number(select.value); applyLoadout(index, build); slotBuildIds[index] = build.id; activeTeamId = null;
    session = null; location.hash = '#/simulator';
  }));
  app.querySelectorAll<HTMLButtonElement>('[data-remove-build]').forEach(b => b.addEventListener('click', () => {
    teamLibrary = deleteBuild(teamLibrary, b.dataset.removeBuild!); persistTeams(); renderTeambuilder();
  }));
  app.querySelectorAll<HTMLButtonElement>('[data-edit-team], [data-copy-team]').forEach(b => b.addEventListener('click', () => {
    const team = teamLibrary.teams.find(t => t.id === (b.dataset.editTeam ?? b.dataset.copyTeam))!;
    editingTeamId = b.dataset.copyTeam ? null : team.id;
    teamDraft = { name: `${team.name}${b.dataset.copyTeam ? ' (copy)' : ''}`, ids: team.slots.map(s => s.activeLoadoutId), battle: clone(team.battle) }; renderTeambuilder();
  }));
  app.querySelector<HTMLInputElement>('#team-name')?.addEventListener('input', e => { teamDraft!.name = (e.target as HTMLInputElement).value; });
  app.querySelectorAll<HTMLSelectElement>('[data-team-build]').forEach(select => select.addEventListener('change', () => { teamDraft!.ids[Number(select.dataset.teamBuild)] = select.value; }));
  app.querySelector('#save-team-editor')?.addEventListener('click', () => {
    try {
      if (!teamDraft!.name.trim()) throw new Error('Give this team a name.');
      const builds = teamDraft!.ids.map(id => teamLibrary.builds.find(b => b.id === id));
      if (builds.some(b => !b)) throw new Error('Choose a build for all three slots.');
      if (new Set(builds.map(b => b!.pairId)).size !== 3) throw new Error('Choose three different sync pairs.');
      const previous = teamLibrary.teams.find(t => t.id === editingTeamId);
      const { slots: ignoredSlots, ...defaults } = defaultSetup();
      const team: SavedTeam = { id: previous?.id ?? createLibraryId('team'), name: teamDraft!.name.trim(), updatedAt: new Date().toISOString(),
        slots: builds.map(b => ({ pairId: b!.pairId, activeLoadoutId: b!.id })) as SavedTeam['slots'], battle: clone(previous?.battle ?? teamDraft!.battle ?? defaults) };
      teamLibrary = upsertTeam(teamLibrary, team); persistTeams(); teamDraft = null; renderTeambuilder();
    } catch (error) { fail(error, '#team-builder-error'); }
  });
  app.querySelectorAll<HTMLButtonElement>('[data-use-team]').forEach(b => b.addEventListener('click', () => { session = null; loadTeam(b.dataset.useTeam!); location.hash = '#/simulator'; }));
  app.querySelectorAll<HTMLButtonElement>('[data-remove-team]').forEach(b => b.addEventListener('click', () => {
    teamLibrary = { ...teamLibrary, teams: teamLibrary.teams.filter(t => t.id !== b.dataset.removeTeam) };
    if (activeTeamId === b.dataset.removeTeam) activeTeamId = null;
    persistTeams(); renderTeambuilder();
  }));
}

function renderRoute(): void {
  if (location.hash.startsWith('#/teambuilder')) { renderTeambuilder(); return; }
  if (location.hash.startsWith('#/developer-guide')) { app.innerHTML = renderDeveloperGuide(); return; }
  if (location.hash.startsWith('#/mechanics-catalog')) { renderMechanicsCatalogPage(); return; }
  if (session) renderSimulator(); else renderSetup();
}

function renderPairEditor(slot: SlotInput, index: number, standalone = false): string {
    const pair = catalog.find((candidate) => candidate.id === slot.pairId);
    const loadouts = teamLibrary.builds.filter(build => build.pairId === slot.pairId);
    const loadoutOptions = loadouts.map((loadout) => `<option value="${escape(loadout.id)}" ${loadout.id === slotBuildIds[index] ? 'selected' : ''}>${escape(loadout.name)}</option>`).join('');
    return `<section class="pair-setup panel">
    <div class="eyebrow">${standalone ? 'Sync pair build' : `Team slot ${index + 1}`}</div>
    <select class="pair-select" data-slot="${index}">${pairOptions(slot.pairId)}</select>
    ${standalone ? '' : `<div class="loadout-bar"><select data-loadout="${index}" ${loadouts.length ? '' : 'disabled'}><option value="">${loadouts.length ? 'Choose build' : 'No saved builds'}</option>${loadoutOptions}</select>
      <button data-save-loadout="${index}">${slotBuildIds[index] ? 'Update shared build' : 'Save build'}</button><button data-duplicate-loadout="${index}">Save as new</button></div>`}
    <div class="inline checks"><label><input type="checkbox" data-slot-check="${index}:isEx" ${slot.isEx ? 'checked' : ''}> EX</label>
      <label><input type="checkbox" data-slot-check="${index}:exRoleUnlocked" ${slot.exRoleUnlocked ? 'checked' : ''}> EX Role</label></div>
    <div class="grid two">${input('Level', slot.level, `slots.${index}.level`, 1, 200)}
      ${input('Potential', slot.potential, `slots.${index}.potential`, 0, 20)}
      ${input('Move level', slot.moveLevel, `slots.${index}.moveLevel`, 1, 5)}
      ${input(pair?.superawakening ? 'Superawakening (0-5)' : 'Superawakening (unavailable)', slot.superawakeningLevel, `slots.${index}.superawakeningLevel`, 0, pair?.superawakening ? 5 : 0)}
      <label><span>Lucky Skill</span><select data-lucky-skill="${index}">${luckySkillOptions(slot.luckySkillId)}</select></label>
      ${input('Attack gear', slot.gear.attack, `slots.${index}.gear.attack`, 0)}
      ${input('Sp. Atk gear', slot.gear.specialAttack, `slots.${index}.gear.specialAttack`, 0)}
      ${input('Move boost %', slot.gear.moveDamagePercent, `slots.${index}.gear.moveDamagePercent`, 0)}
      ${input('Sync boost %', slot.gear.syncDamagePercent, `slots.${index}.gear.syncDamagePercent`, 0)}</div>
    <details><summary>Starting pair state</summary><div class="grid three">
      ${input('Attack', slot.ranks.attack, `slots.${index}.ranks.attack`, -6, 6)}
      ${input('Sp. Atk', slot.ranks.specialAttack, `slots.${index}.ranks.specialAttack`, -6, 6)}
      ${input('Defense', slot.ranks.defense ?? 0, `slots.${index}.ranks.defense`, -6, 6)}
      ${input('Sp. Def', slot.ranks.specialDefense ?? 0, `slots.${index}.ranks.specialDefense`, -6, 6)}
      ${input('Speed', slot.ranks.speed ?? 0, `slots.${index}.ranks.speed`, -6, 6)}
      ${input('Evasiveness', slot.ranks.evasiveness ?? 0, `slots.${index}.ranks.evasiveness`, -6, 6)}
      ${input('Critical', slot.ranks.criticalRate, `slots.${index}.ranks.criticalRate`, 0, 3)}
      ${input('Current HP %', slot.ranks.currentHPPercent ?? 100, `slots.${index}.ranks.currentHPPercent`, 0, 100)}
      ${input('PMUN', slot.ranks.physicalNext, `slots.${index}.ranks.physicalNext`, 0)}
      ${input('SpMUN', slot.ranks.specialNext, `slots.${index}.ranks.specialNext`, 0)}
      ${input('Sync ↑ Next', slot.ranks.syncNext, `slots.${index}.ranks.syncNext`, 0)}
    </div></details>
    <label class="check"><input type="checkbox" data-super-effective="${index}" ${slot.superEffectiveUpNext ? 'checked' : ''}>Super Effective Up Next</label>
    ${rebuffInputs(`slots.${index}.typeRebuffRanks`, slot.typeRebuffRanks ?? {})}
    ${conditionInputs(`slots.${index}.statusConditions`, slot.statusConditions ?? [])}
    <label class="wide"><span>PoMaTools grid link</span><textarea data-grid-url="${index}" placeholder="Paste #/sync?data=…">${escape(slot.gridUrl)}</textarea></label>
    ${pair ? renderGridButton(slot, pair, index) : '<p class="error">This sync pair is not in the current catalog.</p>'}
  </section>`;

}

function renderSetup(): void {
  const selectedTeam = activeTeam();
  const teamOptions = teamLibrary.teams.map((team) => `<option value="${escape(team.id)}" ${team.id === activeTeamId ? 'selected' : ''}>${escape(team.name)}</option>`).join('');
  const slots = setup.slots.map((slot, index) => renderPairEditor(slot, index)).join('');
  app.innerHTML = `<header class="topbar"><div><div class="brand">BattlePlanner</div><h1>Stateful Battle Simulator</h1></div><div class="inline"><button id="open-mechanics">Active mechanics</button><a class="builder-link" href="#/teambuilder">Teambuilder</a>${developerNav('simulator')}</div></header>
  <main><section class="hero"><div><div class="eyebrow">Battle setup</div><h2>Choose the team and initial state once.</h2><p>Each committed action carries buffs, fields, MP, countdown, enemy debuffs, and damage into the next turn.</p></div></section>
  <section class="panel team-library"><div><div class="eyebrow">Team library</div><h2>${escape(selectedTeam?.name ?? 'Unsaved team')}</h2><p class="muted">Save build changes with Update shared build before saving a team. Teams follow their selected builds.</p></div>
    <div class="team-library-actions"><select id="saved-team"><option value="">Choose a saved team</option>${teamOptions}</select>
      <button id="save-team" class="primary">${selectedTeam ? 'Update team' : 'Save team'}</button><button id="save-team-as">Save as</button>
      <button id="delete-team" ${selectedTeam ? '' : 'disabled'}>Delete</button><button id="export-teams">Export</button>
      <label class="file-button">Import<input id="import-teams" type="file" accept="application/json,.json"></label></div></section>
  <div class="team-grid">${slots}</div>
  <section class="panel battlefield"><div><div class="eyebrow">Enemy and field</div><h2>Initial battle conditions</h2></div>
    <div class="grid four">${input('Defense', setup.enemy.defense, 'enemy.defense', 1)}${input('Sp. Defense', setup.enemy.specialDefense, 'enemy.specialDefense', 1)}
    ${input('Defense rank', setup.enemy.defenseRank, 'enemy.defenseRank', -6, 6)}${input('Sp. Def rank', setup.enemy.specialDefenseRank, 'enemy.specialDefenseRank', -6, 6)}
    ${input('Attack rank', setup.enemy.attackRank ?? 0, 'enemy.attackRank', -6, 6)}${input('Sp. Atk rank', setup.enemy.specialAttackRank ?? 0, 'enemy.specialAttackRank', -6, 6)}
    ${input('Speed rank', setup.enemy.speedRank ?? 0, 'enemy.speedRank', -6, 6)}${input('Accuracy rank', setup.enemy.accuracyRank ?? 0, 'enemy.accuracyRank', -6, 6)}
    ${input('Evasiveness rank', setup.enemy.evasivenessRank ?? 0, 'enemy.evasivenessRank', -6, 6)}${input('Critical rate rank', setup.enemy.criticalRateRank ?? 0, 'enemy.criticalRateRank', -3, 3)}
    ${input('Starting gauge', setup.moveGauge ?? 6, 'moveGauge', 0, 6)}${input('Sync countdown', setup.syncCountdown, 'syncCountdown', 0, 9)}
    ${input('Starting sync buffs', setup.syncBuffRanks, 'syncBuffRanks', 0)}<label><span>GVG tickets</span><select data-setting="startingTickets">${ticketOptions(setup.syncBuffRanks)}</select></label><label><span>Enemy weakness</span><select data-setting="weaknessTypeId">${typeOptions(setup.weaknessTypeId)}</select></label></div>
    <div class="inline controls"><label><span>Targets</span><select data-setting="opponentCount">${[1, 2, 3].map((n) => `<option value="${n}" ${setup.opponentCount === n ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
    ${fieldInputs()}
    <label class="check"><input type="checkbox" data-setting="enforceGauge" ${setup.enforceGauge ? 'checked' : ''}> Enforce gauge</label></div>
    ${input('Stat-drop mitigation (0?1)', setup.enemy.statReductionMitigation ?? 0, 'enemy.statReductionMitigation', 0, 1)}
    <div class="grid three">${Array.from({ length: setup.opponentCount }, (_, i) => input(`Enemy ${i + 1} max HP (optional, 0 = unknown)`, setup.enemyHp?.[i] ?? 0, `enemyHp.${i}`, 0)).join('')}</div>
    <label class="check"><input type="checkbox" data-setting="enemyCriticalProtection" ${setup.enemy.criticalProtection ? 'checked' : ''}> Enemy is protected against critical hits</label>
    <label class="check"><input type="checkbox" data-setting="enemyEnduring" ${setup.enemy.enduring ? 'checked' : ''}> Enemy has Enduring</label>
    <label class="check"><input type="checkbox" data-setting="enemyCanMakeMovesMiss" ${setup.enemy.canMakeMovesMiss ? 'checked' : ''}> Enemy can make our moves miss</label>
    ${(['physical', 'special'] as const).map((category) => `<label><span>Enemy ${category} damage reduction %</span><input type="number" min="0" max="99" data-damage-reduction="${category}" value="${Math.round(((setup.enemy.damageReductions ?? []).find((r) => r.category === category)?.fraction ?? 0) * 100)}"></label>`).join('')}
    ${rebuffInputs('enemy.typeRebuffRanks', setup.enemy.typeRebuffRanks)}
    ${conditionInputs('enemy.conditions', setup.enemy.conditions ?? [])}
    <div id="setup-error" class="error"></div><div class="inline"><button id="start" class="primary">Start battle</button>
      ${localStorage.getItem(AUTOSAVE_KEY) ? '<button id="restore">Resume autosaved battle</button>' : ''}</div>
  </section></main><dialog id="grid-modal"><button class="modal-close" data-close-grid aria-label="Close grid">×</button><div id="grid-modal-content"></div></dialog>
    <dialog id="mechanics-modal"><button class="modal-close" data-close-mechanics aria-label="Close mechanics inspector">×</button><div id="mechanics-modal-content"></div></dialog>`;
  bindSetup();
}

const startingStatuses = ['Burned', 'Poisoned', 'Badly Poisoned', 'Paralyzed', 'Asleep', 'Frozen', 'Confused', 'Trapped', 'Flinching', 'Restrained', 'No Evasion'];
function rebuffInputs(path: string, ranks: Partial<Record<number, number>>): string {
  return `<details><summary>Type rebuffs</summary><div class="grid three">${[...POKEMON_TYPES, [STELLAR_TYPE_ID, 'Stellar'] as const].map(([id, name]) => input(name, ranks[id] ?? 0, `${path}.${id}`, -3, 3)).join('')}</div></details>`;
}
function conditionInputs(path: string, conditions: string[]): string {
  return `<details><summary>Starting status and interference</summary><div class="grid three">${startingStatuses.map(name => `<label class="check"><input type="checkbox" data-condition-path="${path}" value="${name}" ${conditions.includes(name) ? 'checked' : ''}>${name}</label>`).join('')}</div></details>`;
}
const startingFieldChoices = {
  weather: ['Sun', 'Rain', 'Sandstorm', 'Hail'], terrain: ['Electric Terrain', 'Grassy Terrain'],
  zone: ['Normal Zone', 'Poison Zone', 'Flying Zone', 'Rock Zone', 'Dragon Zone', 'Dark Zone', 'Fairy Zone'],
} as const;
function fieldInputs(): string {
  return Object.entries(startingFieldChoices).map(([kind, choices]) => {
    const field = setup.initialFields?.find(field => field.kind === kind) ?? (kind === 'terrain' && setup.initialTerrain !== 'none' ? { id: 'Grassy Terrain', variant: setup.initialTerrain === 'ex-grass' ? 'ex' : 'normal' } : undefined);
    return `<label><span>Initial ${kind}</span><select data-initial-field="${kind}"><option value="">None</option>${choices.flatMap(id => ['normal', 'ex'].map(variant => `<option value="${id}|${variant}" ${field?.id === id && (field.variant ?? 'normal') === variant ? 'selected' : ''}>${variant === 'ex' ? 'EX ' : ''}${id}</option>`)).join('')}</select></label>`;
  }).join('');
}

function setPath(path: string, value: number, root: SetupState = setup): void {
  const parts = path.split('.');
  let target: any = root;
  for (const part of parts.slice(0, -1)) target = target[part] ??= {};
  target[parts.at(-1)!] = value;
}

function bindSetup(state: SetupState = setup, rerender: () => void = renderSetup): void {
  document.querySelector('#open-mechanics')?.addEventListener('click', async () => {
    renderMechanicsInspector(); document.querySelector<HTMLDialogElement>('#mechanics-modal')!.showModal();
    try { await refreshImportedMechanics(); renderMechanicsInspector(); }
    catch (error) { const message = document.querySelector('#refresh-mechanics-message'); if (message) message.textContent = String(error); }
  });
  document.querySelector('[data-close-mechanics]')?.addEventListener('click', () => document.querySelector<HTMLDialogElement>('#mechanics-modal')?.close());
  document.querySelector<HTMLDialogElement>('#mechanics-modal')?.addEventListener('click', (event) => {
    if (event.target === event.currentTarget) (event.currentTarget as HTMLDialogElement).close();
  });
  app.querySelector<HTMLInputElement>('input[data-path="enemy.statReductionMitigation"]')?.setAttribute('step', '0.1');
  app.querySelectorAll<HTMLInputElement>('input[data-super-effective]').forEach(element => element.addEventListener('change', () => {
    state.slots[Number(element.dataset.superEffective)]!.superEffectiveUpNext = element.checked;
  }));
  app.querySelectorAll<HTMLInputElement>('input[data-condition-path]').forEach(element => element.addEventListener('change', () => {
    const parts = element.dataset.conditionPath!.split('.'); const key = parts.pop()!;
    const target: any = parts.reduce((target: any, key) => target[key], state); const conditions: string[] = target[key] ?? [];
    const primary = startingStatuses.slice(0, 6);
    const retained = element.checked && primary.includes(element.value) ? conditions.filter(value => !primary.includes(value)) : conditions;
    target[key] = element.checked ? [...new Set([...retained, element.value])] : retained.filter(value => value !== element.value);
    if (element.checked && primary.includes(element.value)) app.querySelectorAll<HTMLInputElement>('input[data-condition-path]').forEach(other => {
      if (other.dataset.conditionPath === element.dataset.conditionPath && primary.includes(other.value)) other.checked = other === element;
    });
  }));
  app.querySelectorAll<HTMLSelectElement>('select[data-initial-field]').forEach(element => element.addEventListener('change', () => {
    const kind = element.dataset.initialField as TimedField['kind'];
    if (kind === 'terrain') state.initialTerrain = 'none';
    state.initialFields = (state.initialFields ?? []).filter(field => field.kind !== kind);
    if (element.value) {
      const [id, variant] = element.value.split('|');
      state.initialFields.push({ kind, id: id!, variant: variant as 'normal' | 'ex', side: 'allies', remainingActions: null,
        baseDurationSeconds: 50, totalDurationSeconds: 50, remainingDurationSeconds: 50,
        appliedAtActionIndex: 0, appliedAtElapsedSeconds: 0, lastAppliedActionIndex: 0, applications: 1, actionsSinceApplication: 0 });
    }
  }));
  state.enemyHp ??= [0, 0, 0]; // older saved setups have no enemy HP
  app.querySelectorAll<HTMLInputElement>('input[data-path]').forEach((element) => element.addEventListener('change', () => {
    setPath(element.dataset.path!, Number(element.value), state);
    if (element.dataset.path === 'syncBuffRanks') rerender();
  }));
  app.querySelectorAll<HTMLSelectElement>('.pair-select').forEach((element) => element.addEventListener('change', () => {
    state.slots[Number(element.dataset.slot)] = blankSlot(element.value);
    if (state === setup) slotBuildIds[Number(element.dataset.slot)] = null;
    rerender();
  }));
  app.querySelectorAll<HTMLSelectElement>('select[data-loadout]').forEach((element) => element.addEventListener('change', () => {
    const index = Number(element.dataset.loadout);
    const loadout = teamLibrary.builds.find(build => build.id === element.value);
    if (loadout) { slotBuildIds[index] = loadout.id; applyLoadout(index, loadout); rerender(); }

  }));
  app.querySelectorAll<HTMLButtonElement>('button[data-view-grid]').forEach((button) => button.addEventListener('click', () => {
    const index = Number(button.dataset.viewGrid); const slot = state.slots[index]!;
    const pair = catalog.find((candidate) => candidate.id === slot.pairId); if (!pair) return;
    const modal = document.querySelector<HTMLDialogElement>('#grid-modal')!;
    document.querySelector<HTMLDivElement>('#grid-modal-content')!.innerHTML = gridMapContents(slot, pair);
    modal.showModal();
  }));
  document.querySelector('[data-close-grid]')?.addEventListener('click', () => document.querySelector<HTMLDialogElement>('#grid-modal')?.close());
  document.querySelector<HTMLDialogElement>('#grid-modal')?.addEventListener('click', (event) => {
    if (event.target === event.currentTarget) (event.currentTarget as HTMLDialogElement).close();
  });
  app.querySelectorAll<HTMLButtonElement>('button[data-save-loadout]').forEach((button) => button.addEventListener('click', () => saveLoadout(Number(button.dataset.saveLoadout))));
  app.querySelectorAll<HTMLButtonElement>('button[data-duplicate-loadout]').forEach(button => button.addEventListener('click', () => saveLoadout(Number(button.dataset.duplicateLoadout), true)));
  app.querySelectorAll<HTMLInputElement>('input[data-slot-check]').forEach((element) => element.addEventListener('change', () => {
    const [index, key] = element.dataset.slotCheck!.split(':') as [string, 'isEx' | 'exRoleUnlocked'];
    const slot = state.slots[Number(index)]!; slot[key] = element.checked;
    if (key === 'isEx' && element.checked) { slot.potential = 20; rerender(); }
  }));
  app.querySelectorAll<HTMLSelectElement>('select[data-lucky-skill]').forEach((element) => element.addEventListener('change', () => {
    state.slots[Number(element.dataset.luckySkill)]!.luckySkillId = element.value ? Number(element.value) : null;
  }));
  app.querySelectorAll<HTMLTextAreaElement>('textarea[data-grid-url]').forEach((element) => element.addEventListener('change', () => {
    const slot = state.slots[Number(element.dataset.gridUrl)]!; slot.gridUrl = element.value.trim();
    if (slot.gridUrl) try { const imported = importPomaToolsGrid(slot.gridUrl, catalog).find((entry) => entry.pairId === slot.pairId);
      if (imported) { slot.level = imported.level; slot.potential = imported.rarity === 6 ? 20 : imported.potential;
        slot.isEx = imported.rarity === 6; slot.moveLevel = imported.moveLevel as 1 | 2 | 3 | 4 | 5;
        slot.superawakeningLevel = imported.superawakeningLevel as 0 | 1 | 2 | 3 | 4 | 5;
        slot.exRoleUnlocked = imported.exRoleEnabled; }
    } catch { /* Start battle displays the detailed import error. */ }
    rerender();
  }));
  app.querySelectorAll<HTMLSelectElement>('select[data-setting]').forEach((element) => element.addEventListener('change', () => {
    if (element.dataset.setting === 'startingTickets') { state.syncBuffRanks = Number(element.value); rerender(); }
    if (element.dataset.setting === 'opponentCount') { state.opponentCount = Number(element.value) as 1 | 2 | 3; rerender(); }
    if (element.dataset.setting === 'initialTerrain') state.initialTerrain = element.value as SetupState['initialTerrain'];
    if (element.dataset.setting === 'weaknessTypeId') state.weaknessTypeId = Number(element.value);
  }));
  app.querySelector<HTMLInputElement>('input[data-setting="enforceGauge"]')?.addEventListener('change', (event) => { state.enforceGauge = (event.target as HTMLInputElement).checked; });
  for (const [setting, key] of [['enemyEnduring', 'enduring'], ['enemyCanMakeMovesMiss', 'canMakeMovesMiss']] as const)
    app.querySelector<HTMLInputElement>(`input[data-setting="${setting}"]`)?.addEventListener('change', (event) => {
      if ((event.target as HTMLInputElement).checked) state.enemy[key] = true; else delete state.enemy[key]; });
  // One reduction per category; enter several passives' combined value (they multiply).
  app.querySelectorAll<HTMLInputElement>('input[data-damage-reduction]').forEach((element) => element.addEventListener('input', () => {
    const category = element.dataset.damageReduction as 'physical' | 'special';
    const fraction = Math.min(0.99, Math.max(0, Number(element.value) || 0) / 100);
    const others = (state.enemy.damageReductions ?? []).filter((r) => r.category !== category);
    const next = fraction > 0 ? [...others, { category, fraction }] : others;
    if (next.length) state.enemy.damageReductions = next; else delete state.enemy.damageReductions;
  }));
  app.querySelector<HTMLInputElement>('input[data-setting="enemyCriticalProtection"]')?.addEventListener('change', (event) => {
    if ((event.target as HTMLInputElement).checked) state.enemy.criticalProtection = true; else delete state.enemy.criticalProtection; });
  document.querySelector('#start')?.addEventListener('click', startBattle);
  document.querySelector('#restore')?.addEventListener('click', restoreAutosave);
  document.querySelector<HTMLSelectElement>('#saved-team')?.addEventListener('change', (event) => loadTeam((event.target as HTMLSelectElement).value));
  document.querySelector('#save-team')?.addEventListener('click', () => saveTeam(false));
  document.querySelector('#save-team-as')?.addEventListener('click', () => saveTeam(true));
  document.querySelector('#delete-team')?.addEventListener('click', () => {
    const team = activeTeam(); if (!team || !confirm(`Delete team “${team.name}”?`)) return;
    teamLibrary.teams = teamLibrary.teams.filter((candidate) => candidate.id !== team.id); activeTeamId = null; persistTeams(); rerender();
  });
  document.querySelector('#export-teams')?.addEventListener('click', downloadTeamLibrary);
  document.querySelector<HTMLInputElement>('#import-teams')?.addEventListener('change', async (event) => {
    try { const file = (event.target as HTMLInputElement).files?.[0]; if (!file) return;
      const imported = parseTeamLibrary(await file.text());
      teamLibrary = mergeTeamLibraries(teamLibrary, imported);
      persistTeams(); rerender();
    } catch (error) { alert(error instanceof Error ? error.message : String(error)); }
  });
}

function buildForSlot(slot: SlotInput): PairBuildSelection {
  const pair = catalog.find((candidate) => candidate.id === slot.pairId);
  if (!pair) throw new Error(`Pair ${slot.pairId} was not found.`);
  if (!Number.isInteger(slot.level) || slot.level < 1 || slot.level > 200) throw new Error(`${pair.displayName}: level must be 1–200.`);
  if (!Number.isInteger(slot.potential) || slot.potential < 0 || slot.potential > 20) throw new Error(`${pair.displayName}: potential must be 0–20.`);
  if (slot.isEx) slot.potential = 20;
  let selectedGridCellIds: number[] = [];
  if (slot.gridUrl) {
    const imported = importPomaToolsGrid(slot.gridUrl, catalog).find((entry) => entry.pairId === pair.id);
    if (!imported) throw new Error(`The grid link does not contain ${pair.displayName}.`);
    selectedGridCellIds = imported.selectedGridCellIds;
  }
  const validation = validateGridSelection(pair, selectedGridCellIds, slot.moveLevel);
  if (!validation.valid) throw new Error(`${pair.displayName}: ${validation.errors.join(' ')}`);
  return { pair, level: slot.level, potential: slot.potential, moveLevel: slot.moveLevel, superawakeningLevel: slot.superawakeningLevel, luckySkillId: slot.luckySkillId, selectedGridCellIds,
    gear: { ...slot.gear }, isEx: slot.isEx, exRoleUnlocked: slot.exRoleUnlocked };
}

function startBattle(): void {
  try {
    const invalid = [...app.querySelectorAll<HTMLInputElement>('input[data-path]')].find(element => !element.checkValidity() || !Number.isFinite(Number(element.value)) || element.value === '');
    if (invalid) { invalid.reportValidity(); throw new Error('Enter a valid value for each starting condition.'); }
    const builds = setup.slots.map(buildForSlot) as [PairBuildSelection, PairBuildSelection, PairBuildSelection];
    if (new Set(builds.map((build) => build.pair.id)).size !== 3) throw new Error('Choose three different sync pairs.');
    const byPair = mechanicsByTeam(builds, mechanics);
    let battle: PlannerBattleState = { ...initialBattleState(builds.map((build) => build.pair.id)), enforceGauge: setup.enforceGauge, opponentsOnField: setup.opponentCount,
      syncCountdown: setup.syncCountdown, syncBuffRanks: setup.syncBuffRanks, moveGauge: setup.moveGauge ?? 6 };
    for (const [index, build] of builds.entries()) {
      const ranks = setup.slots[index]!.ranks;
      Object.assign(battle.pairStates[build.pair.id]!, { attackRank: ranks.attack, specialAttackRank: ranks.specialAttack,
        defenseRank: ranks.defense ?? 0, specialDefenseRank: ranks.specialDefense ?? 0,
        speedRank: ranks.speed ?? 0, evasivenessRank: ranks.evasiveness ?? 0, currentHPPercent: ranks.currentHPPercent ?? 100,
        criticalRateRank: ranks.criticalRate, physicalMovesUpNext: ranks.physicalNext, specialMovesUpNext: ranks.specialNext, syncMoveUpNext: ranks.syncNext, superEffectiveUpNext: setup.slots[index]!.superEffectiveUpNext ?? false,
        typeRebuffRanks: { ...battle.pairStates[build.pair.id]!.typeRebuffRanks, ...setup.slots[index]!.typeRebuffRanks },
        statusConditions: (setup.slots[index]!.statusConditions ?? []).filter(condition => !['Confused', 'Trapped', 'Flinching'].includes(condition)),
        confused: setup.slots[index]!.statusConditions?.includes('Confused') ?? false,
        trapped: setup.slots[index]!.statusConditions?.includes('Trapped') ?? false,
        flinching: setup.slots[index]!.statusConditions?.includes('Flinching') ?? false });
    }
    // Enemies share Def / Sp. Def / weakness and starting conditions; each has its own id, HP and state.
    let enemies: EnemyRuntime[] = Array.from({ length: setup.opponentCount }, (_, index) => ({ ...clone(setup.enemy),
      id: index ? `enemy-${index + 1}` : 'enemy', label: `Enemy ${index + 1}`,
      ...((setup.enemyHp?.[index] ?? 0) > 0 ? { maxHp: setup.enemyHp![index]! } : {}),
      typeRebuffRanks: { ...setup.enemy.typeRebuffRanks }, conditions: clone(setup.enemy.conditions ?? []),
      attackRank: setup.enemy.attackRank ?? 0, specialAttackRank: setup.enemy.specialAttackRank ?? 0 }));
    battle = applyTeamEntryMechanics(battle, builds.map((build) => ({ pairId: build.pair.id,
      themes: build.pair.teamSkills.map((skill) => skill.theme), mechanics: [...(byPair.get(build.pair.id) ?? [])] })),
      enemies.map((enemy) => ({ targetId: enemy.id, weaknessTypeId: setup.weaknessTypeId, typeRebuffRanks: enemy.typeRebuffRanks,
        statRanks: enemyStatRanks(enemy), conditions: enemy.conditions })));
    // Entry passives may have lowered the opponents' ranks.
    enemies = enemies.map((enemy) => {
      const next = enemyWithBattleRanks(enemy, battle, enemy.id);
      return battle.opponentRebuffRanks?.[enemy.id] ? { ...next, typeRebuffRanks: { ...battle.opponentRebuffRanks[enemy.id] } } : next;
    });
    if (setup.initialTerrain !== 'none') battle.fields.push({ kind: 'terrain', id: 'Grassy Terrain', side: 'allies', remainingActions: null,
      variant: setup.initialTerrain === 'ex-grass' ? 'ex' : 'normal', baseDurationSeconds: 50, totalDurationSeconds: 50,
      remainingDurationSeconds: 50, appliedAtActionIndex: 0, appliedAtElapsedSeconds: 0, lastAppliedActionIndex: 0, applications: 1, actionsSinceApplication: 0 });
    for (const field of setup.initialFields ?? []) {
      battle.fields = battle.fields.filter(existing => existing.kind !== field.kind);
      battle.fields.push(clone(field));
    }
    const actions = actionsForBuilds(builds);
    // Passives read the MP of moves not used yet (auto-Potion passives).
    recordMoveMaximums(battle, actions);
    session = { builds, actions, mechanicsByPair: byPair, battle, enemies, target: enemies[0]!.id, initialBattle: clone(battle), initialEnemies: clone(enemies),
      context: { builds, mechanics, enemy: enemies[0]!, weaknessTypeId: setup.weaknessTypeId, opponentCount: setup.opponentCount }, history: [], pending: null };
    renderSimulator();
  } catch (error) {
    const target = document.querySelector('#setup-error'); if (target) target.textContent = error instanceof Error ? error.message : String(error);
  }
}

function fieldLabel(field: TimedField): string {
  const timing = field.remainingDurationSeconds === undefined ? '' : ` · ${field.remainingDurationSeconds}s · ${field.actionsSinceApplication ?? 0} actions since set`;
  return `${field.variant === 'ex' ? 'EX ' : ''}${field.id}${timing}`;
}

/** Chance procs / random picks of passives that fire when an enemy attack hits an ally (a dry run per ally). */
function opponentHitChoices(state: PlannerBattleState): Array<{ id: string; label: string; group?: string }> {
  const seen = new Map<string, { id: string; label: string; group?: string }>();
  for (const build of session!.builds) {
    try {
      const { state: after } = applyOpponentAction(state, { actorTargetId: 'enemy', kind: 'move', damageCategory: 'physical', targetPairId: build.pair.id }, session!.mechanicsByPair);
      for (const choice of after.specChoices ?? []) seen.set(choice.id, { ...choice, label: `(${build.pair.displayName} hit) ${choice.label}` });
    } catch { /* the real action reports its own errors */ }
  }
  return [...seen.values()];
}

/** Enemy protections and which of our pairs get past each (the comparison the user wants for event/gym opponents). */
function enemyProtectionSummary(enemy: EnemyState): string {
  const rows: Array<[string, TargetProtection]> = [];
  if (enemy.criticalProtection) rows.push(['Protected against critical hits', 'critical-protection']);
  if (enemy.damageReductions?.length) rows.push([`Damage reduction ${enemy.damageReductions.map((r) => `${r.category} ${Math.round(r.fraction * 100)}%`).join(', ')}`, 'damage-reduction-passives']);
  if (enemy.enduring) rows.push(['Enduring', 'enduring']);
  if (enemy.canMakeMovesMiss) rows.push(['Can make our moves miss', 'miss']);
  return rows.map(([label, protection]) => {
    const past = session!.builds.filter((build) => targetProtectionBypasses(session!.mechanicsByPair.get(build.pair.id) ?? []).has(protection)).map((build) => build.pair.displayName);
    return `<span>${escape(label)} · ${past.length ? `bypassed by ${escape(past.join(', '))}` : 'no pair bypasses it'}</span>`;
  }).join('');
}

function stateCards(state: PlannerBattleState): string {
  const entryEffects = state.history.flatMap((entry) => {
    const match = entry.match(/^entry:countdown:(.+):(\d+)$/); return match ? [`${match[1]} −${match[2]}`] : [];
  });
  const global = `<div class="state-card"><div class="eyebrow">Battle</div><strong>Countdown ${state.syncCountdown}</strong><span>${state.syncBuffRanks} sync buffs · Gauge ${state.moveGauge}${entryEffects.length ? ` · Entry: ${escape(entryEffects.join(', '))}` : ''}</span>
    <label>GVG tickets<select id="starting-sync-buffs">${ticketOptions(session!.initialBattle.syncBuffRanks)}</select></label>
    <span>Changing tickets recalculates the recorded sequence and damage previews.</span><span id="sync-buff-error" role="alert"></span></div>`;
  const fields = `<div class="state-card"><div class="eyebrow">Fields</div><strong>${state.fields.length ? state.fields.map(fieldLabel).map(escape).join('<br>') : 'No active fields'}</strong></div>`;
  const sess = session!;
  // Damage dealt to each enemy so far (calculated range), against its entered HP.
  const dealt = (id: string) => sess.history.reduce((sum, entry) => {
    const hit = entry.perEnemy.find((e) => e.targetId === id); return hit ? [sum[0] + hit.range[0], sum[1] + hit.range[1]] as [number, number] : sum; }, [0, 0] as [number, number]);
  const enemyCards = sess.enemies.map((enemy) => {
    const breaks = Object.entries(state.opponentBreaks?.[enemy.id] ?? {}).map(([category, effect]) => `${category} Move Break: ${effect!.remainingMoves} enemy moves remaining`).join(' · ');
    const [low, high] = dealt(enemy.id);
    const hp = enemy.maxHp ? `HP ${enemy.maxHp.toLocaleString()} · dealt ${low.toLocaleString()}–${high.toLocaleString()} · left ${Math.max(0, enemy.maxHp - high).toLocaleString()}–${Math.max(0, enemy.maxHp - low).toLocaleString()}`
      : `Dealt ${low.toLocaleString()}–${high.toLocaleString()}`;
    return `<div class="state-card"><div class="eyebrow">${escape(enemy.label)}${enemy.fainted ? ' · fainted' : ''}</div>
      ${enemy.fainted ? '' : `<label class="check"><input type="radio" name="enemy-target" data-enemy-target="${escape(enemy.id)}" ${selectedEnemy(sess).id === enemy.id ? 'checked' : ''}> Target</label>`}
      <strong>Def ${enemy.defenseRank} · Sp. Def ${enemy.specialDefenseRank}</strong><span>${escape(hp)}</span>
      <span>${Object.entries(enemy.typeRebuffRanks).filter(([, rank]) => rank).map(([id, rank]) => `${pokemonTypeName(Number(id))} rebuff ${rank}`).join(' · ') || 'No rebuffs'} · ${enemy.conditions.length ? '' : 'No conditions'}</span>
      ${enemy.conditions.length ? `<span class="inline">${enemy.conditions.map(condition => `<button data-clear-enemy-condition="${escape(condition)}" data-enemy-id="${escape(enemy.id)}" title="Conditions do not expire on their own; clear this one when it ends">${escape(condition)} ✕</button>`).join('')}</span>` : ''}
      <span>${escape(breaks)}</span>
      ${sess.enemies.length > 1 ? `<button data-toggle-fainted="${escape(enemy.id)}">${enemy.fainted ? 'Back on the field' : 'Fainted / left the field'}</button>` : ''}</div>`;
  }).join('');
  const foe = `${enemyCards}<div class="state-card"><div class="eyebrow">Enemy actions</div>${enemyProtectionSummary(selectedEnemy(sess))}
    ${sess.enemies.length > 1 ? `<label>Acting enemy<select id="opponent-actor">${aliveEnemies(sess).map((enemy) => `<option value="${escape(enemy.id)}">${escape(enemy.label)}</option>`).join('')}</select></label>` : ''}
    <label>Enemy action<select id="opponent-kind"><option value="move">Move</option><option value="sync">Sync</option><option value="max">Max move</option></select></label>
    <label>Damage category<select id="opponent-category"><option value="">Status / no damage</option><option value="physical">Physical</option><option value="special">Special</option></select></label>
    <label>Target<select id="opponent-target">${session!.builds.map(build => `<option value="${escape(build.pair.id)}">${escape(build.pair.displayName)}</option>`).join('')}</select></label>
    <label>Incoming damage before reductions (optional)<input id="opponent-damage" type="number" min="0"></label>
    <label><input id="opponent-critical" type="checkbox">Critical hit</label>
    <label>Critical damage before reductions (optional; enter noncritical damage above)<input id="opponent-critical-damage" type="number" min="0"></label>
    <label>Other additive reductions, including the circle's own reduction (%)<input id="opponent-reduction" type="number" min="0" max="100" value="0"></label>
    ${opponentHitChoices(state).map((choice) => `<label class="outcome"><input type="checkbox" data-opponent-choice="${escape(choice.id)}" ${choice.group ? `data-outcome-group="${escape(choice.group)}"` : ''}> Passive on hit ${escape(choice.label)}</label>`).join('')}
    <button id="record-opponent">Record enemy action</button><span id="opponent-result" role="status"></span></div>`;
  const bypassLabels: Record<string, string> = { 'damage-reduction-passives': 'ignores damage-reduction passives',
    'critical-protection': 'ignores critical-hit protection', enduring: 'ignores Enduring', miss: 'never misses' };
  const allies = session!.builds.map(build => `<div class="state-card"><strong>${escape(build.pair.displayName)}</strong>${(() => {
    const bypasses = [...targetProtectionBypasses(session!.mechanicsByPair.get(build.pair.id) ?? [])];
    return bypasses.length ? `<span class="eyebrow">${escape(bypasses.map((b) => bypassLabels[b]).join(' · '))}</span>` : ''; })()}<span>${escape((state.pairStates[build.pair.id]?.statusConditions ?? []).join(', ') || 'No status conditions')}</span><input data-status-input="${escape(build.pair.id)}" placeholder="Confirmed status condition" aria-label="Confirmed status condition"><button data-inflict-status="${escape(build.pair.id)}">Record status infliction</button><label>HP %<input type="number" min="0" max="100" data-hp-input="${escape(build.pair.id)}" value="${state.pairStates[build.pair.id]?.currentHPPercent ?? 100}"></label><button data-record-hp="${escape(build.pair.id)}">Record HP</button>${build.pair.forms?.length ? `<label>Form<select data-form="${escape(build.pair.id)}">${build.pair.forms.map((form) =>
  `<option value="${escape(form.name)}" ${(state.pairStates[build.pair.id]?.form ?? build.pair.baseForm) === form.name ? 'selected' : ''}>${escape(form.name)}</option>`).join('')}</select></label>` : ''}${(["confused", "trapped"] as const).map(condition => `<span>${state.pairStates[build.pair.id]?.[condition] ? condition : `Not ${condition}`}</span><button data-interference="${escape(build.pair.id)}" data-condition="${condition}" data-interference-event="inflicted">Record ${condition} infliction (confirmed)</button><button data-interference="${escape(build.pair.id)}" data-condition="${condition}" data-interference-event="end">Record ${condition} ending</button>`).join('')}<span>${state.pairStates[build.pair.id]?.flinching ? 'Flinching' : 'Not flinching'}</span><button data-flinch="${escape(build.pair.id)}" data-flinch-event="attempt">Record flinch attempt (roll confirmed)</button><button data-flinch="${escape(build.pair.id)}" data-flinch-event="end">Record flinch ending</button></div>`).join('');
  return global + fields + foe + allies;
}

function actionCard(action: PlannerAction): string {
  const owner = session!.builds.find((build) => build.pair.id === action.actorPairId)!;
  const move = moveForAction(action, owner);
  const state = session!.battle.pairStates[action.actorPairId]!;
  const usesKey = action.id.split('@')[0]!;
  const remaining = action.maximumUses ? state.remainingUses[usesKey] ?? action.maximumUses : null;
  let gaugeLabel: string;
  try {
    const cost = effectiveAttackGaugeCost(action, session!.mechanicsByPair.get(action.actorPairId) ?? [], session!.battle);
    gaugeLabel = action.variableGauge && !(action.kind === 'move' && state.freeMoveNext) ? `${action.variableGauge.minimum}–${action.variableGauge.maximum}` : String(cost);
  } catch {
    gaugeLabel = 'unresolved';
  }
  return `<button class="move ${action.damageCategory ?? 'status'}" data-action="${escape(action.id)}" data-actor="${action.actorPairId}">
    <span class="move-top"><b>${escape(action.label)}</b><i>${escape(action.kind)}</i></span>
    <span>${move?.basePower ? `Power ${move.basePower}` : 'Status / setup'} · Gauge ${gaugeLabel}${remaining === null ? '' : ` · MP ${remaining}`}</span>
  </button>`;
}

function pendingPanel(): string {
  const pending = session!.pending;
  if (!pending) return '<div class="empty">Select an action to preview its damage and state transition.</div>';
  if (pending.error) return `<div class="pending"><div class="error">${escape(pending.error)}</div><button data-cancel>Close</button></div>`;
  const total = pending.across?.total ?? null;
  const range: [number, number] | null = total ? [total[0]!.damage, total.at(-1)!.damage] : null;
  const rollOptions = total?.map((option) => `<div class="roll-option" data-roll-damage="${option.damage}">
    <span>${Math.round(option.roll * 100)}%</span><strong>${option.damage.toLocaleString()}</strong></div>`).join('') ?? '';
  // Each enemy hit has its own roll; the total's ends are exact, its middle assumes the same roll on every target.
  const perEnemy = pending.across && pending.across.perEnemy.length > 1 ? `<div class="muted">${pending.across.perEnemy.map((hit) =>
    `${escape(enemyLabel(session!, hit.targetId))}: ${hit.rolls[0]!.damage.toLocaleString()}–${hit.rolls.at(-1)!.damage.toLocaleString()}`).join(' · ')}</div>` : '';
  const targetNote = pending.hitIds.length && session!.enemies.length > 1
    ? `<span>Hits ${escape(pending.hitIds.map((id) => enemyLabel(session!, id)).join(', '))}</span>` : '';
  const checks = pending.outcomes.map((outcome) => outcome.optional
    ? `<label class="outcome"><input type="checkbox" data-outcome="${escape(outcome.id)}" ${outcome.group ? `data-outcome-group="${escape(outcome.group)}"` : ''} ${pending.selected.has(outcome.id) ? 'checked' : ''}> ${escape(outcome.label)}</label>`
    : `<div class="outcome guaranteed">Guaranteed: ${escape(outcome.label)}</div>`).join('');
  const owner = session!.builds.find((build) => build.pair.id === pending.action.actorPairId);
  const pendingMove = owner ? moveForAction(pending.action, owner) : null;
  // "Normal-type moves become Psychic-type moves" (spec move-type-change) recolors the move for the label too.
  const typeChange = (session!.mechanicsByPair.get(pending.action.actorPairId) ?? []).flatMap((m) => m.kind === 'spec-rule'
    && m.rule.kind === 'modifier' && m.rule.modifier.kind === 'move-type-change' ? [m.rule.modifier] : [])
    .find((change) => pendingMove?.typeId !== undefined && pokemonTypeName(pendingMove.typeId) === change.from);
  const moveTypeId = typeChange ? POKEMON_TYPES.find(([, name]) => name === typeChange.to)?.[0] ?? pendingMove?.typeId : pendingMove?.typeId;
  const effectiveness = moveTypeId
    ? `${pokemonTypeName(moveTypeId)}${typeChange ? ` (from ${typeChange.from})` : ''} · ${moveTypeId === session!.context.weaknessTypeId ? 'Super effective ×2' : `Neutral against ${pokemonTypeName(session!.context.weaknessTypeId)} weakness`}` : '';
  const audit = pending.damage ? `<details class="calculation-audit"><summary>Calculation audit</summary>
    <table><thead><tr><th>Stage</th><th>Input</th><th>Operation</th><th>Output</th></tr></thead><tbody>${pending.damage.damage.trace.map((step) =>
      `<tr><td>${escape(step.label)}</td><td>${step.input}</td><td>${escape(step.operation)}</td><td>${step.output}</td></tr>`).join('')}</tbody></table>
    <h4>Active Team Skill stat contributions</h4><ul>${pending.damage.teamSkills.contributions.filter((entry) => entry.attack || entry.specialAttack)
      .map((entry) => `<li>${escape(entry.pairName)} · ${escape(entry.theme)}: Atk +${entry.attack}, Sp. Atk +${entry.specialAttack}</li>`).join('') || '<li>None</li>'}</ul></details>` : '';
  return `<div class="pending"><div class="eyebrow">Next action</div><h2>${escape(pending.action.label)}</h2>
    <div class="damage-preview"><strong>${range ? `${range[0].toLocaleString()}–${range[1].toLocaleString()}` : 'No direct damage'}</strong><span>predicted damage${effectiveness ? ` · ${escape(effectiveness)}` : ''}</span>${targetNote}${perEnemy}
      ${pending.damage ? `<span>${escape(pending.damage.assumptions.join(' · '))}</span>` : ''}</div>
    ${audit}
    ${rollOptions ? `<div class="roll-heading"><b>All possible damage rolls</b><span>90%–100%</span></div><div class="roll-grid">${rollOptions}</div>` : ''}
    ${pending.baseAction.variableGauge ? `<label class="wide"><span>Move gauge used (${pending.baseAction.variableGauge.minimum}–${pending.baseAction.variableGauge.maximum})</span>
      <input type="number" min="${pending.baseAction.variableGauge.minimum}" max="${pending.baseAction.variableGauge.maximum}" step="1" data-pending="gaugeUsed" value="${pending.gaugeUsed}"></label>` : ''}
    ${checks || '<p class="muted">No additional outcomes detected.</p>'}
    <div class="grid two calibration"><label><span>Observed damage (optional)</span><input type="number" min="0" data-pending="observedDamage" value="${pending.observedDamage ?? ''}" placeholder="Actual in-game value"></label>
      <label><span>Action duration (seconds)</span><input type="number" min="0" step="0.1" data-pending="durationSeconds" value="${pending.durationSeconds}"></label></div>
    <label class="wide"><span>Reference note</span><textarea data-pending="note" placeholder="Timing, target, reset condition, unusual behavior…">${escape(pending.note)}</textarea></label>
    <div class="inline"><button data-cancel>Cancel</button><button class="primary" data-confirm>Commit action</button></div></div>`;
}

function timeline(): string {
  let cumulative = 0;
  return session!.history.map((entry, index) => {
    const scored = entry.calculatedDamage; cumulative += scored;
    return `<article class="history-row"><span class="turn">${index + 1}</span><div><b>${escape(entry.action.label)}</b><small>${escape(pairName(entry.action.actorPairId))}${entry.perEnemy.length > 1 ? ` · ${escape(entry.perEnemy.map((hit) => `${enemyLabel(session!, hit.targetId)} ${hit.range[1].toLocaleString()}`).join(', '))}` : entry.targetId && session!.enemies.length > 1 ? ` · ${escape(enemyLabel(session!, entry.targetId))}` : ''}${entry.outcomes.length ? ` · ${escape(entry.outcomes.join(', '))}` : ''}${entry.durationSeconds ? ` · ${entry.durationSeconds}s` : ''}</small>${entry.note ? `<small class="note">${escape(entry.note)}</small>` : ''}</div><strong>+${scored.toLocaleString()}<small>calculated · ${cumulative.toLocaleString()} total</small>${entry.observedDamage === null ? '' : `<small>${entry.observedDamage.toLocaleString()} observed</small>`}</strong></article>`;
  }).join('') || '<div class="empty">No committed actions yet.</div>';
}

function renderSimulator(): void {
  const s = session!;
  const columns = s.builds.map((build) => `<section class="action-column panel"><div class="pair-head"><div class="eyebrow">${escape(build.pair.trainerName)}</div><h2>${escape(build.pair.pokemonName)}</h2>
    <span>Lv. ${build.level ?? 200} · ${build.potential ?? 0}/20 · ${build.isEx ? '6★ EX' : '5★'} · Move Lv. ${build.moveLevel} · SA ${build.superawakeningLevel ?? 0}</span>
    <span>Atk ${s.battle.pairStates[build.pair.id]!.attackRank} · SpA ${s.battle.pairStates[build.pair.id]!.specialAttackRank} · Def ${s.battle.pairStates[build.pair.id]!.defenseRank ?? 0} · SpD ${s.battle.pairStates[build.pair.id]!.specialDefenseRank ?? 0} · Speed ${s.battle.pairStates[build.pair.id]!.speedRank ?? 0} · Crit ${s.battle.pairStates[build.pair.id]!.criticalRateRank}</span>
    <span class="next-stacks"><abbr title="Physical Moves Up Next">PMUN</abbr> ${s.battle.pairStates[build.pair.id]!.physicalMovesUpNext ?? 0} · <abbr title="Special Moves Up Next">SMUN</abbr> ${s.battle.pairStates[build.pair.id]!.specialMovesUpNext ?? 0} · <abbr title="Sync Move Up Next">SYMUN</abbr> ${s.battle.pairStates[build.pair.id]!.syncMoveUpNext ?? 0}</span></div>
    <div class="moves">${s.actions.filter((action) => action.actorPairId === build.pair.id).map(actionCard).join('')}</div></section>`).join('');
  app.innerHTML = `<header class="topbar"><div><div class="brand">BattlePlanner</div><h1>Stateful Battle Simulator</h1></div><div class="inline"><button id="export" ${s.history.length ? '' : 'disabled'}>Export reference</button><button id="new-battle">Setup</button><button id="undo" ${s.history.length ? '' : 'disabled'}>Undo</button><a class="builder-link" href="#/teambuilder">Teambuilder</a>${developerNav('simulator')}</div></header>
  <main><section class="live-state">${stateCards(s.battle)}</section><div class="sim-grid"><div class="team-actions">${columns}</div><aside class="panel preview">${pendingPanel()}</aside></div>
  <section class="panel history"><div class="section-head"><div><div class="eyebrow">Battle log</div><h2>Committed turns</h2></div><strong>${s.history.reduce((sum, entry) => sum + entry.calculatedDamage, 0).toLocaleString()} calculated damage · ${s.battle.elapsedSeconds.toFixed(1)}s</strong></div>${timeline()}</section></main>`;
  bindSimulator();
}

function chooseAction(action: PlannerAction): void {
  const s = session!;
  try {
    const gaugeUsed = action.variableGauge ? Math.min(action.variableGauge.maximum, s.battle.moveGauge) : action.gaugeCost;
    const resolvedAction = resolveVariableGaugeAction(action, gaugeUsed);
    const { across, damage, hitIds } = previewDamage(s, s.battle, resolvedAction);
    const preview = applyActionWithTeamTriggers(s.battle, resolvedAction, s.mechanicsByPair, s.actions, enemyContexts(s, hitIds));
    // Move procs land on each hit enemy separately (each target has its own roll), unless a passive spreads them to
    // every enemy (Ripple Effect: stat drops of any move; Go Viral: status conditions of status moves).
    const spreads = (s.mechanicsByPair.get(resolvedAction.actorPairId) ?? []).flatMap((m) => m.kind === 'spec-rule' && m.rule.kind === 'modifier'
      && m.rule.modifier.kind === 'spread-move-effects' ? [m.rule.modifier] : []);
    const spread = (outcome: Outcome) => spreads.some((m) => (m.effects === 'stat-drops' ? outcome.effect === 'stat-drop' : outcome.effect === 'status-condition')
      && (m.moves === 'all' || resolvedAction.pokemonStatusMove === true));
    const allIds = aliveEnemies(s).map((enemy) => enemy.id);
    const procs = outcomesFor(resolvedAction, s.builds).flatMap((outcome): Outcome[] => spread(outcome)
      ? allIds.map((id) => ({ ...outcome, id: `${outcome.id}@${id}`, label: `${enemyLabel(s, id)}: ${outcome.label} (spread)`, enemyId: id }))
      : [outcome]);
    const perEnemyProcs = hitIds.length > 1
      ? hitIds.flatMap((id) => procs.filter((o) => !o.enemyId).map((outcome): Outcome => ({ ...outcome, id: `${outcome.id}@${id}`, label: `${enemyLabel(s, id)}: ${outcome.label}`, enemyId: id })))
        .concat(procs.filter((o) => o.enemyId))
      : procs.map((outcome): Outcome => outcome.enemyId ? outcome : ({ ...outcome, enemyId: hitIds[0] ?? selectedEnemy(s).id }));
    // Passive chance procs and random picks: applied by the engine only when ticked.
    const outcomes = [...perEnemyProcs, ...(preview.specChoices ?? []).map((choice): Outcome => ({
      id: choice.id, label: `Passive ${choice.label}`, optional: true, ...(choice.group ? { group: choice.group } : {}), apply() {} }))];
    s.pending = { baseAction: action, action: resolvedAction, gaugeUsed, damage, across, hitIds, outcomes,
      selected: new Set(outcomes.filter((outcome) => !outcome.optional).map((outcome) => outcome.id)),
      observedDamage: null, durationSeconds: 0, note: '' };
  } catch (error) {
    s.pending = { baseAction: action, action, gaugeUsed: action.gaugeCost, damage: null, across: null, hitIds: [], outcomes: [], selected: new Set(), observedDamage: null, durationSeconds: 0, note: '',
      error: error instanceof Error ? error.message : String(error) };
  }
  renderSimulator();
}

function commitPending(): void {
  const s = session!; const pending = s.pending; if (!pending || pending.error) return;
  const before = clone(s.battle); const enemiesBefore = clone(s.enemies);
  const rolls = pending.across ? pending.across.total.map((option) => ({ ...option })) : [];
  const range: [number, number] | null = rolls.length ? [rolls[0]!.damage, rolls.at(-1)!.damage] : null;
  const perEnemy = (pending.across?.perEnemy ?? []).map((hit) => ({ targetId: hit.targetId, rolls: hit.rolls.map((roll) => ({ ...roll })),
    range: [hit.rolls[0]!.damage, hit.rolls.at(-1)!.damage] as [number, number] }));
  pending.action = { ...pending.action, selectedOutcomeIds: [...pending.selected] };
  s.battle = applyActionWithTeamTriggers(s.battle, pending.action, s.mechanicsByPair, s.actions, enemyContexts(s, pending.hitIds));
  syncEnemies(s);
  const applied = pending.outcomes.filter((outcome) => !outcome.optional || pending.selected.has(outcome.id));
  for (const outcome of applied) {
    const enemy = outcome.enemyId ? s.enemies.find((e) => e.id === outcome.enemyId) : undefined;
    if (enemy) outcome.apply(enemy); else outcome.apply(selectedEnemy(s));
  }
  writeEnemies(s);
  s.battle = advanceBattleTime(s.battle, pending.durationSeconds);
  s.history.push({ action: pending.action, before, enemiesBefore, after: clone(s.battle), enemiesAfter: clone(s.enemies),
    targetId: pending.hitIds.length ? selectedEnemy(s).id : null, perEnemy,
    calculatedDamage: range?.[1] ?? 0, observedDamage: pending.observedDamage, durationSeconds: pending.durationSeconds,
    note: pending.note, selectedOutcomeIds: [...pending.selected], range, rolls, outcomes: applied.map((outcome) => outcome.label) });
  s.pending = null; persistReference(); renderSimulator();
}

function battleReference(): BattleReference {
  const s = session!;
  const observed = s.history.filter((entry) => entry.observedDamage !== null);
  return {
    schemaVersion: 2,
    createdAt: new Date().toISOString(),
    app: 'BattlePlanner',
    stage: { weaknessTypeId: s.context.weaknessTypeId, opponentCount: s.context.opponentCount },
    builds: s.builds.map((build) => ({ pairId: build.pair.id, pairName: build.pair.displayName,
      level: build.level ?? 200, potential: build.potential ?? 0, moveLevel: build.moveLevel,
      superawakeningLevel: build.superawakeningLevel ?? 0,
      luckySkillId: build.luckySkillId ?? null,
      isEx: build.isEx === true, exRoleUnlocked: build.exRoleUnlocked === true, selectedGridCellIds: [...build.selectedGridCellIds],
      gear: { attack: build.gear.attack, specialAttack: build.gear.specialAttack, moveDamagePercent: build.gear.moveDamagePercent ?? 0,
        syncDamagePercent: build.gear.syncDamagePercent ?? 0 }, initialPairState: clone(s.initialBattle.pairStates[build.pair.id]!) })) as BattleReference['builds'],
    initial: { battle: clone(s.initialBattle), enemies: clone(s.initialEnemies) },
    turns: s.history.map((entry, index) => ({ turn: index + 1, actorPairId: entry.action.actorPairId, actionId: entry.action.id,
      actionLabel: entry.action.label, targetPairId: entry.action.targetPairId ?? null, targetEnemyId: entry.targetId, selectedOutcomeIds: [...entry.selectedOutcomeIds],
      outcomeLabels: [...entry.outcomes], predictedDamageRange: entry.range, predictedDamageRolls: entry.rolls.map((roll) => ({ ...roll })),
      perEnemyDamage: clone(entry.perEnemy), calculatedDamage: entry.calculatedDamage,
      observedDamage: entry.observedDamage, durationSeconds: entry.durationSeconds, note: entry.note,
      before: { battle: clone(entry.before), enemies: clone(entry.enemiesBefore) }, after: { battle: clone(entry.after), enemies: clone(entry.enemiesAfter) } })),
    totals: { calculatedDamage: s.history.reduce((sum, entry) => sum + entry.calculatedDamage, 0),
      observedDamage: observed.length ? observed.reduce((sum, entry) => sum + entry.observedDamage!, 0) : null,
      elapsedSeconds: s.battle.elapsedSeconds },
  };
}

function exportReference(): void {
  const reference = battleReference();
  const blob = new Blob([JSON.stringify(reference, null, 2)], { type: 'application/json' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = `battle-reference-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
  link.click();
  URL.revokeObjectURL(link.href);
}

function updateRollMatches(observed: number | null): void {
  const options = [...app.querySelectorAll<HTMLElement>('[data-roll-damage]')];
  for (const option of options) option.classList.remove('exact', 'nearest');
  if (observed === null || !options.length) return;
  const distances = options.map((option) => Math.abs(Number(option.dataset.rollDamage) - observed));
  const nearest = Math.min(...distances);
  options.forEach((option, index) => {
    if (distances[index] === 0) option.classList.add('exact');
    else if (distances[index] === nearest) option.classList.add('nearest');
  });
}

function persistReference(): void {
  if (!session?.history.length) localStorage.removeItem(AUTOSAVE_KEY);
  else localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(battleReference()));
}

function restoreAutosave(): void {
  try {
    const raw = localStorage.getItem(AUTOSAVE_KEY);
    if (!raw) throw new Error('No autosaved battle exists.');
    // Version 1 (single enemy) references load as one enemy with id 'enemy'.
    const reference = upgradeBattleReference(JSON.parse(raw) as BattleReference | BattleReferenceV1);
    const builds = reference.builds.map((saved) => {
      const pair = catalog.find((candidate) => candidate.id === saved.pairId);
      if (!pair) throw new Error(`Saved pair ${saved.pairId} is not in the current catalog.`);
      return { pair, level: saved.level ?? 200, potential: saved.potential ?? 0, moveLevel: saved.moveLevel as 1 | 2 | 3 | 4 | 5,
        superawakeningLevel: (saved.superawakeningLevel ?? 0) as 0 | 1 | 2 | 3 | 4 | 5, selectedGridCellIds: saved.selectedGridCellIds,
        luckySkillId: saved.luckySkillId ?? null, gear: saved.gear, isEx: saved.isEx, exRoleUnlocked: saved.exRoleUnlocked };
    }) as [PairBuildSelection, PairBuildSelection, PairBuildSelection];
    const byPair = mechanicsByTeam(builds, mechanics);
    const actions = actionsForBuilds(builds);
    const last = reference.turns.at(-1)?.after;
    const battle = clone(last?.battle ?? reference.initial.battle);
    const enemies = clone(last?.enemies ?? reference.initial.enemies) as EnemyRuntime[];
    const target = enemies.find((enemy) => !enemy.fainted)?.id ?? enemies[0]!.id;
    session = { builds, actions, mechanicsByPair: byPair, battle, enemies, target, initialBattle: clone(reference.initial.battle),
      initialEnemies: clone(reference.initial.enemies) as EnemyRuntime[], context: { builds, mechanics, enemy: enemies.find((e) => e.id === target)!,
        weaknessTypeId: reference.stage.weaknessTypeId, opponentCount: reference.stage.opponentCount }, pending: null,
      history: reference.turns.map((turn) => {
        const action = actions.find((candidate) => candidate.actorPairId === turn.actorPairId && candidate.id === turn.actionId);
        if (!action) throw new Error(`Saved action ${turn.actorPairId}:${turn.actionId} is unavailable.`);
        return { action, before: clone(turn.before.battle), enemiesBefore: clone(turn.before.enemies) as EnemyRuntime[],
          after: clone(turn.after.battle), enemiesAfter: clone(turn.after.enemies) as EnemyRuntime[], targetId: turn.targetEnemyId,
          perEnemy: clone(turn.perEnemyDamage), calculatedDamage: turn.calculatedDamage,
          observedDamage: turn.observedDamage, durationSeconds: turn.durationSeconds, note: turn.note,
          selectedOutcomeIds: [...turn.selectedOutcomeIds], range: turn.predictedDamageRange,
          rolls: (turn.predictedDamageRolls ?? []).map((roll) => ({ ...roll })), outcomes: [...turn.outcomeLabels] };
      }) };
    renderSimulator();
  } catch (error) {
    const target = document.querySelector('#setup-error'); if (target) target.textContent = error instanceof Error ? error.message : String(error);
  }
}

function changeStartingSyncBuffs(startingBuffs: number): void {
  const s = session!;
  try {
    const revised = recalculateStartingSyncBuffs(s.initialBattle, s.battle, s.history, startingBuffs, s.context);
    const pending = s.pending ? { ...s.pending, ...previewDamage(s, revised.current, s.pending.action) } : null;
    s.initialBattle = revised.initial; s.battle = revised.current; s.history = revised.history; s.pending = pending;
    setup.syncBuffRanks = startingBuffs;
    persistReference(); renderSimulator();
  } catch (error) {
    const target = app.querySelector('#sync-buff-error');
    if (target) target.textContent = error instanceof Error ? error.message : String(error);
  }
}

function bindSimulator(): void {
  app.querySelector<HTMLSelectElement>('#starting-sync-buffs')?.addEventListener('change', event => {
    changeStartingSyncBuffs(Number((event.target as HTMLSelectElement).value));
  });
  app.querySelectorAll<HTMLButtonElement>('[data-interference]').forEach(button => button.addEventListener('click', () => {
    const s = session!;
    if (s.pending) return;
    const pairId = button.dataset.interference!;
    const condition = button.dataset.condition === 'confused' ? 'confused' : 'trapped';
    const event = button.dataset.interferenceEvent === 'end' ? 'end' : 'inflicted';
    const previous = s.battle;
    const before = clone(s.battle);
    s.battle = applyInterferenceEvent(s.battle, pairId, condition, event, s.mechanicsByPair);
    if (s.battle === previous) return;
    s.history.push({ action: { id: `${condition}-${event}`, label: `${condition} ${event}`, actorPairId: pairId, kind: 'trainer-move', gaugeCost: 0, effects: [] },
      before, enemiesBefore: clone(s.enemies), after: clone(s.battle), enemiesAfter: clone(s.enemies), targetId: null, perEnemy: [], calculatedDamage: 0,
      observedDamage: null, durationSeconds: 0, note: 'Explicit interference event; no action or countdown consumed.',
      selectedOutcomeIds: [], range: null, rolls: [], outcomes: s.battle.history.slice(before.history.length) });
    persistReference(); renderSimulator();
  }));
  app.querySelectorAll<HTMLSelectElement>('select[data-form]').forEach(select => select.addEventListener('change', () => {
    const s = session!;
    if (s.pending) return;
    const pairId = select.dataset.form!;
    const before = clone(s.battle); const enemiesBefore = clone(s.enemies);
    try {
      // Manual switch for form changes the passives do not cover; Mega/Tera/swaps happen on their own.
      s.battle = applyFormChange(s.battle, pairId, select.value, s.mechanicsByPair, enemyContexts(s));
    } catch (error) { app.querySelector('#sync-buff-error')!.textContent = error instanceof Error ? error.message : String(error); return; }
    syncEnemies(s);
    s.history.push({ action: { id: 'form-change', label: `Form: ${select.value}`, actorPairId: pairId, kind: 'trainer-move', gaugeCost: 0, effects: [] },
      before, enemiesBefore, after: clone(s.battle), enemiesAfter: clone(s.enemies), targetId: null, perEnemy: [], calculatedDamage: 0,
      observedDamage: null, durationSeconds: 0, note: 'Explicit form change; no action or countdown consumed.',
      selectedOutcomeIds: [], range: null, rolls: [], outcomes: s.battle.history.slice(before.history.length) });
    persistReference(); renderSimulator();
  }));
  app.querySelectorAll<HTMLButtonElement>('[data-record-hp]').forEach(button => button.addEventListener('click', () => {
    const s = session!;
    if (s.pending) return;
    const pairId = button.dataset.recordHp!;
    const value = Number(app.querySelector<HTMLInputElement>(`[data-hp-input="${CSS.escape(pairId)}"]`)!.value);
    const before = clone(s.battle);
    try {
      // HP is an explicit observation; passives that fire at an HP threshold run here.
      s.battle = applyHpChange(s.battle, pairId, value, s.mechanicsByPair, enemyContexts(s));
    } catch (error) { app.querySelector('#sync-buff-error')!.textContent = error instanceof Error ? error.message : String(error); return; }
    const enemiesBefore = clone(s.enemies);
    syncEnemies(s);
    s.history.push({ action: { id: 'hp-change', label: `HP ${value}%`, actorPairId: pairId, kind: 'trainer-move', gaugeCost: 0, effects: [] },
      before, enemiesBefore, after: clone(s.battle), enemiesAfter: clone(s.enemies), targetId: null, perEnemy: [], calculatedDamage: 0,
      observedDamage: null, durationSeconds: 0, note: 'Explicit HP observation; no action or countdown consumed.',
      selectedOutcomeIds: [], range: null, rolls: [], outcomes: s.battle.history.slice(before.history.length) });
    persistReference(); renderSimulator();
  }));
  app.querySelectorAll<HTMLButtonElement>('[data-clear-enemy-condition]').forEach(button => button.addEventListener('click', () => {
    const s = session!;
    if (s.pending) return;
    const condition = button.dataset.clearEnemyCondition!;
    const enemy = s.enemies.find((e) => e.id === button.dataset.enemyId)!;
    const before = clone(s.battle); const enemiesBefore = clone(s.enemies);
    enemy.conditions = enemy.conditions.filter(value => value !== condition);
    writeEnemies(s); syncEnemies(s);
    s.history.push({ action: { id: `enemy-condition-end`, label: `${enemy.label} ${condition} ended`, actorPairId: s.builds[0].pair.id, kind: 'trainer-move', gaugeCost: 0, effects: [] },
      before, enemiesBefore, after: clone(s.battle), enemiesAfter: clone(s.enemies), targetId: null, perEnemy: [], calculatedDamage: 0,
      observedDamage: null, durationSeconds: 0, note: 'Explicit condition ending; no action or countdown consumed.',
      selectedOutcomeIds: [], range: null, rolls: [], outcomes: [] });
    persistReference(); renderSimulator();
  }));
  app.querySelectorAll<HTMLButtonElement>('[data-flinch]').forEach(button => button.addEventListener('click', () => {
    const s = session!;
    if (s.pending) return;
    const pairId = button.dataset.flinch!;
    const event = button.dataset.flinchEvent === 'end' ? 'end' : 'attempt';
    const before = clone(s.battle);
    s.battle = applyFlinchEvent(s.battle, pairId, event, s.mechanicsByPair);
    s.history.push({ action: { id: `flinch-${event}`, label: `Flinch ${event}`, actorPairId: pairId, kind: 'trainer-move', gaugeCost: 0, effects: [] },
      before, enemiesBefore: clone(s.enemies), after: clone(s.battle), enemiesAfter: clone(s.enemies), targetId: null, perEnemy: [], calculatedDamage: 0,
      observedDamage: null, durationSeconds: 0, note: 'Explicit interference event; no action or countdown consumed.',
      selectedOutcomeIds: [], range: null, rolls: [], outcomes: s.battle.history.slice(before.history.length) });
    persistReference(); renderSimulator();
  }));
  app.querySelectorAll<HTMLButtonElement>('[data-inflict-status]').forEach(button => button.addEventListener('click', () => {
    const s = session!;
    if (s.pending) return;
    const pairId = button.dataset.inflictStatus!;
    const input = [...app.querySelectorAll<HTMLInputElement>('[data-status-input]')].find(element => element.dataset.statusInput === pairId);
    if (!input?.value.trim()) return;
    const previous = s.battle;
    const before = clone(previous);
    s.battle = applyStatusInfliction(previous, pairId, input.value, s.mechanicsByPair);
    if (s.battle === previous) return;
    s.history.push({ action: { id: 'status-infliction', label: `Status infliction: ${input.value}`, actorPairId: pairId, kind: 'trainer-move', gaugeCost: 0, effects: [] },
      before, enemiesBefore: clone(s.enemies), after: clone(s.battle), enemiesAfter: clone(s.enemies), targetId: null, perEnemy: [], calculatedDamage: 0,
      observedDamage: null, durationSeconds: 0, note: 'Confirmed status event; no action or countdown consumed.',
      selectedOutcomeIds: [], range: null, rolls: [], outcomes: s.battle.history.slice(before.history.length) });
    persistReference(); renderSimulator();
  }));
  app.querySelector<HTMLButtonElement>('#record-opponent')?.addEventListener('click', () => {
    const s = session!;
    if (s.pending) return;
    const kind = app.querySelector<HTMLSelectElement>('#opponent-kind')!.value as 'move' | 'sync' | 'max';
    const category = app.querySelector<HTMLSelectElement>('#opponent-category')!.value as '' | 'physical' | 'special';
    const targetPairId = app.querySelector<HTMLSelectElement>('#opponent-target')!.value;
    const damageText = app.querySelector<HTMLInputElement>('#opponent-damage')!.value;
    const critical = app.querySelector<HTMLInputElement>('#opponent-critical')!.checked;
    const criticalDamageText = app.querySelector<HTMLInputElement>('#opponent-critical-damage')!.value;
    const before = clone(s.battle); const enemiesBefore = clone(s.enemies);
    const actorTargetId = app.querySelector<HTMLSelectElement>('#opponent-actor')?.value ?? selectedEnemy(s).id;
    try {
      const result = applyOpponentAction(s.battle, { actorTargetId, kind, targetPairId,
        critical, ...(criticalDamageText ? { criticalDamage: Number(criticalDamageText) } : {}),
        ...(category ? { damageCategory: category } : {}), ...(damageText ? { baseDamage: Number(damageText) } : {}),
        otherAdditiveReduction: Number(app.querySelector<HTMLInputElement>('#opponent-reduction')!.value) / 100,
        selectedOutcomeIds: [...app.querySelectorAll<HTMLInputElement>('input[data-opponent-choice]:checked')].map((box) => box.dataset.opponentChoice!) }, s.mechanicsByPair);
      s.battle = result.state;
      // Passives triggered by the hit may have lowered the attacker's stats.
      syncEnemies(s);
      const note = result.damage === null ? 'Confirmed enemy action.' : `Incoming damage: ${result.damage} (${Math.round(result.additiveReduction * 100)}% total reduction). HP remains the recorded value.`;
      s.history.push({ action: { id: `opponent-${kind}`, label: `${enemyLabel(s, actorTargetId)} ${kind}`, actorPairId: actorTargetId, targetPairId, kind: 'trainer-move', gaugeCost: 0, effects: [] },
        before, enemiesBefore, after: clone(s.battle), enemiesAfter: clone(s.enemies), targetId: null, perEnemy: [], calculatedDamage: 0,
        observedDamage: null, durationSeconds: 0, note, selectedOutcomeIds: [], range: null, rolls: [],
        outcomes: s.battle.history.slice(before.history.length) });
      persistReference(); renderSimulator();
    } catch (error) {
      app.querySelector('#opponent-result')!.textContent = error instanceof Error ? error.message : String(error);
    }
  });
  app.querySelectorAll<HTMLButtonElement>('button[data-action]').forEach((button) => button.addEventListener('click', () => {
    const action = session!.actions.find((candidate) => candidate.id === button.dataset.action && candidate.actorPairId === button.dataset.actor);
    if (action) chooseAction(action);
  }));
  app.querySelectorAll<HTMLInputElement>('input[data-opponent-choice][data-outcome-group]').forEach((checkbox) => checkbox.addEventListener('change', () => {
    if (checkbox.checked) app.querySelectorAll<HTMLInputElement>('input[data-opponent-choice][data-outcome-group]').forEach((other) => {
      if (other !== checkbox && other.dataset.outcomeGroup === checkbox.dataset.outcomeGroup) other.checked = false;
    });
  }));
  app.querySelectorAll<HTMLInputElement>('input[data-outcome]').forEach((checkbox) => checkbox.addEventListener('change', () => {
    checkbox.checked ? session!.pending!.selected.add(checkbox.dataset.outcome!) : session!.pending!.selected.delete(checkbox.dataset.outcome!);
    // One random pick happened once: ticking an option unticks the others of its group.
    const group = checkbox.dataset.outcomeGroup;
    if (checkbox.checked && group) app.querySelectorAll<HTMLInputElement>('input[data-outcome-group]').forEach((other) => {
      if (other !== checkbox && other.dataset.outcomeGroup === group) { other.checked = false; session!.pending!.selected.delete(other.dataset.outcome!); }
    });
    // The hit count of a Multistrike move changes its damage: recalculate the preview.
    if (checkbox.dataset.outcome!.startsWith('hits:')) {
      const s = session!; const pending = s.pending!;
      try { Object.assign(pending, previewDamage(s, s.battle, { ...pending.action, selectedOutcomeIds: [...pending.selected] })); }
      catch (error) { pending.error = error instanceof Error ? error.message : String(error); }
      renderSimulator();
    }
  }));
  app.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('[data-pending]').forEach((element) => element.addEventListener('input', () => {
    const key = element.dataset.pending!;
    if (key === 'note') session!.pending!.note = element.value;
    if (key === 'gaugeUsed') {
      const pending = session!.pending!; pending.gaugeUsed = Number(element.value);
      try { pending.action = resolveVariableGaugeAction(pending.baseAction, pending.gaugeUsed);
        Object.assign(pending, previewDamage(session!, session!.battle, pending.action));
        applyActionWithTeamTriggers(session!.battle, pending.action, session!.mechanicsByPair, session!.actions, enemyContexts(session!, pending.hitIds));
        delete pending.error;
      } catch (error) { pending.error = error instanceof Error ? error.message : String(error); }
    }
    if (key === 'durationSeconds') session!.pending!.durationSeconds = Math.max(0, Number(element.value) || 0);
    if (key === 'observedDamage') {
      session!.pending!.observedDamage = element.value === '' ? null : Math.max(0, Number(element.value) || 0);
      updateRollMatches(session!.pending!.observedDamage);
    }
  }));
  app.querySelector('[data-confirm]')?.addEventListener('click', commitPending);
  app.querySelector('[data-cancel]')?.addEventListener('click', () => { session!.pending = null; renderSimulator(); });
  app.querySelector('#undo')?.addEventListener('click', () => {
    const s = session!; const entry = s.history.pop();
    if (entry) { s.battle = entry.before; s.enemies = entry.enemiesBefore; if (aliveEnemies(s).length) s.context.enemy = selectedEnemy(s); }
    persistReference(); renderSimulator();
  });
  // Target selection: single-target moves hit this enemy.
  app.querySelectorAll<HTMLInputElement>('input[data-enemy-target]').forEach((radio) => radio.addEventListener('change', () => {
    const s = session!; if (s.pending) return;
    s.target = radio.dataset.enemyTarget!; s.context.enemy = selectedEnemy(s); renderSimulator();
  }));
  // Fainted / left the field: no longer a target and not counted among the opponents on the field.
  app.querySelectorAll<HTMLButtonElement>('[data-toggle-fainted]').forEach((button) => button.addEventListener('click', () => {
    const s = session!; if (s.pending) return;
    const enemy = s.enemies.find((e) => e.id === button.dataset.toggleFainted)!;
    if (!enemy.fainted && aliveEnemies(s).length === 1) { app.querySelector('#sync-buff-error')!.textContent = 'At least one enemy must stay on the field.'; return; }
    const before = clone(s.battle); const enemiesBefore = clone(s.enemies);
    if (enemy.fainted) delete enemy.fainted; else enemy.fainted = true;
    writeEnemies(s); s.context.enemy = selectedEnemy(s);
    s.history.push({ action: { id: 'enemy-field', label: `${enemy.label} ${enemy.fainted ? 'fainted' : 'back on the field'}`, actorPairId: enemy.id, kind: 'trainer-move', gaugeCost: 0, effects: [] },
      before, enemiesBefore, after: clone(s.battle), enemiesAfter: clone(s.enemies), targetId: null, perEnemy: [], calculatedDamage: 0,
      observedDamage: null, durationSeconds: 0, note: 'Explicit field change; no action or countdown consumed.',
      selectedOutcomeIds: [], range: null, rolls: [], outcomes: [] });
    persistReference(); renderSimulator();
  }));
  app.querySelector('#new-battle')?.addEventListener('click', () => { session = null; renderSetup(); });
  app.querySelector('#export')?.addEventListener('click', exportReference);
}

async function boot(): Promise<void> {
  app.innerHTML = '<div class="loading">Loading 660 sync pairs and battle mechanics…</div>';
  try {
    const [pairResponse, mechanicResponse] = await Promise.all([fetch('/structured-pairs.json'), fetch('/mechanics-catalog.json')]);
    if (!pairResponse.ok || !mechanicResponse.ok) throw new Error('Could not load generated data. Run the import scripts first.');
    catalog = ((await pairResponse.json()) as { pairs: StructuredPair[] }).pairs;
    const raw = await mechanicResponse.json() as MechanicsJson;
    passiveNames = new Map(raw.passives.map((entry) => [entry.id, entry.name]));
    passiveRecords = new Map(raw.passives.map((entry) => [entry.id, entry]));
    importedPassiveMechanics = resolvePassiveMechanics(raw.passives);
    const savedOverrides = localStorage.getItem(MECHANIC_OVERRIDES_KEY);
    if (savedOverrides) try { mechanicOverrides = parseMechanicOverrides(savedOverrides); } catch { mechanicOverrides = emptyMechanicOverrides(); }
    mechanics = { passives: applyMechanicOverrides(importedPassiveMechanics, mechanicOverrides),
      gridAbilities: new Map(raw.gridAbilities.map((entry) => [entry.abilityId, entry.mechanic])) };
    const savedLibrary = localStorage.getItem(TEAM_LIBRARY_KEY) ?? localStorage.getItem(LEGACY_TEAM_LIBRARY_KEY);
    if (savedLibrary) try { teamLibrary = parseTeamLibrary(savedLibrary); persistTeams(); } catch { teamLibrary = emptyTeamLibrary(); }
    setup = defaultSetup(); catalogPairId = catalog[0]?.id ?? ''; window.addEventListener('hashchange', renderRoute); renderRoute();
  } catch (error) { app.innerHTML = `<div class="loading error">${escape(error instanceof Error ? error.message : error)}</div>`; }
}

void boot();
