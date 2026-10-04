# Scenario configuration

Grass Damage Challenge reports read `config/grass-3v3.json`. Edit this file and run:

```powershell
npm.cmd run report:grass-3v3
npm.cmd run rank:grass-partners
```

## Defaults and pair overrides

`defaults` applies to every pair. Entries under `pairs` use the structured Brybry trainer ID and override only the supplied fields.

```json
{
  "defaults": {
    "moveLevel": 5,
    "isEx": true,
    "exRoleUnlocked": true,
    "gear": {
      "attack": 80,
      "specialAttack": 80,
      "moveDamagePercent": 10,
      "syncDamagePercent": 20
    }
  },
  "pairs": {
    "10286400000": {
      "moveLevel": 3,
      "gear": { "attack": 100, "moveDamagePercent": 15 }
    }
  }
}
```

Flat Attack and Sp. Atk are added to the corresponding offensive stat. Move and sync percentages are final gear multipliers restricted to their respective action scope. Pair values override defaults.

## PoMaTools grid links

Paste a PoMaTools sync link into the matching pair override:

```json
{
  "pairs": {
    "10091900000": {
      "pomaToolsGridUrl": "https://pomatools.site#/sync?data=_QEBAAJZhixgyAUAoAAAAADMzMzGAAAAZAAAAABkACgAKAAoACgAKAUACg4QCw"
    }
  }
}
```

The importer decodes the trainer ID and selected grid positions, verifies that the link contains the configured pair, then maps the positions to stable local grid cell IDs. `pomaToolsGridUrl` takes precedence over `selectedGridCellIds`.

PoMaTools links also contain calculator settings and flat gear stats, but BattlePlanner intentionally imports only the pair and grid selection from this field. Battle preconditions remain explicit in the scenario file, avoiding accidental changes when a grid link was created with unrelated calculator settings.

Grid validation and automatic grid search use `60 + 2 × min(5, moveLevel)` energy: 62 at move level 1 through 70 at move level 5.

Set `superawakeningLevel` from 0 through 5 in a pair override (PoMaTools displays these as total bonus levels 5 through 10). The GUI exposes the same field only for pairs marked as eligible by the downloaded PoMaTools metadata. Role-specific stat, move, and sync/max milestones are applied separately; rank 5 also activates the pair-specific passive components available in the mechanics catalog.
