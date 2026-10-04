# Source inventory

Snapshot date: 2026-08-29.

| Source | Observed value | Intended use |
|---|---|---|
| [PoMaTools current calculator](https://pomatools.site/#/sync) | Current client bundle with calculator UI/data/logic | Behavioral reference and golden validation |
| [PoMaTools legacy site](https://pomatools.github.io/) | Older calculator and acknowledgements | Formula history and comparison |
| [Brybry duo dex](https://pokemon.brybry.ch/masters/duo.html?pair=10021400000) | Downloadable stats, moves, passives, grids, and themes | Seed pair corpus |
| [Brybry program data](https://pokemon.brybry.ch/masters/programme.html) | Versioned program information | Possible structured update source |
| [Community formula research](https://www.reddit.com/r/PokemonMasters/comments/fva3eb/damage_calculation_formularevamped_a_guide_and/) | Formula, modifier grouping, integer boundaries, eleven rolls | Initial hypothesis/tests |
| [Bulbapedia battle mechanics](https://bulbapedia.bulbagarden.net/wiki/Pok%C3%A9mon_battle_%28Masters%29) | Battle rules, random range, sync buff behavior | Cross-check mechanics |
| [Official progression guide](https://www.pokemon.com/uk/strategy/pokemon-masters-ex-level-caps-sync-grids-move-level-evolution-and-more) | Official stats, roles, grids, move levels, and EX overview | Terminology/high-level rules |

## Local findings

- `C:\Users\therm\Downloads\Duos` contains 656 `.txt` sheets.
- The sheets are BBCode-like source, not normalized records.
- They are UTF-8 without a BOM, so Windows PowerShell 5's default reader can display mojibake unless UTF-8 is specified. They also contain French labels and `A_MODIFIER` placeholders.
- A representative sheet contains base/transformed stats, skills, themes, moves, sync moves, and grids.
- Names cannot be primary keys. Preserve numeric source IDs where recoverable and map to SyncPairsTracker identifiers.

All 656 sheets contain the `stats`, `talents`, `capacites`, and `plateau` sections. All also contain `A_MODIFIER`, so the importer must distinguish harmless presentation placeholders from missing battle data.

The current PoMaTools site exposes a minified production bundle, not an identified licensed source repository. Treat it as a black-box reference unless its author grants reuse permission; do not copy its implementation into our engine.

`scripts/fetch-research-sources.ps1` copies the local corpus, fetches public files needed for interoperability research, and records URLs, timestamps, sizes, and SHA-256 hashes. Raw files remain gitignored pending a redistribution decision.
