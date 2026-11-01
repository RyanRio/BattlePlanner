Clearheaded on Drayton & Archaludon (17010701) prevents self confusion.
Antitoxin on Lucas (Champion) & Dialga (17010101) prevents self poison and bad poison.
The supplied full descriptions are corroborated by the local English description
parts p999619 and p999625 in
data/raw/brybry-structured/data__lsd__passive_skill_description_parts_en.json.
Neither description has additional clauses or numeric parameters.

The supplied PoMaTools observations contain null models for both passive IDs:
https://pomatools.site/data/generated_passive_models.json
(SHA-256 d1504b3622a5fcd2079a216268ac44b96cf0e4ad26f5e6644e8c0e4846bfe756).
These observations provide no additional rules; implementation relies on the
explicit descriptions, not an inferred coefficient or upstream code.

The decoder uses complete descriptions and rejects children, conditional variants,
other targets and additional clauses. The mechanic language validates unconditional
self immunity. applyInterferenceEvent blocks confusion; applyStatusInfliction blocks
case-insensitive `poisoned` and `badly poisoned` labels. Other labels remain outside
this status-immunity scope. Neither handler removes existing conditions or consumes
a first-infliction cleanse when blocking. Duplicate sources produce one block per
event. Existing UI event controls use these same handlers.

mechanicsForBuild resolves the selected grid passive directly without child traversal.
Both passives have no children or supplied parent contexts. Regressions cover both
real pair grids, selection and deselection, preservation of other passive mechanics,
duplicate sources, other targets, unrelated conditions and cleanse interactions.
Test execution and catalog regeneration are pending controller verification.
