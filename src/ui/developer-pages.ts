import type { TypedMechanic } from '../domain/mechanics.js';
import type { StructuredPair } from '../domain/structured-pair.js';

export interface PassiveRecord {
  id: number;
  name: string;
  description: string;
  mechanics: TypedMechanic[];
}

const escape = (value: unknown): string => String(value).replace(/[&<>"']/g, (character) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]!);
const json = (value: unknown): string => escape(JSON.stringify(value, null, 2));

const languageRows: Array<[string, string, string, string]> = [
  ['stat-lowering-immunity', 'stat, target: self', 'Blocks reductions of the protected stat', '[{"kind":"stat-lowering-immunity","stat":"specialAttack","target":"self"}]'],
  ['entry-type-move-multiplier', 'typeId, multiplier', 'Battle-long independent multiplier; matching ordinary moves only', '[{"kind":"entry-type-move-multiplier","typeId":15,"multiplier":1.5}]'],
  ['team-scaled-incoming-damage-reduction', 'scope: move-and-sync, theme, base, perAdditionalPair, maximum', 'All allies; counted at entry; excludes max moves', '[{"kind":"team-scaled-incoming-damage-reduction","scope":"move-and-sync","theme":"Sinnoh","base":0.25,"perAdditionalPair":0.03,"maximum":0.31}]'],
  ['ally-circle-next', 'next: physical/special, ranks, target: self/all-allies', 'Any allied circle application, including entry; grants the selected recipients once per application', '[{"kind":"ally-circle-next","next":"special","ranks":2,"target":"self"}]'],
  ['first-status-self-stat', 'stat: specialAttack, ranks: integer 1-6, usesPerBattle: 1, optional moveId', 'First Pokemon status-move use per battle; owner only', '[{"kind":"first-status-self-stat","stat":"specialAttack","ranks":2,"usesPerBattle":1}]'],
  ['entry-self-stat', 'stat: criticalRate (1-3) or specialAttack (1-6), ranks: integer', 'First entry per battle; owner only; respects stat rank caps', '[{"kind":"entry-self-stat","stat":"criticalRate","ranks":1}]'],
  ['damage-boost: target-rebuff-lowered', 'condition {kind: target-rebuff-lowered}; scope, additive, optional target', 'Any negative target Type Rebuff, regardless of attack type; fixed additive power, not rank scaling', '[{"kind":"damage-boost","scope":"move","additive":0.2,"target":"all-allies","condition":{"kind":"target-rebuff-lowered"}}]'],
  ['interference-cleanse', 'trigger, target, scope, usesPerBattle', 'Clears confusion, flinching and trapping on first self infliction; one shared use each battle', '[{"kind":"interference-cleanse","trigger":"interference-inflicted","target":"self","scope":"confused-flinching-trapped","usesPerBattle":1}]'],
  ['flinch-immunity', 'target: "self"', 'Blocks explicit self flinch attempts; no duration inferred', '[{"kind":"flinch-immunity","target":"self"}]'],
  ['confusion-immunity', 'target: "self"', 'Blocks self confusion infliction without consuming a cleanse', '[{"kind":"confusion-immunity","target":"self"}]'],
  ['status-immunity', 'target: "self", scope: "poison-and-bad-poison"', 'Blocks self poison and bad poison infliction; status labels match case-insensitively', '[{"kind":"status-immunity","target":"self","scope":"poison-and-bad-poison"}]'],
  ['status-cleanse', 'trigger, target, scope, usesPerBattle', 'First confirmed self status infliction each battle', '[{"kind":"status-cleanse","trigger":"status-inflicted","target":"self","scope":"all-status-conditions","usesPerBattle":1}]'],
  ['damage-boost', 'scope, additive, condition, optional target (self/all-allies)', 'Damage evaluation; all-allies gathers each team owner once', '[{"kind":"damage-boost","scope":"sync","additive":0.3,"target":"all-allies","condition":{"kind":"allied-circle-active"}}]'],
  ['team-scaled-damage-boost', 'scope, theme, base, perAdditionalPair, maximum', 'Damage evaluation', '[{"kind":"team-scaled-damage-boost","scope":"all","theme":"Galar","base":0.2,"perAdditionalPair":0.15,"maximum":0.5}]'],
  ['guaranteed-critical', 'scope: "move-and-sync" or "sync"', 'Guaranteed critical for matching attacks; resolved before critical-hit boosts', '[{"kind":"guaranteed-critical","scope":"sync"}]'],
  ['countdown-reduction', 'trigger, ranks, sourceName', 'Entry or first sync', '[{"kind":"countdown-reduction","trigger":"entry","ranks":1,"sourceName":"Head Start 1"}]'],
  ['team-scaled-countdown-reduction', 'trigger, theme, base, perAdditionalPair, maximum, stackingKey', 'Entry', '[{"kind":"team-scaled-countdown-reduction","trigger":"entry","theme":"Galar","base":1,"perAdditionalPair":1,"maximum":3,"stackingKey":"Galar Rush"}]'],
  ['entry-field', 'field {kind,id}, extensionSeconds', 'Entry', '[{"kind":"entry-field","field":{"kind":"circle","id":"Galar Circle (Defensive)"},"extensionSeconds":50}]'],
  ['first-attack-field', 'field {kind: zone,id: Dragon Zone} or {kind: circle,id: Sinnoh Circle (Special)}, usesPerBattle: 1', 'Owner first successful attack move', '[{"kind":"first-attack-field","field":{"kind":"zone","id":"Dragon Zone"},"usesPerBattle":1}]'],
  ['entry-next', 'next, ranks', 'Entry; self', '[{"kind":"entry-next","next":"sync","ranks":5}]'],
  ['entry-type-rebuff', 'typeId, ranks', 'Entry; self', '[{"kind":"entry-type-rebuff","typeId":5,"ranks":1}]'],
  ['entry-team-stat', 'stat, ranks', 'Entry; all allies', '[{"kind":"entry-team-stat","stat":"speed","ranks":2}]'],
  ['move-success-team-stat', 'stat, ranks', 'Owner move succeeds', '[{"kind":"move-success-team-stat","stat":"speed","ranks":2}]'],
  ['field-triggered-next', 'field, next, ranks, target, optional trigger: ally-wtz', 'Default: owner applies matching named field. ally-wtz with field weather-terrain-zone: any ally activates weather, terrain or zone, including entry', '[{"kind":"field-triggered-next","field":"weather-terrain-zone","trigger":"ally-wtz","next":"special","ranks":1,"target":"all-allies"}]'],
  ['attack-success-target-stat', 'stat: attack/defense/specialDefense, ranks: -6 to -1, condition, optional moveId', 'Successful ordinary attack targets only; respects target misses, move binding and rank limits', '[{"kind":"attack-success-target-stat","stat":"specialDefense","ranks":-1,"condition":{"kind":"always"}}]'],
  ['field-duration-extension', 'field, seconds', 'Matching field application', '[{"kind":"field-duration-extension","field":"Grassy Terrain","seconds":50}]'],
  ['first-move-mp-restore', 'amount (1–6), usesPerBattle: 1, optional moveId', 'First successful use of each limited-MP move; self', '[{"kind":"first-move-mp-restore","amount":1,"usesPerBattle":1}]'],
  ['ally-targeted-super-effective-next', 'chance', 'Owner targets ally', '[{"kind":"ally-targeted-super-effective-next","chance":1}]'],
  ['ally-attack-next', 'physical, special, sync', 'Another ally attacks', '[{"kind":"ally-attack-next","physical":1,"special":0,"sync":2}]'],
  ['team-sync-follow-up', 'move names, countdown, optional field, self/team Next ranks', 'Any team sync', '[{"kind":"team-sync-follow-up","restoreMoveName":"Buddy Move","countdown":3,"selfPhysicalNext":0,"selfSpecialNext":0,"selfSyncNext":0,"teamPhysicalNext":0,"teamSpecialNext":0,"teamSyncNext":0}]'],
  ['circle-applies-damage-reduction', 'circle, physical, special', 'Owner applies matching circle', '[{"kind":"circle-applies-damage-reduction","circle":"Kalos Circle (Special)","physical":true,"special":true}]'],
  ['type-rebuff-change', 'target, type, ranks, trigger', 'Entry', '[{"kind":"type-rebuff-change","target":"opponents","type":"Grass","ranks":-1,"trigger":"entry"}]'],
  ['stat-add', 'stat, value', 'Direct grid/stat calculation', '[{"kind":"stat-add","stat":"attack","value":10}]'],
  ['move-power-add', 'moveId, value', 'Direct grid/move calculation', '[{"kind":"move-power-add","moveId":904,"value":3}]'],
  ['move-accuracy-add', 'moveId, value', 'Direct grid/accuracy calculation', '[{"kind":"move-accuracy-add","moveId":904,"value":10}]'],
  ['passive-reference', 'passiveSkillId', 'Grid indirection', '[{"kind":"passive-reference","passiveSkillId":15010101}]'],
  ['additional-move-effect', 'moveId, passiveSkillId', 'Move-specific grid indirection', '[{"kind":"additional-move-effect","moveId":904,"passiveSkillId":13060202}]'],
  ['learn-move', 'moveId', 'Grid action availability', '[{"kind":"learn-move","moveId":1234}]'],
  ['unsupported', 'sourceId, reason', 'Coverage marker only', '[{"kind":"unsupported","sourceId":"123","reason":"Trigger not represented yet"}]'],
];

// Rank tables index ranks 0..6, cap at six, and add to other power boosts.
languageRows.push(['stat-rank-scaled-damage-boost', 'scope (move/sync/all), subject (user), stat (attack/specialAttack/speed), direction, multipliers (seven finite nonnegative values, starting at zero)', 'Damage evaluation; current user rank', '[{"kind":"stat-rank-scaled-damage-boost","scope":"sync","subject":"user","stat":"attack","direction":"raised","multipliers":[0,0.17,0.33,0.5,0.67,0.84,1]}]']);

languageRows.push(['total-stat-rank-scaled-damage-boost', 'scope (move/sync), subject (target), direction (lowered), stats (unique non-HP rank stats), multipliers (finite nonnegative table starting at zero)', 'Additive move or sync power; sum negative target ranks, saturate at final table entry', '[{"kind":"total-stat-rank-scaled-damage-boost","scope":"sync","subject":"target","direction":"lowered","stats":["attack","defense","specialAttack","specialDefense","speed","accuracy","evasiveness","criticalRate"],"multipliers":[0,0.07,0.13,0.2,0.27,0.33,0.4,0.47,0.53,0.6,0.67,0.73,0.8,0.87,0.93,1,1.07,1.13,1.2]}]']);

const conditionRows: Array<[string, string, string]> = [
  ['allied-circle-active', 'any active allied circle; independent of category, region and ordinary circle bonus', '{"kind":"allied-circle-active"}'],
  ['always', 'none', '{"kind":"always"}'], ['critical-hit', 'none', '{"kind":"critical-hit"}'],
  ['super-effective', 'none', '{"kind":"super-effective"}'], ['weather', 'weather', '{"kind":"weather","weather":"sun"}'],
  ['terrain', 'terrain (Electric Terrain, Grassy Terrain, or any)', '{"kind":"terrain","terrain":"Electric Terrain"}'], ['zone', 'zone (Pokemon type name, or any)', '{"kind":"zone","zone":"Dragon"}'],
  ['target-status', 'status', '{"kind":"target-status","status":"burned"}'],
  ['target-condition-any', 'conditions: nonempty unique subset of flinching/confused/trapped; exact case-insensitive target condition match; boost applies once', '{"kind":"target-condition-any","conditions":["flinching","confused","trapped"]}'],
  ['stat-rank', 'subject, stat, direction', '{"kind":"stat-rank","subject":"user","stat":"attack","direction":"raised"}'],
  ['team-theme-count', 'theme, minimum', '{"kind":"team-theme-count","theme":"Galar","minimum":2}'],
];

export function developerNav(active: 'simulator' | 'guide' | 'catalog'): string {
  return `<nav class="developer-nav"><a href="#/simulator" class="${active === 'simulator' ? 'active' : ''}">Simulator</a>
    <a href="#/developer-guide" class="${active === 'guide' ? 'active' : ''}">Language guide</a>
    <a href="#/mechanics-catalog" class="${active === 'catalog' ? 'active' : ''}">Pair mechanics</a></nav>`;
}

export function renderDeveloperGuide(): string {
  const rows = languageRows.map(([kind, fields, timing, example]) => `<tr><td><code>${kind}</code></td><td>${escape(fields)}</td><td>${escape(timing)}</td><td><pre>${escape(example)}</pre></td></tr>`).join('');
  const conditions = conditionRows.map(([kind, fields, example]) => `<tr><td><code>${kind}</code></td><td>${escape(fields)}</td><td><code>${escape(example)}</code></td></tr>`).join('');
  return `<header class="topbar"><div><div class="brand">BattlePlanner Developer</div><h1>Mechanics Language Guide</h1></div>${developerNav('guide')}</header>
    <main class="developer-page"><section class="hero"><div class="eyebrow">Declarative battle mechanics</div><h2>Describe behavior as data, then let the engine execute it.</h2>
      <p>A passive override is always a JSON array. Compound passives put every independent clause in that same array. Percentages are decimals: <code>0.3</code> means 30%.</p></section>
    <section class="panel developer-section"><h2>Override document</h2><p>The catalog editor manages this wrapper automatically when importing or exporting.</p>
      <pre>${json({ schemaVersion: 1, passives: { 13016403: [{ kind: 'damage-boost', scope: 'all', additive: 0.3, condition: { kind: 'super-effective' } }] } })}</pre></section>
    <section class="panel developer-section"><h2>Mechanic terms</h2><div class="guide-table-scroll"><table class="guide-table"><thead><tr><th>Kind</th><th>Required fields</th><th>Execution phase</th><th>Example override array</th></tr></thead><tbody>${rows}</tbody></table></div></section>
    <section class="panel developer-section"><h2>Damage conditions</h2><div class="guide-table-scroll"><table class="guide-table"><thead><tr><th>Kind</th><th>Fields</th><th>JSON</th></tr></thead><tbody>${conditions}</tbody></table></div></section>
    <section class="panel developer-section"><h2>Vocabulary and rules</h2><div class="guide-columns"><div><h3>Scopes</h3><ul><li><code>move</code>: regular and buddy moves</li><li><code>sync</code>: sync moves only</li><li><code>max</code>: Max Moves</li><li><code>all</code>: every supported damage action</li></ul></div>
      <div><h3>Next effects</h3><ul><li><code>physical</code></li><li><code>special</code></li><li><code>sync</code></li></ul></div>
      <div><h3>Field kinds</h3><ul><li><code>weather</code></li><li><code>terrain</code></li><li><code>zone</code></li><li><code>circle</code></li></ul></div>
      <div><h3>Current limitation</h3><p>Validation recognizes terms but is not yet a complete schema validator. Keep exact field names and inspect a new battle after applying an override.</p></div></div></section></main>`;
}

export interface CatalogPageInput {
  catalog: readonly StructuredPair[];
  pair: StructuredPair;
  records: ReadonlyMap<number, PassiveRecord>;
  passives: ReadonlyMap<number, readonly TypedMechanic[]>;
  gridAbilities: ReadonlyMap<string, TypedMechanic>;
  overriddenIds: ReadonlySet<number>;
  filter: 'all' | 'unsupported' | 'typed' | 'overridden';
  search: string;
}

export function renderMechanicsCatalog(input: CatalogPageInput): string {
  const sources = new Map<number, Set<string>>();
  const add = (id: number, source: string) => { const set = sources.get(id) ?? new Set<string>(); set.add(source); sources.set(id, set); };
  input.pair.passiveSkillIds.forEach((id) => add(id, 'Innate'));
  input.pair.superawakening?.passiveSkillIds.forEach((id) => add(id, 'Superawakening'));
  const direct: Array<{ cell: StructuredPair['grid'][number]; mechanic: TypedMechanic }> = [];
  for (const cell of input.pair.grid) {
    const mechanic = input.gridAbilities.get(cell.abilityId);
    if (!mechanic) continue;
    if (mechanic.kind === 'passive-reference' || mechanic.kind === 'additional-move-effect') add(mechanic.passiveSkillId,
      `Grid ${cell.cellId} · ML${cell.requiredMoveLevel} · ${cell.energyCost} energy${mechanic.kind === 'additional-move-effect' ? ` · move ${mechanic.moveId}` : ''}`);
    else direct.push({ cell, mechanic });
  }
  const query = input.search.toLowerCase();
  const entries = [...sources].filter(([id]) => {
    const record = input.records.get(id); const mechanics = input.passives.get(id) ?? [];
    const unsupported = mechanics.some((item) => item.kind === 'unsupported'); const overridden = input.overriddenIds.has(id);
    const filterMatches = input.filter === 'all' || (input.filter === 'unsupported' && unsupported)
      || (input.filter === 'typed' && !unsupported) || (input.filter === 'overridden' && overridden);
    return filterMatches && (!query || `${id} ${record?.name} ${record?.description}`.toLowerCase().includes(query));
  });
  const cards = entries.map(([id, source]) => {
    const record = input.records.get(id); const mechanics = input.passives.get(id) ?? [{ kind: 'unsupported', sourceId: String(id), reason: 'Missing record' } as const];
    const unsupported = mechanics.some((item) => item.kind === 'unsupported'); const overridden = input.overriddenIds.has(id);
    return `<article class="mechanic-card ${unsupported ? 'unsupported' : 'supported'}"><div class="mechanic-title"><div><div class="eyebrow">${escape([...source].join(' · '))}</div>
      <h3>${escape(record?.name ?? `Passive ${id}`)}</h3><small>ID ${id}</small></div><span class="mechanic-status">${overridden ? 'Local override' : unsupported ? 'Needs decoding' : 'Typed'}</span></div>
      <p>${escape(record?.description ?? 'No source description')}</p><label><span>Typed mechanic JSON</span><textarea class="mechanic-json" data-mechanic-json="${id}">${json(mechanics)}</textarea></label>
      <div class="inline"><button class="primary" data-save-mechanic="${id}">Validate and apply</button>${overridden ? `<button data-reset-mechanic="${id}">Reset</button>` : ''}<span class="mechanic-message" data-mechanic-message="${id}"></span></div></article>`;
  }).join('');
  const directRows = direct.map(({ cell, mechanic }) => `<tr><td>${cell.cellId}</td><td>ML${cell.requiredMoveLevel}</td><td>${cell.energyCost}</td><td><code>${escape(JSON.stringify(mechanic))}</code></td></tr>`).join('');
  const options = [...input.catalog].sort((a, b) => a.displayName.localeCompare(b.displayName)).map((pair) => `<option value="${pair.id}" ${pair.id === input.pair.id ? 'selected' : ''}>${escape(pair.displayName)}</option>`).join('');
  const unsupportedTotal = [...sources.keys()].filter((id) => (input.passives.get(id) ?? []).some((item) => item.kind === 'unsupported')).length;
  return `<header class="topbar"><div><div class="brand">BattlePlanner Developer</div><h1>Sync Pair Mechanics Catalog</h1></div>${developerNav('catalog')}</header>
    <main class="developer-page"><section class="panel catalog-controls"><label><span>Sync pair</span><select id="catalog-pair">${options}</select></label>
      <button id="previous-pair">Previous</button><button id="next-pair">Next</button><label><span>Filter</span><select id="mechanic-filter"><option value="all">All</option><option value="unsupported" ${input.filter === 'unsupported' ? 'selected' : ''}>Needs decoding</option><option value="typed" ${input.filter === 'typed' ? 'selected' : ''}>Typed</option><option value="overridden" ${input.filter === 'overridden' ? 'selected' : ''}>Overridden</option></select></label>
      <label class="catalog-search"><span>Search this pair</span><input id="mechanic-search" value="${escape(input.search)}" placeholder="Name, description, or ID"></label>
      <button id="export-mechanics">Export overrides</button><label class="file-button">Import overrides<input id="import-mechanics" type="file" accept="application/json,.json"></label></section>
    <section class="catalog-summary"><div><div class="eyebrow">${escape(input.pair.trainerName)}</div><h2>${escape(input.pair.pokemonName)}</h2><p>${input.pair.grid.length} grid cells · ${sources.size} referenced passives · ${unsupportedTotal} need decoding · ${direct.length} direct numeric tiles</p></div>
      <a href="#/developer-guide">Open language guide →</a></section>
    <details class="panel direct-grid catalog-direct"><summary>All direct grid tiles (${direct.length})</summary><div class="mechanic-table-scroll"><table><thead><tr><th>Cell</th><th>Required</th><th>Energy</th><th>Typed effect</th></tr></thead><tbody>${directRows || '<tr><td colspan="4">None</td></tr>'}</tbody></table></div></details>
    <section class="mechanic-list">${cards || '<div class="panel empty">No passive records match this filter.</div>'}</section></main>`;
}
