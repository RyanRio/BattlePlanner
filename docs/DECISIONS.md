# Architecture decisions

## ADR-001: Independent deterministic rules engine

**Decision:** implement a pure local engine and use existing calculators as behavioral references.

**Why:** the current PoMaTools artifact is a minified production bundle with no identified reuse license, stable API, or source repository. A copied bundle would be difficult to test, update, explain, or safely redistribute.

## ADR-002: Preserve raw input and provenance

**Decision:** keep immutable source snapshots outside version control by default and generate a timestamped hash manifest.

**Why:** pair data changes monthly, source formats can drift, and calculation results must be reproducible against the exact imported input.

## ADR-002A: Prefer Brybry's structured feed over rendered sheets

**Decision:** use the versioned JSON records as the primary pair-data adapter. Keep rendered sheets as validation fixtures and a readable fallback.

**Why:** JSON preserves stable trainer/monster/move IDs, raw stat progressions, numeric move fields, form relationships, and grid records. Sheet filenames and localized display text do not.

## ADR-003: Typed mechanics, original text retained

**Decision:** mechanics execute only after mapping to typed effects. Preserve localized source text and flag unknown effects.

**Why:** substring matching against hundreds of natural-language skills will create plausible but incorrect answers. Explicit unsupported cases make incremental coverage measurable.

## ADR-004: Calculator before optimizer

**Decision:** validate individual state transitions and damage traces before implementing team and move-sequence search.

**Why:** an optimizer magnifies engine errors and can exploit omissions. A replayable, tested simulator is the correctness boundary.

## ADR-005: Brybry is the source for pair data

**Decision:** pairs, their Superawakening, in-battle forms and new pair ids come from Brybry's copy of the game tables. SyncPairsTracker keeps the pair ids already in use, and supplies icons and tags to GVGPlanner. The absolutelypm datamine supplies Gym Battles and is GVGPlanner's cross-check for new pairs. (Ryan, 2026-12-22.)

**Why:** it is the only source with every pair and the game's own ids, and it had 2.76 within an hour of release. It replaced a PoMaTools download (Superawakening) and a sheet snapshot saved on one PC (forms), which new pairs were missing from. The datamine lists only pairs new since 2.71, as text without ids.
