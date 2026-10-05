# First-hit Fairy rebuff

Passive 17066701 lowers the attack target's Fairy Type Rebuff by one rank on the user's first successful attack move each battle. The decoder requires the complete description and no unresolved children. It emits `first-attack-target-rebuff` with `type: 'fixed'`, `typeId: 18`, `ranks: -1` and `usesPerBattle: 1`. There are no pair-specific execution rules.

The fixed-type parameter reuses successful-attack filtering, opponent rebuff state, independent owner consumption, battle reset and the existing -3 cap. Validation and execution select the fixed type rather than the opponent's weakness. Weakness is optional in attack-target context for fixed-type effects; weakness-based effects still require it. Entry rebuff kinds remain separate because their triggers differ. Existing simulator calls already pass target rebuff state through this shared executor.

Evidence: supplied base-passive ID 17066701, relevant pair 10293000000 (Penny & Sylveon). The supplied PoMaTools model for 17066701 is null: https://pomatools.site/data/generated_passive_models.json (SHA-256 d1504b3622a5fcd2079a216268ac44b96cf0e4ad26f5e6644e8c0e4846bfe756). Its absence supplies no additional game rules; the provided description establishes the fixed type, trigger, target, rank and battle limit. Fairy ID 18 follows the existing decoder's type mapping. No coefficients or chance outcomes are involved.

Tests cover exact and negative decoding, fixed-type validation, numerical rank transitions, unsuccessful and ineligible actions, target scope, independent-owner stacking, cap, immutability and reset. Controller verification and catalog regeneration are pending; no checks were run in the sandbox.
