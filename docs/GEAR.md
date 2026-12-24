# Gear and skill gear

How Pokémon Masters EX gear works, what the datamine gives us, and how a team's gear set becomes what the damage engine uses: flat stat bonuses plus move / sync damage effects that are checked on every action (see "How it's computed"). The machine-readable snapshot is `data/gear/gear-catalog.json` (schema `battleplanner.gear-catalog.v1`, game version 2.75.0).

Source tags used below:

- **[DM]**: brybry datamine JSON under `https://pokemon.brybry.ch/masters/` (exact files are listed in the catalog's `sources`, with SHA-256 hashes). This is the source of truth.
- **[BB]**: brybry's skill-gear page logic, `https://pokemon.brybry.ch/masters/js/skill-gears.js` (how the site interprets the protos).
- **[PB-G]**: Pokébip, type gear: https://www.pokebip.com/page/jeux-video/pokemon-masters/equipement-et-ameliorations
- **[PB-S]**: Pokébip, skill gear: https://www.pokebip.com/page/jeux-video/pokemon-masters/equipement-de-talent
- **[SE-G]** / **[SE-S]**: Serebii, https://serebii.net/pokemonmasters/gear.shtml and https://serebii.net/pokemonmasters/skillgears.shtml
- **[PT]**: PoMaTools client bundle (https://pomatools.site), black-box behavior only.

Bulbapedia blocks automated fetches and was not used.

## Two kinds of gear, three slots

The game calls gear "deck items" (`DeckItem`) and skill gear "skill deck items" (`SkillDeckItem*`) [DM]. Both use the same three slots [DM `DeckItem.equipmentSlot`]:

| Slot | `equipmentSlot` | Type gear main stat |
|---|---|---|
| Bandana | 1 | Sp. Atk |
| Bracelet | 2 | Attack |
| Pin | 3 | HP |

- Gear belongs to the **team**, not to a single pair. The item text is "Equip to enhance your team." [DM `deck_item_description_en` 8100]. Pokébip says a team gets one Bracelet, one Bandana and one Pin, and every matching pair in the team benefits [PB-S]. (Question 3 asks you to confirm this for type gear.)
- In each slot the team uses **either** type gear **or** skill gear, never both. Their effects do not combine [PB-S].
- The three skill gear base items are `810007010000` Skill Bracelet, `810007020000` Skill Bandanna and `810007030000` Skill Pin (`DeckItem.u10 = 1`) [DM].

## Type gear

There are 164 items [DM `DeckItem`]:

- 1★, 2★ and 3★ of each slot for each of the 18 types (162 items).
- Team Aqua Pin (Water) and Team Magma Pin (Ground), both 2★.

`DeckItem.Type` uses BattlePlanner's type ids (1 Normal … 18 Fairy). Each item has a main parameter (`deckItemParamId`), and 3★ items and the Team pins also have a second one (`u9`) [DM].

### Values by level

These are the values from [DM `DeckItemParam`]. The datamine only stores levels 1, 3, 6, 9, 12 and 15.

| Param | Used by | Stat | Lv1 | Lv3 | Lv6 | Lv9 | Lv12 | Lv15 |
|---|---|---|---|---|---|---|---|---|
| 1 | 1★ Pin | HP | 11 | 13 | 16 | 19 | 22 | 25 |
| 2 | 1★ Bracelet | Atk | 6 | 8 | 11 | 14 | 17 | 20 |
| 4 | 1★ Bandana | Sp. Atk | 6 | 8 | 11 | 14 | 17 | 20 |
| 101 | 2★ Pin | HP | 22 | 26 | 32 | 38 | 44 | 50 |
| 102 | 2★ Bracelet | Atk | 12 | 16 | 22 | 28 | 34 | 40 |
| 104 | 2★ Bandana | Sp. Atk | 12 | 16 | 22 | 28 | 34 | 40 |
| 106 | Team Aqua/Magma Pin | HP | 16 | 18 | 21 | 24 | 27 | 30 |
| 107 | Team Aqua/Magma Pin (2nd) | Speed | 6 | 8 | 11 | 14 | 17 | 20 |
| 201 | 3★ Pin | HP | 42 | 48 | 54 | 60 | 66 | 70 |
| 202 | 3★ Bracelet | Atk | 32 | 38 | 44 | 50 | 56 | 60 |
| 203 | 3★ Bracelet (2nd) | Def | 6 | 9 | 12 | 15 | 18 | 20 |
| 204 | 3★ Bandana | Sp. Atk | 32 | 38 | 44 | 50 | 56 | 60 |
| 205 | 3★ Bandana (2nd) | Sp. Def | 6 | 9 | 12 | 15 | 18 | 20 |
| 206 | 3★ Pin (2nd) | Speed | 6 | 9 | 12 | 15 | 18 | 20 |

Params 3 and 5 (Def and Sp. Def at 1★ values) and 103 and 105 (Def and Sp. Def at 2★ values) also exist, but no current item uses them [DM].

- **Levels:**
  - The level cap rises in phases: 3, 6, 9, 12, 15, with 4 cap raises at every rarity [DM `DeckItemConfig` `lv_limit_phase.*`].
  - Each raise uses a duplicate of the same item, so 5 copies reach level 15 [PB-G].
  - Coin and material costs per level are in [DM `DeckItemLvUp`] and are not in the catalog.
- **Intermediate levels are unknown:**
  - The datamine has no value for levels 2, 4, 5, 7, 8, 10, 11, 13 or 14.
  - The 1★ and 2★ tables are linear: +1 and +2 a level, matching [PB-G] and [SE-G].
  - The 3★ table is not linear (+3 a level up to Lv3, +2 up to Lv12, then +4 over three levels), so 3★ values between breakpoints cannot be derived. Only level 15 is modelled (confirmed rule 7).
- **Disagreement on 3★:**
  - [PB-G] and [SE-G] give 3★ as "+3 a level", with maximums of Atk/Sp. Atk 74 and HP 84.
  - The datamine gives 60 and 70 at Lv15.
  - The guides' numbers equal base + 3 × 14, so they look extrapolated. The datamine is right: a Lv15 3★ Bracelet is +60 Atk (confirmed rule 6).
- **Type match:**
  - Pairs whose type matches the gear get 100%; others get 50% [DM `DeckItemConfig` `param.type_match_effect_rate` = 100, `param.type_mismatch_effect_rate` = 50].
  - Pokébip says the halved value is rounded down [PB-G], and Serebii also says "half the boost" [SE-G]. The rounding is not in the datamine.
- Type gear has no move or sync damage effects [DM, PB-G, SE-G].

## Skill gear

A skill gear piece starts blank. Using a **skill feather** on it rolls up to 3 **themes**, up to 3 **stats** and up to 3 **effects** [PB-S, DM]. Feathers are listed in [DM `SkillDeckItemSkillFeatherItem`] (171 items):

- 21 standard feathers: Red, Pink, Blue, Green, Purple, White and Yellow, each at 1★, 2★ and 3★.
- 150 Special Skill Feathers.

Skill gear does not level up [PB-S]. An Ever Pin / Stasis Pin can lock one result per category while you reroll [SE-S, PB-S]. That is acquisition detail and is not modelled.

### Activation

- A pair gets a piece's stats and effects only if at least one of the pair's theme team skills is among the piece's themes. Matching two or more themes does not add anything [PB-S, SE-S].
- Theme ids are `teamSkillTagId` values [DM `SkillDeckItemConditionTeamSkillTagLot`]. These are the same ids as `teamSkills[].themeId` in `data/normalized/structured-pairs.json`, so matching is by id.
- Skill gear has no type and no type-mismatch rule [DM `DeckItem` skill items: `Type` 0].
- Standard feathers draw from 35 themes [DM set `101`]: 18 types (2001xxxx), 9 regions (2002xxxx; Paldea `20020009` was added under schedule `6020_Paldea_FOREVER`) and 8 trainer groups (2003xxxx). [SE-S] still lists 34.

### How many slots

The numbers of themes, stats and effects come from [DM `SkillDeckItemNumLot`], with equal weights:

| Lot | Count |
|---|---|
| 101 | 1, 2 or 3 |
| 201 | 2 or 3 |
| 202 | always 2 |
| 301 | always 3 |

| Feather | Themes | Stats | Effects |
|---|---|---|---|
| Standard 1★ | lot 101 | lot 101 | lot 101 |
| Standard 2★ | lot 201 | lot 201 | lot 201 |
| Standard 3★ | lot 301 | lot 301 | lot 301 |
| Special | 3, fixed | 2, fixed (lot 202) | 3, fixed |

Pokébip describes the roll differently: each slot has a 1-in-3 chance, with one forced if all are empty [PB-S]. That only affects odds, not values.

### Stats

A rolled stat is the raw value times the coefficient, which is 5 for every stat [DM `SkillDeckItemLotParamCoefficient`; BB multiplies the same way]. Standard feathers use pool `101` and special feathers use pool `301` [DM `SkillDeckItemParamLot`].

| Slot | Stat | Standard (pool 101) | Special (pool 301) |
|---|---|---|---|
| Bracelet | Atk | 40–80 (raw 8–16) | 60 |
| Bracelet | Def | 10–30 | 20 |
| Bracelet | HP | 10–30 | — |
| Bandana | Sp. Atk | 40–80 | 60 |
| Bandana | Sp. Def | 10–30 | 20 |
| Bandana | HP | 10–30 | — |
| Pin | HP | 40–100 | 70 |
| Pin | Atk / Def / Sp. Atk / Sp. Def | 10–20 each | — |
| Pin | Speed | 10–30 | 20 |

- The standard ranges match [SE-S].
- Rolls land on multiples of 5 (confirmed rule 8).
- `isPriority` (true for each slot's main stat) has an unknown meaning.

### Effects

Every effect is a passive skill in [DM `SkillDeckItemEffect`], 480 ids in all. Names and descriptions are resolved from the lsd passive-skill files plus `data-slim/move-and-passive-skill-digit.json`, the same way [BB] does it.

**Id layout:** `30FFGGTT`

- `FF` is the family:
  - 01 = **move damage** ("Moves ↑")
  - 02 = **sync move damage** ("S-Moves ↑")
  - 03 = **damage reduction** (DR)
- `GG` is the condition group.
- `TT` is the percent. This was checked against the `per_N` digit for all 480 ids.

Each group has 3 tiers. The top tier has `isBest = true`.

| Family | Groups | Condition (catalog `condition`) | Percent tiers |
|---|---|---|---|
| Moves / S-Moves | 01–02 | physical / special move (`moveCategory`) | 1/2/3 |
| Moves / S-Moves | 03 | the hit is critical (`critical`) | 1/2/3 |
| Moves / S-Moves | 04–08 | target burned / frozen / paralyzed / poisoned / asleep (`target`) | 3/4/5 |
| Moves / S-Moves | 09 | target has any status condition | 2/3/4 |
| Moves / S-Moves | 10–12 | target confused / flinching / trapped | 3/4/5 |
| Moves / S-Moves | 13 | target has interference (flinch, confusion or trap) | 2/3/4 |
| Moves / S-Moves | 14 | target has a status condition or interference | 1/2/3 |
| Moves / S-Moves | 15–18 | sun / rain / hail / sandstorm (`weather`) | 2/3/4 |
| Moves / S-Moves | 19–21 | Electric / Grassy / Psychic Terrain (`terrain`) | 2/3/4 |
| Moves / S-Moves | 22–34 | a zone of type Normal, Ice, Fighting, Poison, Ground, Flying, Bug, Rock, Ghost, Dragon, Dark, Steel, Fairy (`zoneTypeId`) | 2/3/4 |
| Moves / S-Moves | 35 | any weather, terrain or zone is active | 1/2/3 |
| Moves / S-Moves | 36–53 | the move has type 1–18 (`moveTypeId`) | 1/2/3 |
| Moves / S-Moves | 54 | user is in a pinch (`user: pinch`) | 3/4/5 |
| Moves / S-Moves | 55 | user's HP is full | 3/4/5 |
| Moves / S-Moves | 56 | user has a status condition | 3/4/5 |
| DR | 01–06 | incoming move / sync / physical move / special move / physical sync / special sync | 1–3 (01–02), 2–4 (03–06) |
| DR | 07–27 | weather, terrain, zone, or any of them, for incoming moves and syncs | 3/4/5 (27: 2/3/4) |
| DR | 28–45 | incoming move of type 1–18 | 3/4/5 |
| DR | 46–48 | user in a pinch / full HP / has a status condition | 3/4/5 |

Feather effect pools are in [DM `SkillDeckItemEffectLot`]; all entries have equal weight `u4 = 1000`.

- Red draws only move-damage effects, Pink only sync, and Blue only DR. Green, Purple, White and Yellow mix the families; Yellow has all 160 groups.
- 1★ feathers include all 3 tiers of each group, 2★ the top 2, and 3★ only the top tier.
- Special feathers have exactly 3 fixed effects (`fixedSlot` 1–3) and 3 fixed themes. They are usually one move, one sync and one DR effect at mid tiers.
- [SE-S]'s per-effect odds match the datamine for Red (1/168) and Blue (1/144). Its "Purple" odds (0.21%) match Yellow's 480-entry pool rather than Purple's 243 entries.

## How it's computed

Code: `src/domain/gear.ts` (catalog types, `loadGearCatalog`, the team gear set and resolved shapes) and `src/engine/gear.ts` (pure functions). Neither has runtime imports from other modules, so GVGPlanner's Discord bot loads them with Node's type stripping.

### A team gear set

`TeamGearSet` is `{ Bandana, Bracelet, Pin }`; each slot is empty, type gear or skill gear:

- **Type gear** `{ kind: 'type', typeId }`: always the 3★ item at the catalog's max level (15). Members only pick the type; `typeId: null` means "the team's attack type", filled in when the set is resolved (`attackTypeId`, e.g. the battle's weakness type).
- **Skill gear** `{ kind: 'skill', featherId?, themeIds, stats, effectIds }`: what the member reads off the screen. `teamGearSetProblems` / `gearPieceProblems` check it against the catalog:
  - 1–3 themes, up to 3 stats and up to 3 effects; no theme or stat twice, but an effect can roll twice (seen on Ryan's bracelet, 2026-12-24);
  - each stat is in the slot's pool (the feather's pool, else the standard pool `101`, which contains every special-feather value) and is a multiple of the coefficient (5) within `min`–`max`;
  - with `featherId`, themes and effects must be in that feather's sets (a special feather's are fixed); without it, any catalog theme or effect is allowed (Yellow feathers draw all 480 effects).

### What a pair gets: `resolvePairGear(catalog, set, pair, { attackTypeId })`

For each slot:

- **Type gear:** for each param, `floor(valueAtLevel[15] × rate / 100)` with `rate` = `typeMatchRatePercent` (100) when the item's type is the pair's type, else `typeMismatchRatePercent` (50). The floor comes from [PB-G].
- **Skill gear:** if any of the piece's themes is one of the pair's base theme skills (`teamSkills[].themeId`, rule 5), the pair gets every rolled stat and every effect on the piece (matching two themes adds nothing). Otherwise it gets nothing from that piece.

The result `ResolvedPairGear` holds `attack` and `specialAttack` (the stats the engine reads), all six stats in `stats`, the move / sync damage effects with their conditions in `damageEffects`, damage-reduction effect names in `storedOnly`, and one `trace` line per slot saying what the piece is and what this pair got.

### Per action: `gearForAction(gear, state)`

The engine (`evaluateAttack`) calls it for every action when the build carries `resolvedGear`:

- `moveDamage` effects ("Moves ↑") apply to ordinary moves only, not sync or max moves (rule 4); `syncMoveDamage` effects apply to sync moves only.
- The effect's `condition` must hold for this action, as it lands:

| Condition | Holds when |
|---|---|
| `moveCategory` | the move's category (Physical / Special) |
| `moveTypeId` | the move's type after any type change |
| `critical` | the hit is critical (after guarantees and the target's critical protection) |
| `target` | the target's conditions: burned, frozen, paralyzed, poisoned / badly poisoned, asleep; confused, flinching, trapped; `anyStatus`, `interference` (flinch, confusion, trap), `statusOrInterference` |
| `weather` / `terrain` / `zoneTypeId` | that weather, terrain (Electric 4, Grassy 5, Psychic 11) or zone is active |
| `field: anyWeatherTerrainZone` | any weather, terrain or zone is active |
| `user: pinch` / `fullHp` / `statusCondition` | attacker HP ≤ 25% / 100% / the attacker has a status condition (battle state `statusConditions`, passed as `AttackState.userStatusConditions`) |

  Any other condition key never applies and says so.
- The applying percents add up (rule 3) into the engine's move or sync damage gear %: the damage formula's `gearDamageMultiplier = 1 + percent / 100`, separate from passive power boosts. `attack` / `specialAttack` are added to the offensive stat like the other flat additions.

Every evaluation reports it: `AttackEvaluation.gear` (`source`, `stat`, `damagePercent`, `applied`, `notApplied` with reasons), an assumption line such as `Gear set: Atk +80; move damage gear +3% (Bracelet Physical Moves ↑ 3%); not applied: Burned Moves ↑ 5% (the target is not burned)`, and the trace step `Gear damage × 1.03 (Physical Moves ↑ 3%)`.

### Manual numbers

`PairBuildSelection.gear` (`{ attack, specialAttack, moveDamagePercent?, syncDamagePercent? }`) still works when there is no `resolvedGear`: the flat stat is added, `moveDamagePercent` applies to ordinary moves and `syncDamagePercent` to sync moves (max moves get neither, rule 4), and the assumption reads `Gear (manual numbers): …`. `resolvedGear` replaces it when present. Battle references keep `resolvedGear` per build.

PoMaTools models the same totals: one flat number per stat, added after the EX role bonus, and one damage multiplier `1 + gearMove/100` or `1 + gearSync/100` (`resolveGearMultipliers`) [PT].

**Stored but not used by the engine** (`engineUses: false` or `engineField: null` in the catalog):

- HP, Def, Sp. Def and Speed from both gear kinds.
- All 48 damage-reduction groups. They are defensive and matter only if the simulator models enemy damage to the team.

## Catalog layout (`battleplanner.gear-catalog.v1`)

- **Top level:**
  - `gameVersion`, `generatedAt`.
  - `sources[]`: URL, SHA-256 and size of every input file.
  - `slots[]`.
- **`typeGear`:**
  - `levelBreakpoints`, `maxLevel`, `levelCapPhases`.
  - `typeMatchRatePercent`, `typeMismatchRatePercent`.
  - `items[]`: `itemId`, `name`, `slot`, `rarity`, `typeId`, `type`, and `params[]`. Each param has `stat`, `engineUses` and `valueAtLevel` keyed by breakpoint.
- **`skillGear`:**
  - `baseItems[]`.
  - `statPools{poolId → slot → [{stat, engineUses, rawMin, rawMax, coefficient, min, max, entryWeight, isPriority}]}`.
  - `slotCountLots{lot → [{count, entryWeight}]}`.
  - `themes{themeId → {name, category}}`.
  - `themeSets{setId → [{themeId, scheduleId, fixedSlot?}]}`.
  - `effects{passiveSkillId → {name, description, family, group, percent, isBest, condition, engineField}}`.
  - `effectSets{setId → [{passiveSkillId, entryWeight, fixedSlot?}]}`.
  - `feathers[]`: `itemId`, `name`, `rarity`, `kind`, `tagSlotLot`, `tagSetId`, `statSlotLot`, `statPoolId`, `effectSlotLot`, `effectSetId`.

When members enter their gear, the real values come from their screens. Store the actual rolled stats and effect ids per piece, and use the catalog to validate them (effect id exists, stat within the pool range) and to label them.

## Refreshing the snapshot

`npm run fetch:gear` then `npm run import:gear` does steps 1–2 (files go to `data/raw/brybry-gear/`, gitignored; `import:gear` also loads the result with `loadGearCatalog` and prints its counts).

1. Download every URL in the catalog's `sources[].url` (all under `https://pokemon.brybry.ch/masters/`; the list is `GEAR_FILES` in `src/importers/brybry-sources.ts`):
   - `data/proto/`: `DeckItem`, `DeckItemParam`, `DeckItemConfig` and the seven `SkillDeckItem*` files.
   - `data/lsd/*_en.json`: deck item, feather, team skill tag, passive skill name/description (+ parts), number, tag-with-prepositions and move names.
   - `data-slim/move-and-passive-skill-digit.json`.
   - `data/custom/version_release_dates.json`. Its first entry is the game version.
2. Rebuild the catalog with the generator, which reads only JSON. It is `scripts/gear/build_catalog.py` (with `scripts/gear/resolve.py`): `python -I scripts/gear/build_catalog.py <download-dir> data/gear/gear-catalog.json`. It:
   - joins the files as described above;
   - resolves passive names the way [BB] `moves-passive-skills.js` does;
   - asserts that each effect id's last two digits equal its `per_N` digit;
   - parses `condition` from the English description.
3. Diff the result against the committed catalog. New Special Skill Feathers appear as new `feathers`, `themeSets` and `effectSets` entries. New effect groups fail the condition parser's consistency check, because every group must map to exactly one condition.

`DeckItemLvUp` (costs) and `DeckItemLvUpItem` (materials) are not included.

## Confirmed rules (user, 2026-12-14)

1. **Gear is per team.** All three pairs share the same three pieces. A skill-gear piece with no theme matching a pair does nothing for that pair.
2. **Type gear is always max** (3★, level 15) as the baseline; members don't enter it. Mismatch rounding and type-changing pairs therefore only matter for which type the slot is.
3. **Stacking:** matching skill-gear move-damage percents add together, as do sync-move percents, and each sum is its own multiplier (the engine's move damage gear % and sync damage gear %), separate from passives.
4. **"Moves ↑" effects boost moves only**, not sync or max moves (as PoMaTools).
5. **Themes:** only the pair's base theme skills count.
6. **Level 15 3★ Bracelet is +60 Attack** (the datamine is right; the guides' 74 is wrong).
7. **Only level 15** is modelled for gear (no in-between levels).
8. **Skill-gear stat rolls are multiples of 5.**

Defaults (no objection raised): conditional effects are evaluated per action in the engine; the catalog is committed like the structured pairs and copied into GVGPlanner's battle data (`public/battle-data/gear-catalog.json`).
