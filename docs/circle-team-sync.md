Circle: Team S-Moves boosts
==========================

Passive models 16017302 and 16017303 supply fixed additive sync power boosts
of 20% and 30%, respectively, for all allied sync pairs while any allied circle
is active. This condition does not depend on circle region, damage category,
or the ordinary circle damage multiplier. There is no application proc or
separate duration: the passive follows current circle presence.

The reusable representation is `damage-boost` with `scope: sync`,
`target: all-allies`, and `condition: { kind: allied-circle-active }`.
Omitted targeting retains existing personal behavior. Team gathering includes
selected grid references and unlocked superawakening passives, and excludes
these allied boosts from the personal list to avoid counting the owner twice.
Separate team owners contribute additive boosts. Move-bound grid references
are gathered only for the matching move. Replay checks allied side and field
lifetime; direct attack callers provide `alliedCircleActive` explicitly.

The decoder accepts only the two verified IDs, matching rank names, full
descriptions and empty child lists. Extra clauses remain unsupported.
Existing circle entry, circle damage reduction and team-theme scaling mechanics
retain their separate semantics.

Calculator evidence (reference observations, not independent proof of game rules):

- https://pomatools.site/data/generated_passive_models.json — models 16017302/03:
  PowerBoost, Sync, applyToParty true, values 0.2/0.3, BattleCircleActive.
  SHA-256: d1504b3622a5fcd2079a216268ac44b96cf0e4ad26f5e6644e8c0e4846bfe756.
- https://pomatools.site/assets/index-C82dByet.js — focused `checkCondition`
  BattleCircleActive branch checks whether any circle is active.
  SHA-256: 56164f197596213c524f64987b4ed220196bc7f802d60c22a9f14cb7d3b63c54.
- Local research guide read at `data/raw/upstream/pomatools-reference/research-guide.md`.
  Neither coefficient is a dynamic zero placeholder; no scaling table is required.

Regression tests use only this family's relevant pair fixtures, with independent
power expectations, both ranks, every team owner, selected/unselected grid,
unlocked/locked superawakening, absent/opponent/expired circles, sync-only scope,
additive stacking and invalid override/compound description rejection.
Tests and catalog regeneration remain pending local controller verification.
