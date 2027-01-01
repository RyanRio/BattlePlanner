import type { CombatStat, ResolvedPassiveText, TypedMechanic } from '../domain/mechanics.js';
import { isHealingOnlyPassive } from '../domain/healing-scope.js';

const STAT_BY_ABILITY_TYPE: Partial<Record<number, CombatStat>> = {
  1: 'hp', 2: 'attack', 3: 'defense', 4: 'specialAttack', 5: 'specialDefense', 6: 'speed',
};

export interface RawAbility {
  abilityId: string;
  type: number;
  passiveId: number;
  moveId: number;
  value: number;
}

export function decodeGridAbility(ability: RawAbility): TypedMechanic {
  const stat = STAT_BY_ABILITY_TYPE[ability.type];
  if (stat) return { kind: 'stat-add', stat, value: ability.value };
  if (ability.type === 7) return { kind: 'passive-reference', passiveSkillId: ability.passiveId };
  if (ability.type === 8) return { kind: 'additional-move-effect', moveId: ability.moveId, passiveSkillId: ability.passiveId };
  if (ability.type === 9) return { kind: 'move-power-add', moveId: ability.moveId, value: ability.value };
  if (ability.type === 10) return { kind: 'move-accuracy-add', moveId: ability.moveId, value: ability.value };
  if (ability.type === 11) return { kind: 'learn-move', moveId: ability.moveId };
  return { kind: 'unsupported', sourceId: ability.abilityId, reason: `Unknown grid ability type ${ability.type}` };
}

/** Full-description match: extra clauses must remain unsupported. */
export function decodeMoveGaugeRefresh(passive: ResolvedPassiveText): TypedMechanic[] | null {
  const match = passive.description.trim().match(/^Has a chance \((\d+)%\) of charging the user['\u2019]s move gauge by (one|two|three|four|five|six|[1-6]) when its move is successful\.$/i);
  if (!match || passive.childIds.length) return null;
  const chance = Number(match[1]) / 100;
  if (chance <= 0 || chance > 1) return null;
  const amount = Number(match[2]) || ({ one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 }[match[2]!.toLowerCase()] ?? 0);
  return [{ kind: 'move-gauge-refresh', trigger: 'move-success', target: 'self', chance, amount }];
}

/** Restore the successful move itself; never infer probability from its name. */
export function decodeMpRefresh(passive: ResolvedPassiveText): TypedMechanic[] | null {
  const match = passive.description.trim().match(/^Has a chance \((\d+)%\) of restoring one MP of the user['\u2019]s move when that move is successful\.$/i);
  if (!match || passive.childIds.length) return null;
  const chance = Number(match[1]) / 100;
  if (chance <= 0 || chance > 1) return null;
  return [{ kind: 'mp-refresh', trigger: 'move-success', target: 'self', chance, amount: 1 }];
}

/**
 * Game text 2.75.0 rewords one sentence used by Adrenaline and several composite passives. The decoders were written
 * against the earlier wording, which says the same thing; map the new sentence back so both versions decode alike.
 */
function withEarlierWording(passive: ResolvedPassiveText): ResolvedPassiveText {
  const description = passive.description.replace(/Reduces the user([\u2019'])s sync move countdown by (\w+) the first time its sync move is used each battle\./g,
    'Reduces the sync move countdown by $2 the first time the user$1s sync move is used each battle.');
  return description === passive.description ? passive : { ...passive, description };
}

export function decodeKnownDamagePassive(input: ResolvedPassiveText): TypedMechanic[] {
  const passive = withEarlierWording(input);
  if (!passive.childIds.length && passive.name === 'Supreme Entry'
    && /^Applies the Supereffective \u2191 Next effect to the user when it enters a battle\.$/i.test(passive.description.trim())) {
    return [{ kind: 'entry-super-effective-next' }];
  }
  if (isHealingOnlyPassive(passive)) return [{ kind: 'ignored-healing', reason: 'Pure healing intentionally ignored by user policy; no simulated effect.' }];
  const familyText = passive.description.trim().replace(/\u2019/g, "'");
  if (familyText === "Reduces the user's sync move countdown by three the first time it enters a battle each battle. Increases the user's Sync Move ↑ Next effect by five ranks the first time it enters a battle each battle.") {
    return [
      { kind: 'countdown-reduction', trigger: 'entry', ranks: 3, sourceName: passive.name },
      { kind: 'entry-next', next: 'sync', ranks: 5 },
    ];
  }
  // Do not let the generic entry-next matcher silently discard a countdown clause.
  if (passive.id === 99052301 || (/sync move countdown/i.test(familyText) && /Sync Move\s*↑ Next/.test(familyText)))
    return [{ kind: 'unsupported', sourceId: String(passive.id), reason: 'Compound entry countdown and Sync Move Next description needs a complete decode.' }];
  const firstMpRestore = familyText.match(/^Restores (one|two|three|four|five|six|[1-6]) MP of the user's move the first time that move is successful each battle\.$/i);
  if (firstMpRestore && !passive.childIds.length) {
    const amount = Number(firstMpRestore[1]) || ({ one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 }[firstMpRestore[1]!.toLowerCase()] ?? 0);
    return [{ kind: 'first-move-mp-restore', amount, usesPerBattle: 1 }];
  }
  const statRanks = (word: string): number => Number(word) || ({ one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 }[word.toLowerCase()] ?? 0);
  const alliedFieldNext = familyText.match(/^Increases the Physical Moves\s*\u2191 Next effect and Special Moves\s*\u2191 Next effect of all allied sync pairs by (one|two|three|four|five|six|[1-6]) ranks? when an ally (applies a circle to the allied field of play|activates a weather, terrain, or zone effect)\.$/i);
  if (alliedFieldNext && !passive.childIds.length) {
    const ranks = statRanks(alliedFieldNext[1]!);
    return (['physical', 'special'] as const).map<TypedMechanic>(next => /^applies/i.test(alliedFieldNext[2]!)
      ? { kind: 'ally-circle-next', next, ranks, target: 'all-allies' }
      : { kind: 'field-triggered-next', trigger: 'ally-wtz', field: 'weather-terrain-zone', next, ranks, target: 'all-allies' });
  }
  const debutSpecial = familyText.match(/^Raises the user's Sp\. Atk by (one|two|three|four|five|six|[1-6]) stat ranks? the first time it enters a battle each battle\.$/i);
  if (debutSpecial && !passive.childIds.length)
    return [{ kind: 'entry-self-stat', stat: 'specialAttack', ranks: statRanks(debutSpecial[1]!) }];
  const statusSpecial = familyText.match(/^Raises the user's Sp\. Atk by (one|two|three|four|five|six|[1-6]) stat ranks? the first time its Pok\u00e9mon uses a status move each battle\.$/i);
  if (statusSpecial && !passive.childIds.length)
    return [{ kind: 'first-status-self-stat', stat: 'specialAttack', ranks: statRanks(statusSpecial[1]!), usesPerBattle: 1 }];
  if (!passive.childIds.length && familyText === "Applies Sinnoh Circle (Special) to the allied field of play the first time the user's attack move is successful each battle.")
    return [{ kind: 'first-attack-field', field: { kind: 'circle', id: 'Sinnoh Circle (Special)' }, usesPerBattle: 1 }];
  if (familyText === "Grants all of the following effects the first time the user enters a battle each battle: Turns the field of play's zone into a Dragon Zone. (A Dragon Zone powers up Dragon-type attacks.) Applies Sinnoh Circle (Special) to the allied field of play. Raises the user's Sp. Atk by six stat ranks."
    && passive.childIds.length === 3 && [19023301, 19060101, 18120506].every(id => passive.childIds.includes(id)))
    return [
      { kind: 'entry-field', field: { kind: 'zone', id: 'Dragon Zone' }, extensionSeconds: 0 },
      { kind: 'entry-field', field: { kind: 'circle', id: 'Sinnoh Circle (Special)' }, extensionSeconds: 0 },
      { kind: 'entry-self-stat', stat: 'specialAttack', ranks: 6 },
    ];
  const circleDuration = familyText.match(/^Extends the duration of (\w+ Circle \((?:Special|Physical|Defensive)\)) when \1 is applied to the allied field of play\.$/);
  const circleDurationRank = / Extension (\d+)$/.exec(passive.name);
  if (circleDuration && circleDurationRank && Number(circleDurationRank[1]) > 0 && !passive.childIds.length)
    return [{ kind: 'field-duration-extension', field: circleDuration[1]!, seconds: Number(circleDurationRank[1]) * 10 }];
  const guaranteedGauge = familyText.match(/^Charges the user's move gauge by (one|two|three|four|five|six|[1-6]) when its move is successful\.$/i);
  if (guaranteedGauge && !passive.childIds.length) {
    const amount = Number(guaranteedGauge[1]) || ({ one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 }[guaranteedGauge[1]!.toLowerCase()] ?? 0);
    return [{ kind: 'move-gauge-refresh', trigger: 'move-success', target: 'self', chance: 1, amount }];
  }
  const successCircle = familyText.match(/^Applies (Sinnoh Circle \(Special\)) to the allied field of play when the user's move is successful\.$/);
  if (successCircle && !passive.childIds.length)
    return [{ kind: 'move-success-field', field: { kind: 'circle', id: successCircle[1]! } }];
  if (!passive.childIds.length && familyText === 'Protects all allied sync pairs against critical hits when a circle applies to the allied field of play.')
    return [{ kind: 'critical-immunity', target: 'all-allies', condition: { kind: 'allied-circle-active' } }];
  if (!passive.childIds.length && familyText === 'Applies the Free Move Next effect to the user when its attack move is successful against a paralyzed opponent.') {
    return [{ kind: 'attack-success-free-move-next', target: 'self', condition: { kind: 'target-status', status: 'paralyzed' } }];
  }
  if (!passive.childIds.length && familyText === "Increases the Special Moves \u2191 Next effect of all allied sync pairs by one rank the first time the user's move is used each battle.") {
    return [{ kind: 'first-move-next', next: 'special', ranks: 1, target: 'all-allies', usesPerBattle: 1 }];
  }
  if (!passive.childIds.length && familyText === 'Applies the Enduring effect to all allied sync pairs the first time the user enters a battle each battle.') {
    return [{ kind: 'entry-enduring', target: 'all-allies', usesPerBattle: 1 }];
  }
  const sinnohShared = (): TypedMechanic[] => [
    { kind: 'team-scaled-damage-boost', scope: 'move-and-sync', theme: 'Sinnoh', base: 0.2, perAdditionalPair: 0.15, maximum: 0.5 },
    { kind: 'team-scaled-incoming-damage-reduction', scope: 'move-and-sync', theme: 'Sinnoh', base: 0.25, perAdditionalPair: 0.03, maximum: 0.31 },
  ];
  const defenseEntry = (ranks: number): TypedMechanic[] => [
    { kind: 'entry-team-stat', stat: 'defense', ranks },
    { kind: 'entry-team-stat', stat: 'specialDefense', ranks },
  ];
  const circleNext: TypedMechanic = { kind: 'ally-circle-next', next: 'special', ranks: 2, target: 'self' };
  const circleExtension: TypedMechanic = { kind: 'field-duration-extension', field: 'Sinnoh Circle (Defensive)', seconds: 50 };
  const sinnohText = "Powers up the moves and sync moves of all allied sync pairs by 20%. Reduces attack move and sync move damage taken by all allied sync pairs by 25%. The more allied sync pairs with the Sinnoh theme you have on your team, the higher these percentages are. (Each additional sync pair powers up moves and sync moves by 15% and reduces damage by 3%. The maximum power-up is 50%, and the maximum damage reduction is 31%.)";
  const circleNextText = "Increases the user's Special Moves \u2191 Next effect by two ranks when an ally applies a circle to the allied field of play.";
  const circleExtensionText = 'Extends the duration of Sinnoh Circle (Defensive) when Sinnoh Circle (Defensive) is applied to the allied field of play.';
  // Inferred shared component from Shining Pearl and Unbreakable Brilliance;
  // only their evidenced distinct siblings are subtracted. No invented child description.
  if (passive.id === 28030401 && !familyText && !passive.childIds.length) return sinnohShared();
  if (familyText === sinnohText) return sinnohShared();
  if (familyText === sinnohText + ' ' + circleNextText) return [...sinnohShared(), circleNext];
  if (familyText === sinnohText + ' ' + circleExtensionText) return [...sinnohShared(), circleExtension];
  if (familyText === circleNextText && !passive.childIds.length) return [circleNext];
  if (familyText === circleExtensionText && /^Sinnoh C \(Defensive\) Extension 5$/.test(passive.name)) return [circleExtension];
  if (familyText === 'Sp. Atk cannot be lowered.' && !passive.childIds.length)
    return [{ kind: 'stat-lowering-immunity', stat: 'specialAttack', target: 'self' }];
  // Debut: Dragon S-Tera is a mechanic spec like every other Sync Terastallize (sync-terastallize + Tera form).
  const dualDefense = familyText.match(/^Raises the Defense and Sp\. Def of all allied sync pairs by (two|four|2|4) stat ranks the first time the user enters a battle each battle\.$/);
  if (dualDefense && !passive.childIds.length) return defenseEntry(Number(dualDefense[1]) || (dualDefense[1] === 'two' ? 2 : 4));
  if (familyText === "Reduces the user's sync move countdown by three the first time it enters a battle each battle. Raises the Defense and Sp. Def of all allied sync pairs by two stat ranks the first time the user enters a battle each battle.")
    return [{ kind: 'countdown-reduction', trigger: 'entry', ranks: 3, sourceName: passive.name }, ...defenseEntry(2)];
  if (familyText === "Grants all of the following effects the first time the user enters a battle each battle: Turns the field of play's zone into an EX Dragon Zone. (An EX Dragon Zone powers up Dragon-type attacks.) Applies Sinnoh Circle (Defensive) to the allied field of play. Raises the Defense and Sp. Def of all allied sync pairs by four stat ranks.")
    return [
      { kind: 'entry-field', field: { kind: 'zone', id: 'Dragon Zone', variant: 'ex' }, extensionSeconds: 0 },
      { kind: 'entry-field', field: { kind: 'circle', id: 'Sinnoh Circle (Defensive)' }, extensionSeconds: 0 },
      ...defenseEntry(4),
    ];
  // Changed or additional clauses must not fall through to a partial generic decode.
  if ([28030401, 28041401, 28041501, 33011501, 18126702, 18126704, 99047201, 99052401, 17097809, 19027905, 18020301].includes(passive.id))
    return [{ kind: 'unsupported', sourceId: String(passive.id), reason: 'Full family description does not match established evidence: ' + passive.name }];

  const dragonGroup = decodeDragonResourcePassive(passive);
  if (dragonGroup) return dragonGroup;
  const resourceOrDebuff = decodeAttackAndExhaustionPassive(passive);
  if (resourceOrDebuff) return resourceOrDebuff;
  // Do not fall through to a permissive damage rule after a partial match.
  const triggerDescription = passive.description.trim();
  if ((/^Lowers the target['\u2019]s (Attack|Defense|Sp\. Def) by /i.test(triggerDescription) && /attack move/i.test(triggerDescription))
    || (/^Reduces the user['\u2019]s sync move countdown by /i.test(triggerDescription) && /Pok[\u00e9e]mon uses a status move/i.test(triggerDescription))
    || (/^Restores .+ MP of the user['\u2019]s /i.test(triggerDescription) && /Berry effect tag|Paldea Analysis|Sinnoh Solidarity/i.test(triggerDescription))) {
    return [{ kind: 'unsupported', sourceId: String(passive.id), reason: 'Attack/status-use/exhaustion description not fully matched' }];
  }
  // PoMaTools 13014505/09: GaugeCost is multiplicative, not an additive boost.
  if ([13014505, 13014509].includes(passive.id) || /^Hit the Gas\b/i.test(passive.name)) {
    const rank = passive.id === 13014505 ? 5 : passive.id === 13014509 ? 9 : null;
    if (rank !== null && new RegExp(`^Hit the Gas ${rank}$`, 'i').test(passive.name)
      && !passive.childIds.length
      && /^Increases the amount of move gauge slots needed to use attack moves by one and powers up moves\.$/i.test(passive.description.trim())) {
      return [{ kind: 'attack-move-gauge-cost-add', amount: 1 },
        { kind: 'move-power-multiplier', multiplier: rank === 5 ? 1.5 : 1.9 }];
    }
    return [{ kind: 'unsupported', sourceId: String(passive.id), reason: 'Hit the Gas semantics not fully matched' }];
  }
  // PoMaTools models 13018803/09: fixed Move boosts, HPDecreased (<100%).
  if ([13018803, 13018809].includes(passive.id) || /^Wounded Power\b/i.test(passive.name)) {
    const rank = passive.id === 13018803 ? 3 : passive.id === 13018809 ? 9 : null;
    if (rank !== null && passive.name === `Wounded Power ${rank}` && !passive.childIds.length
      && /^Powers up the user['\u2019]s moves when its HP is reduced\.$/i.test(passive.description.trim())) {
      return [{ kind: 'damage-boost', scope: 'move', target: 'self', additive: rank / 10,
        condition: { kind: 'user-hp-below-full' } }];
    }
    return [{ kind: 'unsupported', sourceId: String(passive.id), reason: `Unverified Wounded Power semantics: ${passive.name}` }];
  }
  // 17066701: fixed Fairy type, first successful attack only, once each battle.
  if (passive.id === 17066701 || /^1st Hit: Fairy Rebuff\b/i.test(passive.name)) {
    if (!passive.childIds.length && /^Lowers the target['\u2019]s Fairy Type Rebuff by one rank the first time the user['\u2019]s attack move is successful each battle\.$/i.test(passive.description.trim())) {
      return [{ kind: 'first-attack-target-rebuff', target: 'attack-target', type: 'fixed', typeId: 18, ranks: -1, usesPerBattle: 1 }];
    }
    return [{ kind: 'unsupported', sourceId: String(passive.id), reason: `Passive semantics not fully decoded: ${passive.name}` }];
  }
  // 17063101: every clause is required; the type comes from the target, not the move.
  if (passive.id === 17063101 || /^Rebuff Reducing Hit\b/i.test(passive.name)) {
    if (!passive.childIds.length && /^Lowers the target['\u2019]s Type Rebuff of its weakness type by one rank the first time the user['\u2019]s attack move is successful each battle\.$/i.test(passive.description.trim())) {
      return [{ kind: 'first-attack-target-rebuff', target: 'attack-target', type: 'target-weakness', ranks: -1, usesPerBattle: 1 }];
    }
    return [{ kind: 'unsupported', sourceId: String(passive.id), reason: `Passive semantics not fully decoded: ${passive.name}` }];
  }
  // Sharp Entry: full source clause, self only, on entry (not move success).
  const sharpEntry = passive.description.trim().match(/^Raises the user['\u2019]s critical-hit rate by (one|two|three|[1-3]) stat ranks? when it enters a battle\.$/i);
  if (sharpEntry && !passive.childIds.length) {
    const ranks = Number(sharpEntry[1]) || ({ one: 1, two: 2, three: 3 }[sharpEntry[1]!.toLowerCase()] ?? 0);
    return [{ kind: 'entry-self-stat', stat: 'criticalRate', ranks }];
  }
  // Sinister Aura: both fixed effects occur at battle entry; require every clause.
  if (passive.id === 15012801 || /^Sinister Aura\b/i.test(passive.name)) {
    if (!passive.childIds.length
      && /^Reduces the user['\u2019]s sync move countdown by one the first time it enters a battle each battle\. Raises the user['\u2019]s critical-hit rate by three stat ranks the first time it enters a battle each battle\.$/i.test(passive.description.trim())) {
      return [
        { kind: 'countdown-reduction', trigger: 'entry', ranks: 1, sourceName: passive.name },
        { kind: 'entry-self-stat', stat: 'criticalRate', ranks: 3 },
      ];
    }
    return [{ kind: 'unsupported', sourceId: String(passive.id), reason: `Passive semantics not fully decoded: ${passive.name}` }];
  }
  // Critical Eye: source ranks, self only, and the entire successful-move clause.
  if (passive.id === 18094401 || /^Critical Eye\b/i.test(passive.name)
    || /Raises the user['\u2019]s critical-hit rate/i.test(passive.description)) {
    const match = passive.description.trim().match(/^Raises the user['\u2019]s critical-hit rate by (one|two|three|[1-3]) stat ranks? when its move is successful\.$/i);
    if (match && !passive.childIds.length) {
      const ranks = Number(match[1]) || ({ one: 1, two: 2, three: 3 }[match[1]!.toLowerCase()] ?? 0);
      return [{ kind: 'move-success-self-stat', stat: 'criticalRate', ranks }];
    }
    return [{ kind: 'unsupported', sourceId: String(passive.id), reason: `Passive semantics not fully decoded: ${passive.name}` }];
  }
  // Models 16015803/09: fixed personal Sync PowerBoost / StatChange.
  const speedsterSyncBoosts: Partial<Record<number, number>> = { 16015803: 0.3, 16015809: 0.9 };
  const speedsterSyncBoost = speedsterSyncBoosts[passive.id];
  if (speedsterSyncBoost !== undefined || /^Speedster['\u2019]s Sync\b/i.test(passive.name)) {
    if (speedsterSyncBoost !== undefined && !passive.childIds.length
      && new RegExp(`^Speedster['\\u2019]s Sync ${passive.id % 100}$`, 'i').test(passive.name)
      && /^Powers up the user['\u2019]s sync move when its Speed is raised\.$/i.test(passive.description.trim())) {
      // A step table expresses the boolean raised-rank condition through existing
      // Speed-aware execution; every positive rank has the same fixed boost.
      return [{ kind: 'stat-rank-scaled-damage-boost', scope: 'sync', subject: 'user', stat: 'speed',
        direction: 'raised', multipliers: [0, ...Array<number>(6).fill(speedsterSyncBoost)] }];
    }
    return [{ kind: 'unsupported', sourceId: String(passive.id), reason: `Passive semantics not fully decoded: ${passive.name}` }];
  }
  // Calculator reference model 16014104: personal Sync PowerBoost, Dragon Zone, 0.4.
  // https://pomatools.site/data/generated_passive_models.json
  // SHA-256 d1504b3622a5fcd2079a216268ac44b96cf0e4ad26f5e6644e8c0e4846bfe756
  if (passive.id === 16014104 || /^Draconic Sync/i.test(passive.name)) {
    if (passive.id === 16014104 && passive.name === 'Draconic Sync 4' && !passive.childIds.length
      && /^Powers up the user['\u2019]s sync move when the zone is a Dragon Zone\.$/.test(passive.description.trim())) {
      return [{ kind: 'damage-boost', scope: 'sync', target: 'self', additive: 0.4,
        condition: { kind: 'zone', zone: 'Dragon' } }];
    }
    return [{ kind: 'unsupported', sourceId: String(passive.id), reason: `Unverified Draconic Sync boost: ${passive.name}` }];
  }
  // Calculator model 13018703: personal Move PowerBoost, Flying Zone, 0.3.
  if (passive.id === 13018703 || /^Aerial Power/i.test(passive.name)) {
    if (passive.id === 13018703 && passive.name === 'Aerial Power 3' && !passive.childIds.length
      && /^Powers up the user['\u2019]s moves when the zone is a Flying Zone\.$/.test(passive.description.trim())) {
      return [{ kind: 'damage-boost', scope: 'move', target: 'self', additive: 0.3,
        condition: { kind: 'zone', zone: 'Flying' } }];
    }
    return [{ kind: 'unsupported', sourceId: String(passive.id), reason: `Unverified Aerial Power boost: ${passive.name}` }];
  }
  // Calculator reference model 13083702: party Move PowerBoost, Dragon Zone, 0.2.
  // https://pomatools.site/data/generated_passive_models.json
  // SHA-256 d1504b3622a5fcd2079a216268ac44b96cf0e4ad26f5e6644e8c0e4846bfe756
  if (passive.id === 13083702 || /^Dragon Zone: Team Moves/i.test(passive.name)) {
    if (passive.id === 13083702 && passive.name === 'Dragon Zone: Team Moves \u2191 2'
      && !passive.childIds.length
      && /^Powers up the moves of all allied sync pairs when the zone is a Dragon Zone\.$/.test(passive.description.trim())) {
      return [{ kind: 'damage-boost', scope: 'move', target: 'all-allies', additive: 0.2,
        condition: { kind: 'zone', zone: 'Dragon' } }];
    }
    return [{ kind: 'unsupported', sourceId: String(passive.id), reason: `Unverified Dragon Zone team move boost: ${passive.name}` }];
  }
  // Calculator models 13084303/05: personal MoveAndSync PowerBoost, Zone, 0.3/0.5.
  const dragonZoneBoosts: Partial<Record<number, number>> = { 13084303: 0.3, 13084305: 0.5 };
  const dragonZoneBoost = dragonZoneBoosts[passive.id];
  if (dragonZoneBoost !== undefined || /^Dragon Zone: P-Moves/i.test(passive.name)) {
    if (dragonZoneBoost !== undefined && !passive.childIds.length
      && passive.name === `Dragon Zone: P-Moves \u2191 & S-Moves \u2191 ${passive.id % 100}`
      && /^Powers up the user['\u2019]s moves and sync move when the zone is a Dragon Zone\.$/.test(passive.description.trim())) {
      return (['move', 'sync'] as const).map(scope => ({ kind: 'damage-boost', scope,
        target: 'self', additive: dragonZoneBoost, condition: { kind: 'zone', zone: 'Dragon' } }));
    }
    return [{ kind: 'unsupported', sourceId: String(passive.id), reason: `Unverified Dragon Zone boost: ${passive.name}` }];
  }
  // PoMaTools 16017702/03: party Move PowerBoost, Rebuff (any), 0.2/0.3.
  const rebuffTeamBoosts: Partial<Record<number, number>> = { 16017702: 0.2, 16017703: 0.3 };
  const rebuffTeamBoost = rebuffTeamBoosts[passive.id];
  if (rebuffTeamBoost !== undefined || /^Opp Rebuff\b/i.test(passive.name)) {
    if (rebuffTeamBoost !== undefined && !passive.childIds.length
      && passive.name === `Opp Rebuff \u2193: Team Moves \u2191 ${passive.id % 100}`
      && /^Powers up the moves of all allied sync pairs when attacking a target with a lowered Type Rebuff\.$/.test(passive.description.trim())) {
      return [{ kind: 'damage-boost', scope: 'move', target: 'all-allies', additive: rebuffTeamBoost,
        condition: { kind: 'target-rebuff-lowered' } }];
    }
    return [{ kind: 'unsupported', sourceId: String(passive.id), reason: `Unverified rebuff team boost: ${passive.name}` }];
  }
  // PoMaTools model 13018303: fixed personal Move PowerBoost 0.3 / Attack StatChange.
  if (passive.id === 13018303 || /^Sharpened Body\b/i.test(passive.name)) {
    if (passive.id === 13018303
      && /^Sharpened Body 3$/i.test(passive.name)
      && !passive.childIds.length
      && /^Powers up the user['\u2019]s moves when its Attack is raised\.$/i.test(passive.description.trim())) {
      return [{ kind: 'damage-boost', scope: 'move', target: 'self', additive: 0.3,
        condition: { kind: 'stat-rank', subject: 'user', stat: 'attack', direction: 'raised' } }];
    }
    return [{ kind: 'unsupported', sourceId: String(passive.id), reason: `Passive semantics not fully decoded: ${passive.name}` }];
  }
  // PoMaTools model 16016103: fixed personal Sync PowerBoost 0.3 / StatChange.
  if (passive.id === 16016103 || /^Evasive Sync-Up\b/i.test(passive.name)) {
    if (passive.id === 16016103 && /^Evasive Sync-Up 3$/i.test(passive.name)
      && !passive.childIds.length
      && /^Powers up the user['\u2019]s sync move when its evasiveness is raised\.$/i.test(passive.description.trim())) {
      return [{ kind: 'damage-boost', scope: 'sync', target: 'self', additive: 0.3,
        condition: { kind: 'stat-rank', subject: 'user', stat: 'evasiveness', direction: 'raised' } }];
    }
    return [{ kind: 'unsupported', sourceId: String(passive.id), reason: `Passive semantics not fully decoded: ${passive.name}` }];
  }
  // PoMaTools models 16014803/05: fixed personal Sync PowerBoost / StatChange.
  const brawnSyncBoosts: Partial<Record<number, number>> = { 16014803: 0.3, 16014805: 0.5 };
  const brawnSyncBoost = brawnSyncBoosts[passive.id];
  if (brawnSyncBoost !== undefined || /^Brawn Sync\b/i.test(passive.name)) {
    if (brawnSyncBoost !== undefined
      && new RegExp(`^Brawn Sync ${passive.id % 100}$`, 'i').test(passive.name)
      && !passive.childIds.length
      && /^Powers up the user['\u2019]s sync move when its Attack is raised\.$/i.test(passive.description.trim())) {
      return [{ kind: 'damage-boost', scope: 'sync', target: 'self', additive: brawnSyncBoost,
        condition: { kind: 'stat-rank', subject: 'user', stat: 'attack', direction: 'raised' } }];
    }
    return [{ kind: 'unsupported', sourceId: String(passive.id), reason: `Passive semantics not fully decoded: ${passive.name}` }];
  }
  // PoMaTools models 13018403/05: fixed personal Move PowerBoost / StatChange.
  const sharpenedMindBoosts: Partial<Record<number, number>> = { 13018403: 0.3, 13018405: 0.5 };
  const sharpenedMindBoost = sharpenedMindBoosts[passive.id];
  if (sharpenedMindBoost !== undefined || /^Sharpened Mind\b/i.test(passive.name)) {
    if (sharpenedMindBoost !== undefined
      && new RegExp(`^Sharpened Mind ${passive.id % 100}$`, 'i').test(passive.name)
      && !passive.childIds.length
      && /^Powers up the user['\u2019]s moves when its Sp\. Atk is raised\.$/i.test(passive.description.trim())) {
      return [{ kind: 'damage-boost', scope: 'move', target: 'self', additive: sharpenedMindBoost,
        condition: { kind: 'stat-rank', subject: 'user', stat: 'specialAttack', direction: 'raised' } }];
    }
    return [{ kind: 'unsupported', sourceId: String(passive.id), reason: `Passive semantics not fully decoded: ${passive.name}` }];
  }
  // Models 13082802/03: party MoveAndSync PowerBoost, fixed 0.2/0.3, Weather.
  const sunnyTeamBoosts: Partial<Record<number, number>> = { 13082802: 0.2, 13082803: 0.3 };
  const sunnyTeamBoost = sunnyTeamBoosts[passive.id];
  if (sunnyTeamBoost !== undefined || /^Sunny: Team P-Moves/i.test(passive.name)) {
    if (sunnyTeamBoost !== undefined && !passive.childIds.length
      && passive.name === `Sunny: Team P-Moves \u2191 & S-Moves \u2191 ${passive.id % 100}`
      && /^Powers up the moves and sync moves of all allied sync pairs when the weather is sunny\.$/.test(passive.description.trim())) {
      return (['move', 'sync'] as const).map(scope => ({ kind: 'damage-boost', scope,
        additive: sunnyTeamBoost, target: 'all-allies', condition: { kind: 'weather', weather: 'sun' } }));
    }
    return [{ kind: 'unsupported', sourceId: String(passive.id), reason: `Unverified sunny team boost: ${passive.name}` }];
  }
  // User-confirmed Soften Up 1 behavior; do not infer other ranks or clauses.
  if (passive.id === 18050901 && /^Soften Up 1$/i.test(passive.name)
    && !passive.childIds.length
    && /^Critical hits land more easily when the user attacks with a sync move\.$/i.test(passive.description.trim())) {
    return [{ kind: 'guaranteed-critical', scope: 'sync' }];
  }
  if (passive.id === 18050901 || /^Soften Up\b/i.test(passive.name)) {
    return [{ kind: 'unsupported', sourceId: String(passive.id), reason: `Passive semantics not decoded: ${passive.name}` }];
  }
  // PoMaTools models 16030505/09: personal Sync PowerBoost / BattleCircleActive.
  const circleSyncBoosts: Partial<Record<number, number>> = { 16030505: 0.5, 16030509: 0.9 };
  const circleSyncBoost = circleSyncBoosts[passive.id];
  if (circleSyncBoost !== undefined || /^Circle: S-Moves/i.test(passive.name)) {
    if (circleSyncBoost !== undefined && !passive.childIds.length
      && passive.name === `Circle: S-Moves \u2191 ${passive.id % 100}`
      && /^Powers up the user['\u2019]s sync move when a circle applies to the allied field of play\.$/.test(passive.description.trim())) {
      return [{ kind: 'damage-boost', scope: 'sync', additive: circleSyncBoost,
        target: 'self', condition: { kind: 'allied-circle-active' } }];
    }
    return [{ kind: 'unsupported', sourceId: String(passive.id), reason: `Unverified circle sync boost: ${passive.name}` }];
  }
  // Calculator model 16014505: personal Sync PowerBoost 0.5 / opponent HindranceActive.
  if (passive.id === 16014505 || /^Interference Sync\b/i.test(passive.name)) {
    if (passive.id === 16014505 && /^Interference Sync 5$/i.test(passive.name)
      && !passive.childIds.length
      && /^Powers up the user['\u2019]s sync move against targets that are flinching, confused, or trapped\.$/i.test(passive.description.trim())) {
      return [{ kind: 'damage-boost', scope: 'sync', additive: 0.5,
        condition: { kind: 'target-condition-any', conditions: ['flinching', 'confused', 'trapped'] } }];
    }
    return [{ kind: 'unsupported', sourceId: String(passive.id), reason: `Passive semantics not fully decoded: ${passive.name}` }];
  }
  // PoMaTools models 16017302/03: party Sync PowerBoost, BattleCircleActive.
  const circleTeamSyncBoosts: Partial<Record<number, number>> = { 16017302: 0.2, 16017303: 0.3 };
  const circleTeamSyncBoost = circleTeamSyncBoosts[passive.id];
  if (circleTeamSyncBoost !== undefined || /^Circle: Team S-Moves/i.test(passive.name)) {
    if (circleTeamSyncBoost !== undefined && !passive.childIds.length
      && passive.name === `Circle: Team S-Moves \u2191 ${passive.id === 16017302 ? 2 : 3}`
      && /^Powers up the sync moves of all allied sync pairs when a circle applies to the allied field of play\.$/.test(passive.description.trim())) {
      return [{ kind: 'damage-boost', scope: 'sync', additive: circleTeamSyncBoost,
        target: 'all-allies', condition: { kind: 'allied-circle-active' } }];
    }
    return [{ kind: 'unsupported', sourceId: String(passive.id), reason: `Unverified circle team sync boost: ${passive.name}` }];
  }
  // PoMaTools model 13018505: self Move PowerBoost 0.5 / Grassy Terrain.
  if (passive.id === 13018505 || /^Empowering Overgrowth\b/i.test(passive.name)) {
    if (passive.id === 13018505 && /^Empowering Overgrowth 5$/i.test(passive.name)
      && !passive.childIds.length
      && /^Powers up the user['\u2019]s moves when the terrain is Grassy Terrain\.$/i.test(passive.description.trim())) {
      return [{ kind: 'damage-boost', scope: 'move', additive: 0.5, target: 'self',
        condition: { kind: 'terrain', terrain: 'Grassy Terrain' } }];
    }
    return [{ kind: 'unsupported', sourceId: String(passive.id), reason: `Unverified Empowering Overgrowth: ${passive.name}` }];
  }
  // PoMaTools model 13013701: self Move PowerBoost 0.1 / Electric Terrain.
  if (passive.id === 13013701 || /^Power Induction\b/i.test(passive.name)) {
    if (passive.id === 13013701 && /^Power Induction 1$/i.test(passive.name)
      && !passive.childIds.length
      && /^Powers up the user['\u2019]s moves when the terrain is Electric Terrain\.$/i.test(passive.description.trim())) {
      return [{ kind: 'damage-boost', scope: 'move', additive: 0.1, target: 'self',
        condition: { kind: 'terrain', terrain: 'Electric Terrain' } }];
    }
    return [{ kind: 'unsupported', sourceId: String(passive.id), reason: `Unverified Power Induction: ${passive.name}` }];
  }
  // Calculator models 13012203/05: personal Move PowerBoost / opponent HindranceActive.
  const foulFightingBoosts: Partial<Record<number, number>> = { 13012203: 0.3, 13012205: 0.5 };
  const foulFightingBoost = foulFightingBoosts[passive.id];
  if (foulFightingBoost !== undefined || /^Foul Fighting\b/i.test(passive.name)) {
    if (foulFightingBoost !== undefined
      && new RegExp(`^Foul Fighting ${passive.id % 100}$`, 'i').test(passive.name)
      && !passive.childIds.length
      && /^Powers up the user['\u2019]s moves against targets that are flinching, confused, or trapped\.$/i.test(passive.description.trim())) {
      return [{ kind: 'damage-boost', scope: 'move', additive: foulFightingBoost,
        condition: { kind: 'target-condition-any', conditions: ['flinching', 'confused', 'trapped'] } }];
    }
    return [{ kind: 'unsupported', sourceId: String(passive.id), reason: `Passive semantics not fully decoded: ${passive.name}` }];
  }
  // PoMaTools models 13012701/02/03/05: personal Move PowerBoost / opponent poison.
  // Fixed additive values; the existing poison condition includes badly poisoned.
  // Model 13012103: personal PowerBoost / Move, fixed additive 0.3.
  // The full imported description supplies the any-status target requirement.
  if (passive.id === 13012103 || /^Dirty Fighting\b/i.test(passive.name)) {
    if (passive.id === 13012103 && /^Dirty Fighting 3$/i.test(passive.name)
      && !passive.childIds.length
      && /^Powers up the user['\u2019]s moves against targets that are affected by a status condition\.$/i.test(passive.description.trim())) {
      return [{ kind: 'damage-boost', scope: 'move', additive: 0.3,
        condition: { kind: 'target-status-any' } }];
    }
    return [{ kind: 'unsupported', sourceId: String(passive.id), reason: `Passive semantics not fully decoded: ${passive.name}` }];
  }
  const toxicPowerBoosts: Partial<Record<number, number>> = {
    13012701: 0.1, 13012702: 0.2, 13012703: 0.3, 13012705: 0.5,
  };
  const toxicPowerBoost = toxicPowerBoosts[passive.id];
  if (toxicPowerBoost !== undefined || /^Toxic Power\b/i.test(passive.name)) {
    if (toxicPowerBoost !== undefined
      && new RegExp(`^Toxic Power ${passive.id % 100}$`, 'i').test(passive.name)
      && !passive.childIds.length
      && /^Powers up the user['\u2019]s moves when the target is poisoned or badly poisoned\.$/i.test(passive.description.trim())) {
      return [{ kind: 'damage-boost', scope: 'move', additive: toxicPowerBoost,
        condition: { kind: 'target-status', status: 'poisoned' } }];
    }
    return [{ kind: 'unsupported', sourceId: String(passive.id), reason: `Passive semantics not fully decoded: ${passive.name}` }];
  }
  // PoMaTools model 13081402: party Move PowerBoost, fixed 0.2 / opponent poison.
  // The existing poisoned condition also matches badly poisoned targets.
  if (passive.id === 13081402 || /^Opp Poisoned: Team Moves\b/i.test(passive.name)) {
    if (passive.id === 13081402 && /^Opp Poisoned: Team Moves \u2191 2$/i.test(passive.name)
      && !passive.childIds.length
      && /^Powers up the moves of all allied sync pairs when attacking a target that is poisoned or badly poisoned\.$/i.test(passive.description.trim())) {
      return [{ kind: 'damage-boost', scope: 'move', target: 'all-allies', additive: 0.2,
        condition: { kind: 'target-status', status: 'poisoned' } }];
    }
    return [{ kind: 'unsupported', sourceId: String(passive.id), reason: `Unverified poison team move boost: ${passive.name}` }];
  }
  // PoMaTools model 16010501: Sync PowerBoost / SingleStatScaling.
  // Dynamic zero placeholder resolves through the literal sync table, not a Speed buff.
  if (passive.id === 16010501 || /^Inertia$/i.test(passive.name)) {
    if (passive.id === 16010501 && /^Inertia$/i.test(passive.name) && !passive.childIds.length
      && /^The more the user['\u2019]s Speed is raised, the more it powers up the user['\u2019]s sync move\.$/i.test(passive.description.trim())) {
      return [{ kind: 'stat-rank-scaled-damage-boost', scope: 'sync', subject: 'user', stat: 'speed',
        direction: 'raised', multipliers: [0, 0.17, 0.33, 0.5, 0.67, 0.84, 1] }];
    }
    return [{ kind: 'unsupported', sourceId: String(passive.id), reason: `Passive semantics not fully decoded: ${passive.name}` }];
  }
  // PoMaTools models 16013502/03/05/09: fixed additive Sync PowerBoost.
  // The existing poisoned target condition also accepts badly poisoned targets.
  const virulentToxinBoosts: Partial<Record<number, number>> = {
    16013502: 0.2, 16013503: 0.3, 16013505: 0.5, 16013509: 0.9,
  };
  const virulentToxinBoost = virulentToxinBoosts[passive.id];
  if (virulentToxinBoost !== undefined || /^Virulent Toxin\b/i.test(passive.name)) {
    if (virulentToxinBoost !== undefined
      && new RegExp(`^Virulent Toxin ${passive.id % 100}$`, 'i').test(passive.name)
      && !passive.childIds.length
      && /^Powers up the user['\u2019]s sync move when the target is poisoned or badly poisoned\.$/i.test(passive.description.trim())) {
      return [{ kind: 'damage-boost', scope: 'sync', additive: virulentToxinBoost,
        condition: { kind: 'target-status', status: 'poisoned' } }];
    }
    return [{ kind: 'unsupported', sourceId: String(passive.id), reason: `Passive semantics not fully decoded: ${passive.name}` }];
  }
  // Model 13011901: personal Move PowerBoost / SingleStatScaling; target Sp. Atk lowered.
  // Dynamic zero resolves through SINGLE_STAT_MOVE_MULTIPLIERS, not a stat buff.
  // Brainteaser: PoMaTools model 13013901, SingleStatScaling / Move.
  // Dynamic zero uses SINGLE_STAT_MOVE_MULTIPLIERS for target Sp. Def drops.
  if (passive.id === 13013901 || /^Brainteaser\b/i.test(passive.name)) {
    if (passive.id === 13013901 && /^Brainteaser$/i.test(passive.name) && !passive.childIds.length
      && /^The more the target['\u2019]s Sp\. Def is lowered, the more it powers up the user['\u2019]s moves\.$/i.test(passive.description.trim())) {
      return [{ kind: 'total-stat-rank-scaled-damage-boost', scope: 'move', subject: 'target', direction: 'lowered',
        stats: ['specialDefense'], multipliers: [0, 0.05, 0.1, 0.15, 0.2, 0.25, 0.3] }];
    }
    return [{ kind: 'unsupported', sourceId: String(passive.id), reason: `Passive semantics not fully decoded: ${passive.name}` }];
  }
  if (passive.id === 13011901 || /^Overpower\b/i.test(passive.name)) {
    if (passive.id === 13011901 && /^Overpower$/i.test(passive.name) && !passive.childIds.length
      && /^The more the target['\u2019]s Sp\. Atk is lowered, the more it powers up the user['\u2019]s moves\.$/i.test(passive.description.trim())) {
      return [{ kind: 'total-stat-rank-scaled-damage-boost', scope: 'move', subject: 'target', direction: 'lowered',
        stats: ['specialAttack'], multipliers: [0, 0.05, 0.1, 0.15, 0.2, 0.25, 0.3] }];
    }
    return [{ kind: 'unsupported', sourceId: String(passive.id), reason: `Passive semantics not fully decoded: ${passive.name}` }];
  }
  // Model 13013801: personal Move PowerBoost / SingleStatScaling; target Defense lowered.
  // Dynamic zero resolves through SINGLE_STAT_MOVE_MULTIPLIERS, not a stat buff.
  if (passive.id === 13013801 || /^Insult to Injury$/i.test(passive.name)) {
    if (passive.id === 13013801 && /^Insult to Injury$/i.test(passive.name) && !passive.childIds.length
      && /^The more the target['\u2019]s Defense is lowered, the more it powers up the user['\u2019]s moves\.$/i.test(passive.description.trim())) {
      return [{ kind: 'total-stat-rank-scaled-damage-boost', scope: 'move', subject: 'target', direction: 'lowered',
        stats: ['defense'], multipliers: [0, 0.05, 0.1, 0.15, 0.2, 0.25, 0.3] }];
    }
    return [{ kind: 'unsupported', sourceId: String(passive.id), reason: `Passive semantics not fully decoded: ${passive.name}` }];
  }
  // Model 16011301: personal Sync PowerBoost / SingleStatScaling; target Speed lowered.
  // Dynamic zero resolves through SINGLE_STAT_SYNC_MULTIPLIERS, not a stat buff.
  if (passive.id === 16011301 || /^Cakewalk\b/i.test(passive.name)) {
    if (passive.id === 16011301 && /^Cakewalk$/i.test(passive.name) && !passive.childIds.length
      && /^The more the target['\u2019]s Speed is lowered, the more it powers up the user['\u2019]s sync move\.$/i.test(passive.description.trim())) {
      return [{ kind: 'total-stat-rank-scaled-damage-boost', scope: 'sync', subject: 'target', direction: 'lowered',
        stats: ['speed'], multipliers: [0, 0.17, 0.33, 0.5, 0.67, 0.84, 1] }];
    }
    return [{ kind: 'unsupported', sourceId: String(passive.id), reason: `Passive semantics not fully decoded: ${passive.name}` }];
  }
  // Model 16012201: Sync PowerBoost / SingleStatScaling; target Defense only.
  // A singleton target-rank sum reuses the existing evaluator with the single-stat table.
  if (passive.id === 16012201 || /^Relentless$/i.test(passive.name)) {
    if (passive.id === 16012201 && /^Relentless$/i.test(passive.name) && !passive.childIds.length
      && /^The more the target['\u2019]s Defense is lowered, the more it powers up the user['\u2019]s sync move\.$/i.test(passive.description.trim())) {
      return [{ kind: 'total-stat-rank-scaled-damage-boost', scope: 'sync', subject: 'target', direction: 'lowered',
        stats: ['defense'], multipliers: [0, 0.17, 0.33, 0.5, 0.67, 0.84, 1] }];
    }
    return [{ kind: 'unsupported', sourceId: String(passive.id), reason: `Passive semantics not fully decoded: ${passive.name}` }];
  }
  // Model 16012801: personal Sync PowerBoost / SingleStatScaling; target Sp. Atk lowered.
  // Dynamic zero resolves through SINGLE_STAT_SYNC_MULTIPLIERS, not a stat buff.
  // PoMaTools model 16011601: target Sp. Def SingleStatScaling, Sync PowerBoost.
  // Dynamic boost.value zero indexes SINGLE_STAT_SYNC_MULTIPLIERS.
  if (passive.id === 16011601 || /^Smarty-Pants\b/i.test(passive.name)) {
    if (passive.id === 16011601 && /^Smarty-Pants$/i.test(passive.name) && !passive.childIds.length
      && /^The more the target['\u2019]s Sp\. Def is lowered, the more it powers up the user['\u2019]s sync move\.$/i.test(passive.description.trim())) {
      return [{ kind: 'total-stat-rank-scaled-damage-boost', scope: 'sync', subject: 'target', direction: 'lowered',
        stats: ['specialDefense'], multipliers: [0, 0.17, 0.33, 0.5, 0.67, 0.84, 1] }];
    }
    return [{ kind: 'unsupported', sourceId: String(passive.id), reason: `Passive semantics not fully decoded: ${passive.name}` }];
  }
  if (passive.id === 16012801 || /^Devastation\b/i.test(passive.name)) {
    if (passive.id === 16012801 && /^Devastation$/i.test(passive.name) && !passive.childIds.length
      && /^The more the target['\u2019]s Sp\. Atk is lowered, the more it powers up the user['\u2019]s sync move\.$/i.test(passive.description.trim())) {
      return [{ kind: 'total-stat-rank-scaled-damage-boost', scope: 'sync', subject: 'target', direction: 'lowered',
        stats: ['specialAttack'], multipliers: [0, 0.17, 0.33, 0.5, 0.67, 0.84, 1] }];
    }
    return [{ kind: 'unsupported', sourceId: String(passive.id), reason: `Passive semantics not fully decoded: ${passive.name}` }];
  }
  // Model 16014201: Sync PowerBoost / TotalStatScaling (dynamic zero placeholder).
  if (passive.id === 16014201 || /^Power Play$/i.test(passive.name)) {
    if (passive.id === 16014201 && /^Power Play$/i.test(passive.name) && !passive.childIds.length
      && /^The more the target['\u2019]s stats are lowered, the more it powers up the user['\u2019]s sync move\.$/i.test(passive.description.trim())) {
      return [{ kind: 'total-stat-rank-scaled-damage-boost', scope: 'sync', subject: 'target', direction: 'lowered',
        stats: ['attack', 'defense', 'specialAttack', 'specialDefense', 'speed', 'evasiveness', 'accuracy', 'criticalRate'],
        multipliers: [0, 0.07, 0.13, 0.2, 0.27, 0.33, 0.4, 0.47, 0.53, 0.6, 0.67, 0.73, 0.8, 0.87, 0.93, 1, 1.07, 1.13, 1.2] }];
    }
    return [{ kind: 'unsupported', sourceId: String(passive.id), reason: `Passive semantics not fully decoded: ${passive.name}` }];
  }
  // PoMaTools model 13012301: additive Move PowerBoost, SingleStatScaling.
  // Zero boost.value is a placeholder; use the literal single-stat move table.
  if (passive.id === 13012301 || /^Ramming Speed$/i.test(passive.name)) {
    if (passive.id === 13012301 && /^Ramming Speed$/i.test(passive.name) && !passive.childIds.length
      && /^The more the user['\u2019]s Speed is raised, the more it powers up the user['\u2019]s moves\.$/i.test(passive.description.trim())) {
      return [{ kind: 'stat-rank-scaled-damage-boost', scope: 'move', subject: 'user', stat: 'speed',
        direction: 'raised', multipliers: [0, 0.05, 0.1, 0.15, 0.2, 0.25, 0.3] }];
    }
    return [{ kind: 'unsupported', sourceId: String(passive.id), reason: `Passive semantics not fully decoded: ${passive.name}` }];
  }
  // PoMaTools model 13013401: personal Move PowerBoost / SingleStatScaling.
  // getPassiveScalingMultiplier resolves the zero placeholder with the move table.
  if (passive.id === 13013401 || /^Furious Brawn$/i.test(passive.name)) {
    if (passive.id === 13013401 && /^Furious Brawn$/i.test(passive.name) && !passive.childIds.length
      && /^The more the user['\u2019]s Attack is raised, the more it powers up the user['\u2019]s moves\.$/i.test(passive.description.trim())) {
      return [{ kind: 'stat-rank-scaled-damage-boost', scope: 'move', subject: 'user', stat: 'attack',
        direction: 'raised', multipliers: [0, 0.05, 0.1, 0.15, 0.2, 0.25, 0.3] }];
    }
    return [{ kind: 'unsupported', sourceId: String(passive.id), reason: `Passive semantics not fully decoded: ${passive.name}` }];
  }
  // PoMaTools model 13014901: personal Move PowerBoost / SingleStatScaling.
  // The dynamic zero placeholder resolves through SINGLE_STAT_MOVE_MULTIPLIERS.
  if (passive.id === 13014901 || /^Furious Brain$/i.test(passive.name)) {
    if (passive.id === 13014901 && /^Furious Brain$/i.test(passive.name) && !passive.childIds.length
      && /^The more the user['\u2019]s Sp\. Atk is raised, the more it powers up the user['\u2019]s moves\.$/i.test(passive.description.trim())) {
      return [{ kind: 'stat-rank-scaled-damage-boost', scope: 'move', subject: 'user', stat: 'specialAttack',
        direction: 'raised', multipliers: [0, 0.05, 0.1, 0.15, 0.2, 0.25, 0.3] }];
    }
    return [{ kind: 'unsupported', sourceId: String(passive.id), reason: `Passive semantics not fully decoded: ${passive.name}` }];
  }
  // PoMaTools models 13010401/02/03/05/09: PowerBoost, Move, SuperEffective.
  // Keep this family guarded before partial description decoders can discard clauses.
  const superduperBoosts: Partial<Record<number, number>> = {
    13010401: 0.1, 13010402: 0.2, 13010403: 0.3, 13010405: 0.5, 13010409: 0.9,
  };
  const superduperBoost = superduperBoosts[passive.id];
  if (superduperBoost !== undefined || /^Superduper Effective\b/i.test(passive.name)) {
    if (superduperBoost !== undefined
      && new RegExp(`^Superduper Effective ${passive.id % 100}$`, 'i').test(passive.name)
      && !passive.childIds.length
      && /^Powers up moves that are super effective\.$/i.test(passive.description.trim())) {
      return [{ kind: 'damage-boost', scope: 'move', additive: superduperBoost,
        condition: { kind: 'super-effective' } }];
    }
    return [{ kind: 'unsupported', sourceId: String(passive.id), reason: `Passive semantics not fully decoded: ${passive.name}` }];
  }
  // Brainpower uses the existing additive sync scaling, not a Sp. Atk buff.
  if (passive.id === 16014401 || /^Brainpower$/i.test(passive.name)) {
    if (!passive.childIds.length && /^The more the user['\u2019]s Sp\. Atk is raised, the more it powers up its sync move\.$/i.test(passive.description.trim())) {
      return [{ kind: 'stat-rank-scaled-damage-boost', scope: 'sync', subject: 'user', stat: 'specialAttack',
        direction: 'raised', multipliers: [0, 0.17, 0.33, 0.5, 0.67, 0.84, 1] }];
    }
    return [{ kind: 'unsupported', sourceId: String(passive.id), reason: `Passive semantics not fully decoded: ${passive.name}` }];
  }
  // Only the verified Haymaker family; never drop child effects or extra clauses.
  if (passive.id === 16010601 || /^Haymaker$/i.test(passive.name)) {
    if (!passive.childIds.length && /^The more the user['\u2019]s Attack is raised, the more it powers up the user['\u2019]s sync move\.$/i.test(passive.description.trim())) {
      return [{ kind: 'stat-rank-scaled-damage-boost', scope: 'sync', subject: 'user', stat: 'attack',
        direction: 'raised', multipliers: [0, 0.17, 0.33, 0.5, 0.67, 0.84, 1] }];
    }
    return [{ kind: 'unsupported', sourceId: String(passive.id), reason: `Passive semantics not fully decoded: ${passive.name}` }];
  }
  // Entry critical-rate boosts must account for the entire description.
  if (/Raises the critical-hit rate/i.test(passive.description)) {
    const match = passive.description.trim().match(/^Raises the critical-hit rate of all allied sync pairs by (one|two|three|[1-3]) stat ranks? when the user enters a battle\.$/i);
    if (match && !passive.childIds.length) {
      const ranks = Number(match[1]) || ({ one: 1, two: 2, three: 3 }[match[1]!.toLowerCase()] ?? 0);
      return [{ kind: 'entry-team-stat', stat: 'criticalRate', ranks }];
    }
    return [{ kind: 'unsupported', sourceId: String(passive.id), reason: `Passive semantics not fully decoded: ${passive.name}` }];
  }
  if (/Removes.*(?:confused|flinching|trapped).*conditions/i.test(passive.description)) {
    if (!passive.childIds.length && /^Removes the confused, flinching, and trapped conditions from the user the first time they are inflicted each battle\.$/i.test(passive.description.trim())) {
      return [{ kind: 'interference-cleanse', trigger: 'interference-inflicted', target: 'self', scope: 'confused-flinching-trapped', usesPerBattle: 1 }];
    }
    return [{ kind: 'unsupported', sourceId: String(passive.id), reason: `Passive semantics not fully decoded: ${passive.name}` }];
  }
  if (!passive.childIds.length && /^Prevents the user from becoming confused\.$/i.test(passive.description.trim())) {
    return [{ kind: 'confusion-immunity', target: 'self' }];
  }
  if (!passive.childIds.length && /^Prevents the user from getting poisoned or badly poisoned\.$/i.test(passive.description.trim())) {
    return [{ kind: 'status-immunity', target: 'self', scope: 'poison-and-bad-poison' }];
  }
  if (/flinch/i.test(passive.description)) {
    if (!passive.childIds.length && /^Prevents the user from flinching\.$/i.test(passive.description.trim())) {
      return [{ kind: 'flinch-immunity', target: 'self' }];
    }
    return [{ kind: 'unsupported', sourceId: String(passive.id), reason: `Passive semantics not fully decoded: ${passive.name}` }];
  }
  if (/Removes all status conditions/i.test(passive.description)) {
    if (!passive.childIds.length && /^Removes all status conditions from the user the first time it is inflicted by any status condition each battle\.$/i.test(passive.description.trim())) {
      return [{ kind: 'status-cleanse', trigger: 'status-inflicted', target: 'self', scope: 'all-status-conditions', usesPerBattle: 1 }];
    }
    return [{ kind: 'unsupported', sourceId: String(passive.id), reason: `Passive semantics not fully decoded: ${passive.name}` }];
  }
  const mpRefresh = decodeMpRefresh(passive);
  if (mpRefresh) return mpRefresh;
  if (/restoring .*MP/i.test(passive.description)) return [{ kind: 'unsupported', sourceId: String(passive.id), reason: `Passive semantics not fully decoded: ${passive.name}` }];
  const refresh = decodeMoveGaugeRefresh(passive);
  if (refresh) return refresh;
  // Do not let another partial decoder discard clauses in a refresh skill.
  if (/charging .*move gauge/i.test(passive.description)) return [{ kind: 'unsupported', sourceId: String(passive.id), reason: `Passive semantics not fully decoded: ${passive.name}` }];
  const entryZone = passive.description.trim().match(/^Turns the field of play[\u2019']s zone into a (Fairy|Dragon|Normal) Zone the first time the user enters a battle each battle\. \(A \1 Zone powers up \1-type attacks\.\)$/i);
  if (!passive.childIds.length && entryZone) return [{
    kind: 'entry-field', field: { kind: 'zone', id: /^Dragon$/i.test(entryZone[1]!) ? 'Dragon Zone' : /^Normal$/i.test(entryZone[1]!) ? 'Normal Zone' : 'Fairy Zone' }, extensionSeconds: 0,
  }];
  // Move Gauge Acceleration readies Lacey's Love Dazzling Gleam and carries sync move boosts, so the two ways to have it early count.
  const gaugeAcceleration = passive.description.trim().match(/^Applies the Move Gauge Acceleration effect to the allied field of play the first time the user(?: (enters a battle)|[\u2019']s sync move is used) each battle\.$/i);
  if (!passive.childIds.length && gaugeAcceleration) return [gaugeAcceleration[1]
    ? { kind: 'entry-field', field: { kind: 'effect', id: 'Move Gauge Acceleration' }, extensionSeconds: 0 }
    : { kind: 'first-sync-field', field: { kind: 'effect', id: 'Move Gauge Acceleration' }, usesPerBattle: 1 }];
  // A near match or compound must not fall through to a partial clause decoder.
  if (/Turns the field of play[\u2019']s zone into a (Fairy|Normal) Zone/i.test(passive.description)) return [{
    kind: 'unsupported', sourceId: String(passive.id), reason: `Passive semantics not fully decoded: ${passive.name}`,
  }];
  const dragonSyncExtensionRank = /^1st S-Move: Dragon Zone & Extension (\d+)$/i.exec(passive.name);
  const dragonSyncExtension = /^Turns the field of play[\u2019']s zone into a Dragon Zone the first time the user[\u2019']s sync move is used each battle\. \(A Dragon Zone powers up Dragon-type attacks\.\) Extends the duration of the Dragon Zone when the zone turns into a Dragon Zone while the user is on the field\.$/i.test(passive.description);
  if (dragonSyncExtension && dragonSyncExtensionRank && !passive.childIds.length) return [
    { kind: 'first-sync-field', field: { kind: 'zone', id: 'Dragon Zone' }, usesPerBattle: 1 },
    { kind: 'field-duration-extension', field: 'Dragon Zone', seconds: Number(dragonSyncExtensionRank[1]) * 10 },
  ];
  // Reject incomplete compound skills before a generic decoder can drop a clause.
  if (/^1st S-Move: Dragon Zone/i.test(passive.name)
    || /Turns the field of play[\u2019']s zone into a Dragon Zone.*sync move/i.test(passive.description)) return [{
    kind: 'unsupported', sourceId: String(passive.id), reason: `Passive semantics not fully decoded: ${passive.name}`,
  }];
  const firstSyncZone = /^Turns the field of play[\u2019']s zone into a (Rock|Poison) Zone the first time the user[\u2019']s sync move is used each battle\. \(A \1 Zone powers up \1-type attacks\.\)$/i.exec(passive.description);
  const maxMoveDarkZone = /^Turns the field of play[\u2019']s zone into a Dark Zone after using the user[\u2019']s max move\. \(A Dark Zone powers up Dark-type attacks\.\)$/i.test(passive.description.trim());
  if (maxMoveDarkZone && passive.childIds.length === 0) return [{
    kind: 'max-move-field', field: { kind: 'zone', id: 'Dark Zone' },
  }];
  if (/^Max Move: Dark Zone$/i.test(passive.name) || /Dark Zone after using/i.test(passive.description)) return [{
    kind: 'unsupported', sourceId: String(passive.id), reason: `Passive semantics not fully decoded: ${passive.name}`,
  }];
  if (firstSyncZone && passive.childIds.length === 0) return [{
    kind: 'first-sync-field', field: { kind: 'zone', id: /^Poison$/i.test(firstSyncZone[1]!) ? 'Poison Zone' : 'Rock Zone' }, usesPerBattle: 1,
  }];
  const firstAttackExFlyingZone = /^Turns the field of play[\u2019']s zone into an EX Flying Zone the first time the user[\u2019']s attack move is successful each battle\. \(An EX Flying Zone powers up Flying-type attacks\.\)$/i.test(passive.description);
  if (firstAttackExFlyingZone && passive.childIds.length === 0) return [{
    kind: 'first-attack-field', field: { kind: 'zone', id: 'Flying Zone', variant: 'ex' }, usesPerBattle: 1,
  }];
  if (/Turns the field of play[\u2019']s zone into an EX Flying Zone/i.test(passive.description)) return [{
    kind: 'unsupported', sourceId: String(passive.id), reason: `Passive semantics not fully decoded: ${passive.name}`,
  }];
  const firstAttackFlyingZone = /^Turns the field of play[\u2019']s zone into a Flying Zone the first time the user[\u2019']s attack move is successful each battle\. \(A Flying Zone powers up Flying-type attacks\.\)$/i.test(passive.description);
  if (firstAttackFlyingZone && passive.childIds.length === 0) return [{
    kind: 'first-attack-field', field: { kind: 'zone', id: 'Flying Zone' }, usesPerBattle: 1,
  }];
  if (/Turns the field of play[\u2019']s zone into a Flying Zone/i.test(passive.description)) return [{
    kind: 'unsupported', sourceId: String(passive.id), reason: `Passive semantics not fully decoded: ${passive.name}`,
  }];
  const firstAttackZone = passive.description.match(/^Turns the field of play[\u2019']s zone into a (Dragon Zone) the first time the user[\u2019']s attack move is successful each battle\. \(A Dragon Zone powers up Dragon-type attacks\.\)$/i);
  if (firstAttackZone && passive.childIds.length === 0) return [{
    kind: 'first-attack-field', field: { kind: 'zone', id: 'Dragon Zone' }, usesPerBattle: 1,
  }];
  if (/Turns the field of play[\u2019']s zone into a Dragon Zone/i.test(passive.description)) return [{
    kind: 'unsupported', sourceId: String(passive.id), reason: `Passive semantics not fully decoded: ${passive.name}`,
  }];
  const superPowered = passive.name.match(/^Super Powered (\d+)$/i);
  if (superPowered) return [{ kind: 'damage-boost', scope: 'move-and-sync', additive: Number(superPowered[1]) / 10,
    condition: { kind: 'super-effective' } }];
  const entrySyncNext = passive.description.match(/Increases the user.s Sync Move\s*[^N]*Next effect by (\w+) ranks? the first time it enters a battle/i);
  const entryTypeRebuff = passive.description.match(/Raises the user.s (\w+) Type Rebuff by (\w+) ranks? the first time it enters a battle/i);
  if (entrySyncNext || entryTypeRebuff) {
    const values: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };
    const number = (value: string): number => Number(value) || values[value.toLowerCase()] || 0;
    const typeIds: Record<string, number> = { Normal: 1, Fire: 2, Water: 3, Electric: 4, Grass: 5, Ice: 6,
      Fighting: 7, Poison: 8, Ground: 9, Flying: 10, Psychic: 11, Bug: 12, Rock: 13, Ghost: 14,
      Dragon: 15, Dark: 16, Steel: 17, Fairy: 18 };
    return [
      ...(entrySyncNext ? [{ kind: 'entry-next' as const, next: 'sync' as const, ranks: number(entrySyncNext[1]!) }] : []),
      ...(entryTypeRebuff ? [{ kind: 'entry-type-rebuff' as const, typeId: typeIds[entryTypeRebuff[1]!] ?? 0,
        ranks: number(entryTypeRebuff[2]!) }] : []),
    ];
  }
  const pepRally = passive.description.match(/Raises the Speed of all allied sync pairs by (\w+) stat ranks? when the user.s move is successful/i);
  if (pepRally) {
    const values: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };
    return [{ kind: 'move-success-team-stat', stat: 'speed', ranks: Number(pepRally[1]) || values[pepRally[1]!.toLowerCase()] || 0 }];
  }
  const teamOffenseEntry = passive.description.trim().match(/^Raises the Attack and Sp\. Atk of all allied sync pairs by (one|two|three|four|five|six|[1-6]) stat ranks? when the user enters a battle\.$/i);
  if (teamOffenseEntry) {
    const values: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };
    const ranks = Number(teamOffenseEntry[1]) || values[teamOffenseEntry[1]!.toLowerCase()]!;
    return [
      { kind: 'entry-team-stat', stat: 'attack', ranks },
      { kind: 'entry-team-stat', stat: 'specialAttack', ranks },
    ];
  }
  // From here to the countdowns, a passive that says anything more than what is read stays unsupported until a spec covers it. Compounds: their children do.
  const partly = (...read: RegExp[]): TypedMechanic[] | null => !passive.childIds.length && /[a-z]/i.test(read.reduce((rest, sentence) => rest.replace(sentence, ''),
    passive.description.replace(/\(A \w+ Zone powers up [\w-]+ attacks\.\)/g, '')))
    ? [{ kind: 'unsupported', sourceId: String(passive.id), reason: `Passive semantics not fully decoded: ${passive.name}` }] : null;
  const teamSpeedyEntry = passive.description.match(/Raises the Speed of all allied sync pairs by (\w+) stat ranks? when the user enters a battle/i);
  if (teamSpeedyEntry) {
    const rest = partly(/Raises the Speed of all allied sync pairs by \w+ stat ranks? when the user enters a battle\./i);
    if (rest) return rest;
    const values: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };
    return [{ kind: 'entry-team-stat', stat: 'speed', ranks: Number(teamSpeedyEntry[1]) || values[teamSpeedyEntry[1]!.toLowerCase()] || 0 }];
  }
  const entryField = passive.description.match(/Applies (.+?) to the allied field of play the first time the user enters a battle/i);
  if (entryField) {
    const field = entryField[1]!.trim();
    const rest = partly(/Applies [^.]+? to the allied field of play the first time the user enters a battle each battle\./i, /Extends the duration of [^.]+\./i);
    // "the Physical Damage Reduction effect [and the Special Damage Reduction effect]": some moves' power depends on them.
    const reductions = [...field.matchAll(/the ((?:Physical|Special) Damage Reduction) effect/gi)].map((match) => match[1] as 'Physical Damage Reduction' | 'Special Damage Reduction');
    if (!rest && reductions.length && !/[a-z]/i.test(field.replace(/the (?:Physical|Special) Damage Reduction effect| and /gi, ''))) return reductions.map((id) => (
      { kind: 'entry-field', field: { kind: 'effect', id }, extensionSeconds: Number(passive.name.match(/Extension (\d+)/i)?.[1] ?? 0) * 10 }));
    if (rest || / and |effect$/i.test(field)) return rest ?? [{ kind: 'unsupported', sourceId: String(passive.id), reason: `Passive semantics not fully decoded: ${passive.name}` }];
    const extensionRank = Number(passive.name.match(/Extension (\d+)/i)?.[1] ?? 0);
    const kind = /Circle \(/i.test(field) ? 'circle' as const
      : /Terrain$/i.test(field) ? 'terrain' as const
      : /Zone$/i.test(field) ? 'zone' as const : 'weather' as const;
    return [{ kind: 'entry-field', field: { kind, id: field }, extensionSeconds: extensionRank * 10 }];
  }
  const extensionRank = Number(passive.name.match(/Extension (\d+)/i)?.[1] ?? 0);
  const extendedFields = [...passive.description.matchAll(/Extends the duration of (?:the )?(.+?) when (?:the )?(?:terrain|zone|weather)/gi)]
    .map((match) => match[1]!.trim());
  if (extensionRank && extendedFields.length) {
    const rest = partly(/Extends the duration of (?:the )?[^.]+? when (?:the )?(?:terrain|zone|weather)[^.]*\./gi);
    if (rest) return rest;
    return extendedFields.map((field) => ({ kind: 'field-duration-extension' as const, field, seconds: extensionRank * 10 }));
  }
  const teamScalingAll = passive.description.match(
    /Powers up the moves and sync moves of all allied sync pairs by (\d+)%[\s\S]*?with the (\w+) theme[\s\S]*?Each additional sync pair powers up moves and sync moves by (\d+)%[\s\S]*?maximum power-up is (\d+)%/i,
  );
  if (teamScalingAll) {
    const decoded: TypedMechanic[] = [{
    kind: 'team-scaled-damage-boost', scope: 'move-and-sync', theme: teamScalingAll[2]!,
    base: Number(teamScalingAll[1]) / 100, perAdditionalPair: Number(teamScalingAll[3]) / 100,
    maximum: Number(teamScalingAll[4]) / 100,
    }];
    if (/successful hits with the user[’']s following attacks become critical hits:[\s\S]*Pok(?:é|Ã©|e)mon[’']s moves or sync move/i.test(passive.description)) {
      decoded.push({ kind: 'guaranteed-critical', scope: 'move-and-sync' });
    }
    return decoded;
  }
  const teamScaling = passive.description.match(
    /Powers up the (?:(physical|special) attack )?moves of all allied sync pairs by (\d+)%[\s\S]*?with the (\w+) theme[\s\S]*?Each additional sync pair powers up moves by (\d+)%[\s\S]*?maximum power-up is (\d+)%/i,
  );
  if (teamScaling) return [{
    kind: 'team-scaled-damage-boost', scope: 'move', ...(teamScaling[1] ? { category: teamScaling[1].toLowerCase() as 'physical' | 'special' } : {}),
    theme: teamScaling[3]!, base: Number(teamScaling[2]) / 100, perAdditionalPair: Number(teamScaling[4]) / 100, maximum: Number(teamScaling[5]) / 100,
  }];

  const countdownScaling = passive.description.match(/Reduces the user.s sync move countdown by (\w+)[\s\S]*?with the (\w+) theme[\s\S]*?Each additional sync pair increases the reduction by (\w+)[\s\S]*?maximum reduction is (\w+)/i);
  if (countdownScaling) {
    const values: Record<string, number> = { one: 1, two: 2, three: 3 };
    const number = (value: string): number => Number(value) || values[value.toLowerCase()] || 0;
    return [{ kind: 'team-scaled-countdown-reduction', trigger: 'entry', theme: countdownScaling[2]!,
      base: number(countdownScaling[1]!), perAdditionalPair: number(countdownScaling[3]!), maximum: number(countdownScaling[4]!), stackingKey: passive.name }];
  }

  const countdownNumber = (value: string): number => Number(value)
    || ({ one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, nine: 9 }[value.toLowerCase()] ?? 0);
  const firstSyncCountdown = passive.description.match(/Reduces the sync move countdown by (\w+) the first time the user.s sync move is used/i);
  if (firstSyncCountdown) return partly(/Reduces the sync move countdown by \w+ the first time the user.s sync move is used each battle\./i) ?? [{ kind: 'countdown-reduction', trigger: 'first-sync',
    ranks: countdownNumber(firstSyncCountdown[1]!), sourceName: passive.name }];
  const entryCountdown = passive.description.match(/Reduces the user.s sync move countdown by (\w+) the first time it enters a battle/i);
  if (entryCountdown) return partly(/Reduces the user.s sync move countdown by \w+ the first time it enters a battle each battle\./i) ?? [{ kind: 'countdown-reduction', trigger: 'entry',
    ranks: countdownNumber(entryCountdown[1]!), sourceName: passive.name }];

  const fieldNext = passive.description.match(/Increases the (Physical|Special|Sync) Moves?\s*↑ Next effect of all allied sync pairs by (\w+) rank when the user applies (.+?) to the allied field/i);
  if (fieldNext) {
    const values: Record<string, number> = { one: 1, two: 2, three: 3 };
    return [{ kind: 'field-triggered-next', field: fieldNext[3]!, next: fieldNext[1]!.toLowerCase() as 'physical' | 'special' | 'sync',
      ranks: Number(fieldNext[2]) || values[fieldNext[2]!.toLowerCase()] || 0, target: 'all-allies' }];
  }

  if (/move targeting an allied sync pair[\s\S]*applies the Supereffective\s*↑ Next effect/i.test(passive.description)) {
    const chance = Number(passive.name.match(/(\d+)$/)?.[1] ?? 9);
    return [{ kind: 'ally-targeted-super-effective-next', chance: chance >= 9 ? 1 : (chance + 1) / 10 }];
  }

  const allyHitNext = passive.description.match(/Increases the user.s Physical Moves\s*↑ Next effect by (\w+) rank when an ally.s attack move is successful[\s\S]*?Increases the user.s Sync Move\s*↑ Next effect by (\w+) ranks?/i);
  if (allyHitNext) {
    const values: Record<string, number> = { one: 1, two: 2, three: 3 };
    const number = (value: string): number => Number(value) || values[value.toLowerCase()] || 0;
    return [{ kind: 'ally-attack-next', physical: number(allyHitNext[1]!), special: 0, sync: number(allyHitNext[2]!) }];
  }

  if (/Restores one MP of the user.s buddy move after your team.s sync pair uses their sync move/i.test(passive.description)
    && /Grassy Terrain/i.test(passive.description)) {
    return [{ kind: 'team-sync-follow-up', restoreMoveName: 'Lush Ivy Cudgel', consumeMoveName: 'Grassy Terrain', countdown: 3,
      field: { kind: 'terrain', id: 'Grassy Terrain' }, selfPhysicalNext: 0, selfSpecialNext: 0, selfSyncNext: 0,
      teamPhysicalNext: 0, teamSpecialNext: 0, teamSyncNext: 0 }];
  }

  const circleAfterSync = passive.description.match(/Reduces the MP for the user.s (.+?) by one[\s\S]*?after your team.s sync pair uses their sync move:[\s\S]*?Applies (.+? Circle \([^)]+\))[\s\S]*?user.s Special Moves\s*↑ Next effect by (\w+) ranks?[\s\S]*?Special Moves\s*↑ Next effect of all allied sync pairs by (\w+) rank/i);
  if (circleAfterSync) {
    const values: Record<string, number> = { one: 1, two: 2, three: 3 };
    const number = (value: string): number => Number(value) || values[value.toLowerCase()] || 0;
    return [{ kind: 'team-sync-follow-up', consumeMoveName: circleAfterSync[1]!, countdown: 0,
      field: { kind: 'circle', id: circleAfterSync[2]! }, selfPhysicalNext: 0, selfSpecialNext: number(circleAfterSync[3]!), selfSyncNext: 0,
      teamPhysicalNext: 0, teamSpecialNext: number(circleAfterSync[4]!), teamSyncNext: 0 }];
  }

  const circleReduction = passive.description.match(/Applies the Physical Damage Reduction effect and the Special Damage Reduction effect[\s\S]*?when the user applies (.+? Circle \([^)]+\))/i);
  if (circleReduction) return [{ kind: 'circle-applies-damage-reduction', circle: circleReduction[1]!, physical: true, special: true }];

  const rebuff = passive.description.match(/Raises the (\w+) Type Rebuff of all allied sync pairs by one rank[\s\S]*?Lowers the \1 Type Rebuff of all opposing sync pairs by one rank/i);
  if (rebuff) return [
    { kind: 'type-rebuff-change', target: 'allies', type: rebuff[1]!, ranks: 1, trigger: 'entry' },
    { kind: 'type-rebuff-change', target: 'opponents', type: rebuff[1]!, ranks: -1, trigger: 'entry' },
  ];

  if (/successful hits with the user[’']s following attacks become critical hits:[\s\S]*Pokémon[’']s moves or sync move/i.test(passive.description)) {
    return [{ kind: 'guaranteed-critical', scope: 'move-and-sync' }];
  }

  const criticalStrike = passive.name.match(/^Critical Strike (\d+)$/i);
  if (criticalStrike) return [{
    kind: 'damage-boost', scope: 'all', additive: Number(criticalStrike[1]) / 10,
    condition: { kind: 'critical-hit' },
  }];

  const weatheredWarrior = passive.name.match(/^Weathered Warrior (\d+)$/i);
  if (weatheredWarrior) return [{
    kind: 'damage-boost', scope: 'move-and-sync', additive: Number(weatheredWarrior[1]) / 10,
    condition: { kind: 'weather', weather: 'any' },
  }];

  const directPercent = passive.description.match(/Powers up (?:the user's |)moves by (\d+)%/i);
  if (directPercent) return [{
    kind: 'damage-boost', scope: 'move', additive: Number(directPercent[1]) / 100,
    condition: { kind: 'always' },
  }];

  return [{ kind: 'unsupported', sourceId: String(passive.id), reason: `Passive semantics not decoded: ${passive.name}` }];
}

/** Sourced coefficients: calculator 99046701 (+2 additive sync power),
 * resolveEnvMultipliers (Break x1.5); user-confirmed two opponent moves,
 * refresh, failed status activation, and Circle DR 2's additive 20%.
 * Reference: https://pomatools.site/assets/index-C82dByet.js
 * SHA-256 56164f197596213c524f64987b4ed220196bc7f802d60c22a9f14cb7d3b63c54.
 */
function decodeDragonResourcePassive(passive: ResolvedPassiveText): TypedMechanic[] | null {
  const text = passive.description.trim();
  const unsupported = (): TypedMechanic[] => [{ kind: 'unsupported', sourceId: String(passive.id), reason: `Unverified or compound field/resource passive: ${passive.name}` }];
  if (passive.id === 19065401 || /Special Break & Dragon Zone/i.test(passive.name)) {
    if (!passive.childIds.length && /^Applies the Special Move Break effect to the target the first time the user['\u2019]s Pok\u00e9mon uses a status move targeting the opponent each battle\. Turns the field of play['\u2019]s zone into a Dragon Zone the first time the user['\u2019]s Pok\u00e9mon uses a status move targeting the opponent each battle\. \(A Dragon Zone powers up Dragon-type attacks\.\)$/.test(text)) {
      return [{ kind: 'first-status-opponent-effects', usesPerBattle: 1, field: { kind: 'zone', id: 'Dragon Zone' }, break: { category: 'special', multiplier: 1.5, opponentMoves: 2 } }];
    }
    return unsupported();
  }
  if (passive.id === 99046701 || /^Shared Positivity$/i.test(passive.name)) {
    if (!passive.childIds.length && /^Reduces the MP for the user['\u2019]s Lum Berry by one and powers up its sync move when it uses its sync move\.$/.test(text))
      return [{ kind: 'sync-mp-power', moveName: 'Lum Berry', amount: 1, additive: 2 }];
    return unsupported();
  }
  // Same calculator model (LogicType.Berry, +2 additive sync power), read 2026-12-23 from index-D73CEXkh.js. The healing is ignored.
  if (passive.id === 99053401 || /^Big Attack Snack$/i.test(passive.name)) {
    if (!passive.childIds.length && /^Reduces the MP for the user['\u2019]s Sitrus Berry by one and grants all of the following effects when it uses its sync move: Powers up the user['\u2019]s sync move\. Restores the user['\u2019]s HP by approximately 30% of its maximum HP\.$/.test(text))
      return [{ kind: 'sync-mp-power', moveName: 'Sitrus Berry', amount: 1, additive: 2 }];
    return unsupported();
  }
  if (passive.id === 13022402 || /^Circle: Attack Move DR\b/i.test(passive.name)) {
    // Other ranks require their own coefficient evidence.
    if (passive.id === 13022402 && passive.name === 'Circle: Attack Move DR 2' && !passive.childIds.length
      && /^Reduces damage when the user is hit by an attack move while a circle applies to the allied field of play\.$/.test(text))
      return [{ kind: 'incoming-damage-reduction', scope: 'move', additive: 0.2, condition: { kind: 'allied-circle-active' }, target: 'self' }];
    return unsupported();
  }
  const debut = text.match(/^Turns the field of play['\u2019]s zone into an EX (Dragon) Zone the first time the user enters a battle each battle\. \(An EX \1 Zone powers up \1-type attacks\.\)$/);
  if (debut && !passive.childIds.length) return [{ kind: 'entry-field', field: { kind: 'zone', id: `${debut[1]} Zone`, variant: 'ex' }, extensionSeconds: 0 }];
  if (passive.id === 19070401 || /^Debut: EX Dragon Zone$/i.test(passive.name)) return unsupported();
  const success = text.match(/^Turns the field of play['\u2019]s zone into a (Dragon) Zone when the user['\u2019]s move is successful\. \(A \1 Zone powers up \1-type attacks\.\)$/);
  if (success && !passive.childIds.length) return [{ kind: 'move-success-field', field: { kind: 'zone', id: `${success[1]} Zone` } }];
  if (passive.id === 19071901 || /^Move: Dragon Zone$/i.test(passive.name)) return unsupported();
  return null;
}

/** Match every clause; names/ranks alone never establish chance or triggers. */
export function decodeAttackAndExhaustionPassive(passive: ResolvedPassiveText): TypedMechanic[] | null {
  if (passive.childIds.length) return null;
  const text = passive.description.trim();
  const numbers: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9 };
  const count = (s: string) => numbers[s.toLowerCase()] ?? Number(s);
  const lowered = text.match(/^Lowers the target['\u2019]s (Attack|Defense|Sp\. Def) by (one|two|three|four|five|six|[1-6]) stat ranks? when the user['\u2019]s attack move (?:against it is successful|is successful against a paralyzed opponent)\.$/i);
  if (lowered) return [{ kind: 'attack-success-target-stat', stat: /^Sp\. Def$/i.test(lowered[1]!) ? 'specialDefense' : lowered[1]!.toLowerCase() as 'attack' | 'defense',
    ranks: -count(lowered[2]!), condition: /paralyzed opponent/i.test(text) ? { kind: 'target-status', status: 'paralyzed' } : { kind: 'always' } }];
  const countdown = text.match(/^Reduces the user['\u2019]s sync move countdown by (one|two|three|four|five|six|seven|eight|nine|[1-9]) the first time its Pok[\u00e9e]mon uses a status move each battle\.$/i);
  if (countdown) return [{ kind: 'first-status-move-countdown', ranks: count(countdown[1]!), usesPerBattle: 1 }];
  const berry = text.match(/^Restores (one|two|three|four|five|six|[1-6]) MP of the user['\u2019]s moves that have the Berry effect tag the first time the remaining MP for its moves that have the Berry effect tag is zero each battle\.$/i);
  if (berry) return [{ kind: 'first-mp-exhaustion', amount: count(berry[1]!), selector: { kind: 'tag', tag: 'Berry' }, usesPerBattle: 1 }];
  const named = text.match(/^Restores (one|two|three|four|five|six|[1-6]) MP of the user['\u2019]s (Paldea Analysis|Sinnoh Solidarity) the first time the remaining MP for that move is zero each battle\.$/i);
  if (named) return [{ kind: 'first-mp-exhaustion', amount: count(named[1]!), selector: { kind: 'move-name', name: named[2]! }, usesPerBattle: 1 }];
  return null;
}
