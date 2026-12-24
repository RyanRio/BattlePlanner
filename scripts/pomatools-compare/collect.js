// Records attacks from the PoMaTools calculator, using the functions its own page runs. Not a Node script: open
// https://pomatools.site/#/sync, paste this into the browser console, then save the returned JSON and run compare.ts.
// Nothing on the page or in its saved data is changed. See docs/POMATOOLS_COMPARISON.md.
(async ({ seed = 20261223, pairCount = 160 } = {}) => {
  // The bundle exports minified names; if the site has been rebuilt, these letters must be looked up again.
  const app = await import(document.querySelector('script[src*="/assets/index-"]').src);
  const { bj: createSync, bu: cloneDeep, af: collectPassives, ag: entryForm, ah: resolvePassives, ae: Themes, al: Engine, ar: Evaluator,
    aq: Translator, at: Scope, as: PowerScope, bf: initRebuffs, bd: initCircles, bb: initHindrances, bc: initStatuses, be: initCritBuffs,
    bl: TypeMap, a: useGameData } = app;
  for (const [name, value] of Object.entries({ createSync, collectPassives, resolvePassives, Themes, Engine, Evaluator, Translator, TypeMap }))
    if (!value) throw new Error(`PoMaTools export for ${name} moved; update the names at the top of collect.js.`);
  const game = useGameData();
  const getJson = (path) => fetch(path).then((response) => response.json());

  let state = seed;
  const random = () => { state = (state + 0x6D2B79F5) | 0; let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const pick = (list) => list[Math.floor(random() * list.length)];
  const between = (low, high) => low + Math.floor(random() * (high - low + 1));

  const adjacent = (a, b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y), Math.abs(a.x + a.y - b.x - b.y)) === 1;
  function randomGrid(grid, level, maxEnergy) {
    const on = new Set(grid.flatMap((cell, i) => cell.energy === 0 && cell.level <= level && adjacent(cell, { x: 0, y: 0 }) ? [i] : []));
    for (let energy = 0; ;) {
      const open = grid.flatMap((cell, i) => !on.has(i) && cell.level <= level && energy + cell.energy <= maxEnergy
        && [...on].some((j) => adjacent(cell, grid[j])) ? [i] : []);
      if (!open.length) return [...on];
      const next = pick(open); on.add(next); energy += grid[next].energy;
    }
  }
  function randomBuild(raw, mode) {
    const { trainer } = raw; const ex = trainer.hasEX && mode !== 'plain' ? 1 : 0;
    const awakens = raw.specialAwaking && raw.specialAwaking !== '0' && trainer.maxBonusLevel > 5;
    const bl = mode !== 'mixed' ? 5 : awakens && random() < 0.6 ? between(6, 10) : random() < 0.7 ? 5 : between(1, 4);
    return { lv: mode === 'mixed' ? pick([200, 200, 200, 140, 155, 120]) : 200, bl, pot: mode === 'plain' ? 0 : ex ? 20 : between(0, 20), ex,
      xr: ex && trainer.exRole >= 0 && random() < 0.6 ? 1 : 0, grid: randomGrid(raw.grid, Math.min(5, bl), mode === 'plain' ? 0 : 60) };
  }
  const FIELDS = { 2: ['w', '晴天', 'sun'], 3: ['w', '下雨', 'rain'], 4: ['t', '電氣場地', 4], 5: ['t', '青草場地', 5], 11: ['t', '精神場地', 11] };
  const fieldFor = (type) => { const [k, n, b] = FIELDS[type] ?? ['z', `${TypeMap[type].specialName}領域`, type]; return { k, n, b, ex: random() < 0.3 }; };
  const plainState = () => ({ hp: 100, ra: 0, rd: 0, rs: 0, rsd: 0, rsp: 0, g: 0, bp: 0, bs: 0, by: 0, sb: 0, d: 100, td: 0, ts: 0, slr: 5, tc: 1,
    cr: 0, se: 0, seu: 0, rbT: 0, rb: 0, f: null, gm: 0, gs: 0, ab: null });
  const randomState = (type) => ({ hp: pick([100, 100, 50]), ra: between(-2, 6), rd: between(0, 6), rs: between(-2, 6), rsd: between(0, 6),
    rsp: between(0, 6), g: pick([0, 40, 85]), bp: between(0, 4), bs: between(0, 4), by: between(0, 6), sb: between(0, 3), d: pick([83, 114, 250]),
    td: between(-6, 3), ts: between(-6, 3), slr: pick([0, 5, 3]), tc: between(1, 3), cr: random() < 0.6 ? 1 : 0, se: random() < 0.6 ? type : 0,
    seu: random() < 0.4 ? 1 : 0, rbT: type, rb: -between(0, 3), f: random() < 0.6 ? fieldFor(type) : null, gm: pick([0, 12]), gs: pick([0, 15]),
    ab: pick([null, null, '灼傷', '麻痺', '劇毒', '睡眠']) });

  function syncOf(raw, b) {
    const sync = createSync(raw);
    Object.assign(sync.state, { level: b.lv, bonusLevel: b.bl, potential: b.pot, exRoleEnabled: b.xr === 1,
      currentRarity: b.ex ? 6 : Math.max(5, raw.trainer.rarity) });
    sync.state.gridData.forEach((cell, i) => { cell.isActive = b.grid.includes(i); });
    return sync;
  }
  function environment(st, sync, mates, theme) {
    const field = (kind) => (st.f?.k === kind ? st.f.n : '無');
    const zero = { atk: 0, def: 0, spa: 0, spd: 0, spe: 0, acc: 0, eva: 0 };
    const rebuffs = initRebuffs(); if (st.rbT) rebuffs[TypeMap[st.rbT].cnName] = st.rb;
    return {
      weather: field('w'), terrain: field('t'), zone: field('z'), isEXWeather: !!st.f?.ex, isEXTerrain: !!st.f?.ex, isEXZone: !!st.f?.ex,
      battleCircles: initCircles(), gaugeAcceleration: false, physicalDamageReduction: false, specialDamageReduction: false,
      user: { ...cloneDeep(sync.state.battle), currentHPPercent: st.hp, syncBuff: st.sb, abnormal: '無',
        ranks: { ...zero, atk: st.ra, def: st.rd, spa: st.rs, spd: st.rsd, spe: st.rsp, ct: 3 },
        gears: { hp: 0, atk: st.g, def: 0, spa: st.g, spd: 0, spe: 0 }, boosts: { physical: st.bp, special: st.bs, sync: st.by } },
      teammates: mates.map((mate) => ({ ...cloneDeep(mate.state.battle), ranks: { ...zero, ct: 0 } })),
      themes: theme.flatBonuses, themeType: theme.tagType, themeTypeAdd: theme.tagAdd,
      target: { stats: { atk: st.d, def: st.d, spa: st.d, spd: st.d, spe: st.d }, ranks: { ...zero, def: st.td, spd: st.ts }, syncBuff: 0,
        currentHPPercent: 100, abnormal: st.ab ?? '無', hindrance: initHindrances(), specialStatus: initStatuses(), damageField: '無',
        typeRebuffs: rebuffs, critBuffs: initCritBuffs(), statLowerReduction: st.slr },
      settings: { gauge: 6, targetScope: st.tc, berry: 0, moveuse: 0, entryMembers: mates.length || 1, faintedMembers: 0, isCritical: st.cr === 1,
        isSuperEffective: st.seu === 1, effectiveType: st.se ? TypeMap[st.se].cnName : '無', gvgCheerUp: false },
      special: { isMega: false, specialForm: '', firstUseSync: true },
      config: { physical: 0, special: 0, sync: 0, gearMove: st.gm, gearSync: st.gs },
    };
  }
  function record(raw, b, st, mateBuilds, withPassives) {
    const sync = syncOf(raw, b); const mates = mateBuilds.map((mate) => syncOf(mate.raw, mate.b));
    const theme = Themes.resolve([sync, ...mates]); const env = environment(st, sync, mates, theme);
    const forms = raw.pokemon; const mega = [1, 5].includes(forms[1]?.variationType);
    const targetStats = Object.fromEntries(['atk', 'def', 'spa', 'spd', 'spe'].map((stat) => [stat, Engine.resolveTargetStatValue(env, stat)]));
    const passivesFor = (form) => !withPassives ? [] : resolvePassives([...collectPassives(sync, form, -1),
      ...mates.flatMap((mate, i) => collectPassives(mate, entryForm(mate), i))], (id) => game.getPassiveModel(id), undefined, (id) => game.getPassiveBase(id) !== null);
    const attack = (moveId, isSync) => {
      const form = isSync && mega ? 1 : 0; const scope = isSync ? Scope.Sync : Scope.Move; const passives = passivesFor(form);
      let move = Translator.toMoveBaseModel(moveId); if (!(move?.power > 0)) return [];
      const type = isSync ? Engine.getTypeShiftEffect(move, passives, forms[form].type) : Engine.getNormalTypeShiftEffect(move, passives);
      if (type !== move.type) move = { ...move, type };
      const r = Evaluator.runDamageCalc({ source: { rawData: raw, state: sync.state, formIndex: form, passives }, move, scope,
        powerScope: isSync ? PowerScope.Sync : PowerScope.Move, targetStats, theme,
        env: { ...env, special: { ...env.special, specialForm: forms[form].form, isMega: form > 0 } },
        flags: { isSupportAndEX: false, isSupportAndEXRole: false, isVAfterSync: mega, is26halfTerapagos: false, isTeraMove: false } });
      return [[Number(moveId), isSync ? 1 : 0, r.movePower, r.userStat, r.targetStat, Number(r.envBoost.toFixed(5)), r.passiveBoost, r.gaugeBoost,
        r.moveBoost, r.independentBoost, Math.min(...r.moveDamage), Math.max(...r.moveDamage)]];
    };
    return [...forms[0].moves.flatMap((id) => attack(id, false)), ...(forms[0].syncMove && forms[0].syncMove !== '0' ? attack(forms[0].syncMove, true) : [])];
  }

  const shuffled = (list) => list.map((item) => [random(), item]).sort((a, b) => a[0] - b[0]).map(([, item]) => item);
  // Pairs with Tera forms and forms swapped before moves need their own handling, so they are left out.
  const metas = Object.values(await getJson('/data/sync_meta_list.json')).map((entry) => entry.meta ?? entry)
    .filter((meta) => !(meta.variationTypes ?? []).some((type) => type === 6 || type === 7));
  const chosen = shuffled(metas).slice(0, pairCount); const raws = new Map();
  for (const { id } of chosen) { raws.set(id, await getJson(`/data/pairs/${id}.json`)); await new Promise((done) => setTimeout(done, 60)); }

  const { log, groupCollapsed } = console; const cases = [];
  console.log = console.groupCollapsed = () => {}; // the calculator logs every step
  try {
    for (const { id, themes = [] } of chosen) for (const mode of ['plain', 'ex', 'mixed', 'mixed', 'team']) {
      const raw = raws.get(id); const b = randomBuild(raw, mode); const st = mode === 'plain' ? plainState() : randomState(raw.pokemon[0].type);
      const others = shuffled(chosen.filter((meta) => meta.id !== id));
      const allies = mode !== 'team' ? [] : [...others.filter((meta) => (meta.themes ?? []).some((theme) => themes.includes(theme))), ...others]
        .filter((meta, i, list) => list.indexOf(meta) === i).slice(0, 2).map((meta) => ({ p: meta.id, raw: raws.get(meta.id), b: randomBuild(raws.get(meta.id), 'ex') }));
      cases.push({ p: id, b, st, t: allies.map((ally) => ({ p: ally.p, b: ally.b })), F: record(raw, b, st, allies, false), P: record(raw, b, st, allies, true) });
    }
  } finally { Object.assign(console, { log, groupCollapsed }); }
  return JSON.stringify(cases);
})();
