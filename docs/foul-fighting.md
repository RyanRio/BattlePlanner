Foul Fighting 3 (13012203) and 5 (13012205) decode to personal move-scope
`damage-boost` values 0.3 and 0.5. The reusable `target-condition-any` predicate
accepts a nonempty unique subset of flinching, confused and trapped. It matches
the target's current conditions exactly, ignoring case and surrounding whitespace.
Multiple matching conditions activate one boost, not one boost per condition.
Other power boosts add normally. Sync moves do not receive these move boosts.
There is no proc, duration or move-specific binding in these supplied descriptions.
Only the two sourced IDs, matching names, complete descriptions and no child IDs
are decoded; conflicting or compound descriptions remain unsupported.

Reference: PoMaTools generated models 13012203 and 13012205, personal
PowerBoost / Move / opponent HindranceActive, values 0.3 and 0.5:
https://pomatools.site/data/generated_passive_models.json
SHA-256 d1504b3622a5fcd2079a216268ac44b96cf0e4ad26f5e6644e8c0e4846bfe756.
The local research guide and focused calculator snippets were inspected.
`checkCondition` checks any active opponent hindrance;
`getPassiveMultipliers` filters scope and conditions; `resolvePassiveSum`
adds ordinary PowerBoost values:
https://pomatools.site/assets/index-C82dByet.js
SHA-256 56164f197596213c524f64987b4ed220196bc7f802d60c22a9f14cb7d3b63c54.
These are calculator observations, not independent proof of game behavior.

Execution uses the simulator's existing enemy condition array; it does not infer
unconfirmed interference outcomes or expiry timing. Tests use the relevant
Brassius pair as a controlled replay fixture and cover both ranks, all nonempty
hindrance combinations, absent/unrelated conditions, exact matching, additive
stacking, base/selected/unselected grid activation, sync exclusion, description
guards and mechanic-language validation. Controller verification and catalog
regeneration are pending; no tests or builds were run in the sandbox.
