# User-confirmed rank conventions

Confirmed by the user on October 4, 2026:

- Extension skill ranks always add **rank × 10 seconds** to the corresponding field
  duration. Extension 3 adds **30 seconds**. This includes Drayton & Archaludon's
  **1st S-Move: Dragon Zone & Extension 3** (passive ID `19068703`). A missing
  PoMaTools model is not a blocker for this coefficient. Preserve the skill's
  full field, trigger, targeting and extension conditions.
- Many damage skills use **rank × 10%**, whether their modifier is additive or
  multiplicative. This is a common convention, **not a universal rule**. Verify
  applicability and exceptions. The rank does not determine modifier grouping,
  scope, conditions, stacking or dynamic scaling.

The controller supplies these statements as user-confirmed evidence in planning
and full implementation/resume prompts. Normal implementation continuations retain
the planning context. They do not require independent corroboration for the
explicitly confirmed Extension coefficient.

For an existing research-only attempt, repeat the original pair selection and use
`--retry-family 4677ff82bfe951e9`. Older research results remain unchanged until
retried. This document can also be passed with `--clarification-file` to explicitly
attach this evidence to the saved attempt.
