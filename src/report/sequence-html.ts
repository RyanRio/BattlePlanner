import type { PairBattleState } from '../domain/battle-state.js';
import type { ReplayStep } from '../search/replay-sequence.js';

const escape = (value: unknown): string => String(value).replace(/[&<>"']/g, (character) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[character]!);
const number = (value: number): string => new Intl.NumberFormat('en-US').format(value);

function pairChanges(before: PairBattleState | undefined, after: PairBattleState | undefined): string[] {
  if (!after) return [];
  const prior: PairBattleState = before ?? { physicalMovesUpNext: 0, specialMovesUpNext: 0, syncMoveUpNext: 0,
    superEffectiveUpNext: false, remainingUses: {}, actionUses: {}, actionsTaken: 0, transformed: false, typeRebuffRanks: {},
    syncsUsed: 0, attackRank: 0, specialAttackRank: 0, speedRank: 0, criticalRateRank: 0 };
  const changes: string[] = [];
  for (const [key, label] of [['attackRank', 'Atk'], ['specialAttackRank', 'Sp. Atk'], ['speedRank', 'Speed'], ['criticalRateRank', 'Crit']] as const) {
    if (prior[key] !== after[key]) changes.push(`${label} ${prior[key]} → ${after[key]}`);
  }
  for (const [key, label] of [['physicalMovesUpNext', 'PMUN'], ['specialMovesUpNext', 'SpMUN'], ['syncMoveUpNext', 'SMUN']] as const) {
    if (prior[key] !== after[key]) changes.push(`${label} ${prior[key]} → ${after[key]}`);
  }
  if (prior.superEffectiveUpNext !== after.superEffectiveUpNext) changes.push(`SEUN ${after.superEffectiveUpNext ? 'gained' : 'consumed'}`);
  for (const moveId of new Set([...Object.keys(prior.remainingUses), ...Object.keys(after.remainingUses)])) {
    if (prior.remainingUses[moveId] !== after.remainingUses[moveId]) changes.push(`MP ${moveId}: ${prior.remainingUses[moveId] ?? 'max'} → ${after.remainingUses[moveId]}`);
  }
  return changes;
}

export interface SequenceReportOptions {
  title: string;
  subtitle?: string;
  pairNames?: ReadonlyMap<string, string>;
  warnings?: string[];
}

export function renderSequenceHtml(steps: ReplayStep[], options: SequenceReportOptions): string {
  const names = options.pairNames ?? new Map<string, string>();
  const cards = steps.map((step) => {
    const stateChanges = [
      step.before.syncCountdown !== step.after.syncCountdown ? `Countdown ${step.before.syncCountdown} → ${step.after.syncCountdown}` : '',
      step.before.syncBuffRanks !== step.after.syncBuffRanks ? `Sync buffs ${step.before.syncBuffRanks} → ${step.after.syncBuffRanks}` : '',
    ].filter(Boolean);
    const pairRows = [...new Set([...Object.keys(step.before.pairStates), ...Object.keys(step.after.pairStates)])].flatMap((pairId) => {
      const changes = pairChanges(step.before.pairStates[pairId], step.after.pairStates[pairId]);
      return changes.length ? [`<div class="pair"><b>${escape(names.get(pairId) ?? pairId)}</b><span>${changes.map(escape).join(' · ')}</span></div>`] : [];
    }).join('');
    const beforeFields = new Set(step.before.fields.map((field) => field.id));
    const gainedFields = step.after.fields.filter((field) => !beforeFields.has(field.id)).map((field) => field.id);
    const fieldTiming = step.after.fields.flatMap((field) => {
      if (field.remainingDurationSeconds === undefined) return [];
      const prior = step.before.fields.find((candidate) => candidate.kind === field.kind && candidate.side === field.side);
      if (prior?.remainingDurationSeconds === field.remainingDurationSeconds
        && prior.actionsSinceApplication === field.actionsSinceApplication) return [];
      return [`${field.variant === 'ex' ? 'EX ' : ''}${field.id}: ${field.remainingDurationSeconds}s available · ${field.actionsSinceApplication ?? 0} actions since set`];
    });
    return `<article class="step">
      <div class="index">${step.index}</div><div class="content">
        <header><div><div class="actor">${escape(names.get(step.action.actorPairId) ?? step.action.actorPairId)}</div><h2>${escape(step.action.label)}</h2></div>
          <div class="score"><span>+${number(step.scoreDelta)}</span><small>${number(step.cumulativeScore)} total</small></div></header>
        <div class="chips">${stateChanges.map((change) => `<span>${escape(change)}</span>`).join('')}${gainedFields.map((field) => `<span class="field">+ ${escape(field)}</span>`).join('')}${fieldTiming.map((field) => `<span class="field">${escape(field)}</span>`).join('')}</div>
        ${pairRows || '<div class="muted">No per-pair state changes</div>'}
      </div></article>`;
  }).join('\n');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${escape(options.title)}</title><style>
  :root{color-scheme:dark;--bg:#10151f;--panel:#182231;--line:#35455b;--grass:#65d584;--gold:#ffd166;--text:#edf5ff;--muted:#9fb0c4}*{box-sizing:border-box}
  body{margin:0;background:radial-gradient(circle at top,#1c3040,var(--bg) 38rem);font:15px system-ui;color:var(--text)}main{max-width:980px;margin:auto;padding:36px 20px 80px}
  h1{font-size:clamp(28px,5vw,48px);margin:0}.subtitle,.muted{color:var(--muted)}.warnings{border:1px solid #725c2d;background:#2b261b;padding:12px 16px;border-radius:12px;margin:22px 0}
  .timeline{position:relative;margin-top:30px}.timeline:before{content:"";position:absolute;left:21px;top:12px;bottom:12px;width:2px;background:var(--line)}
  .step{position:relative;display:grid;grid-template-columns:44px 1fr;gap:14px;margin:0 0 16px}.index{z-index:1;width:44px;height:44px;border-radius:50%;display:grid;place-items:center;background:var(--grass);color:#092113;font-weight:800}
  .content{background:color-mix(in srgb,var(--panel) 94%,transparent);border:1px solid var(--line);border-radius:16px;padding:16px 18px;box-shadow:0 8px 30px #0004}header{display:flex;justify-content:space-between;gap:15px;align-items:start}
  h2{margin:2px 0 12px;font-size:20px}.actor{text-transform:uppercase;letter-spacing:.08em;color:var(--grass);font-size:12px;font-weight:700}.score{text-align:right}.score span{display:block;color:var(--gold);font-size:20px;font-weight:800}.score small{color:var(--muted)}
  .chips{display:flex;flex-wrap:wrap;gap:7px;margin-bottom:10px}.chips span{background:#243248;border-radius:999px;padding:5px 9px;font-size:12px}.chips .field{background:#193c2b;color:#a9f4be}.pair{display:flex;gap:10px;padding:7px 0;border-top:1px solid #ffffff10}.pair b{min-width:160px}.pair span{color:var(--muted)}
  </style></head><body><main><h1>${escape(options.title)}</h1>${options.subtitle ? `<p class="subtitle">${escape(options.subtitle)}</p>` : ''}
  ${(options.warnings ?? []).length ? `<div class="warnings">${options.warnings!.map((warning) => `<div>⚠ ${escape(warning)}</div>`).join('')}</div>` : ''}
  <section class="timeline">${cards || '<p>No actions in this sequence.</p>'}</section></main></body></html>`;
}
