Lucas (Champion) & Dialga: team field boosts and Mind Games
========================================================

All supplied clauses are represented:

| Skill | Passive | Behavior |
| --- | --- | --- |
| Ally Sets Circle: Team Phys & Spec Boost ↑1 9 | 17075709 | Each allied circle application grants every ally one physical and one special next rank. |
| Ally Sets WTZ: Team Phys & Spec Boost ↑1 9 | 17085009 | Each allied weather, terrain or zone activation grants every ally one physical and one special next rank. |
| Mind Games 9 | 18046409 | A successful ordinary attack lowers each successfully hit target's Sp. Def by one rank. |

The full supplied descriptions establish the one-rank amounts, recipients and triggers. No additional probability or duration is inferred from the names. These three passives have no children; no additional parent description was supplied for this group. This is not a claim that every unrelated clause in the selected pairs is supported.

Circle reactions reuse `ally-circle-next`, extended to physical boosts and team recipients. WTZ reactions reuse `field-triggered-next` with `trigger: ally-wtz` and `field: weather-terrain-zone`. `applyAlliedFieldNext` dispatches both from actual application history, once after entry or team action processing. Entry, move-created and passive-created fields use the same dispatcher. The inner actor-only processing skips the new WTZ trigger. Existing named-field actor-only behavior remains intact. Blocked normal replacements of an EX field emit no activation; accepted reapplications do. The application actor must be a team member.

`attack-success-target-stat` now accepts `specialDefense` in its type, decoder and mechanic-language validator. Existing target resolution, per-target misses, move bindings and rank clamping execute the drop. Damage evaluation already reads the resulting target rank.

Build regressions use actual Dawn (Champion) & Palkia, Lucas (Champion) & Dialga and Drayton & Archaludon builds, overlaying just the three new decodes without regenerating catalogs. They check Lucas's base passives and selected Mind Games grid cell, Dawn's separate +2 self circle reaction, and Lucas's EX Dragon Zone, Defensive Circle and entry Defense siblings. Decoder tests reject appended clauses and altered triggers. Other tests cover stacking, caps, reapplications, entry and successful/failed passive applications, hit/miss targets and subsequent special damage.

Reference evidence: supplied PoMaTools models 17075709, 17085009 and 18046409 are null at https://pomatools.site/data/generated_passive_models.json (SHA-256 d1504b3622a5fcd2079a216268ac44b96cf0e4ad26f5e6644e8c0e4846bfe756). They supply no numeric coefficient or implementation. No upstream code was copied. Local raw description parts `p998261` corroborate the paired team boost on allied circle application. The supplied descriptions are the rule evidence; no missing numeric rule requires calculator research.

Verification: tests are written but execution and catalog regeneration are pending with the controller.

The Mind Games damage replay selects the real connected 18-energy route through cells 1016291008, 1016291009, 1016291012 and 1016291014 to the Mind Games tile. The test explicitly validates this selection before evaluating damage; it does not bypass connectivity or energy checks.

Controller repair notes: Lucas's actual Mind Games tile is bound to Shatterproof Dragon Breath (move 6223). The build tests assert that binding and exercise a different-move and unselected-grid control. Both Dawn and Lucas apply a zone and a circle at entry, giving four team boosts; Dawn also receives four ranks from her two separate self circle reactions, for eight special ranks total. Earlier Sinnoh regression expectations assumed Lucas's two team skills were unsupported; those expectations now include their contributions. Team circle recipients are now valid mechanic language, so the invalid-target regression uses opponents instead.


Entry correction (2026-11-01): Drayton's separate on-Sync-Tera effects were absent from the Trainer export. The verified pair-specific entry adapter now applies Paldea Circle (Special), +4 Sp. Atk, and +3 critical rate. Source: https://pokemonmasters-game.com/en-US/announcements/Other_8030_5W_1 . This supplements Drayton's debut Tera passive without assigning his effects to other Dragon Tera pairs. Named user-Circle boosts now dispatch from actual applications at both entry and move time; different Circles coexist, and physical/special Next grants cap at ten.

The real Drayton / Champion Dawn / Champion Lucas entry regression loads both normalized and shipped browser catalogs without decoder overlays. Expected SMUN is 6 / 10 / 6: Lucas grants five team ranks from three Circles and two Zones, Drayton adds one team rank, and Dawn receives six extra self ranks before the ten-rank cap. PMUN is 5 / 5 / 5. Reversed entry order and repeated entry processing preserve these values. A later Paldea Analysis is separate from entry and adds its own move-text SMUN plus the Circle reactions.
