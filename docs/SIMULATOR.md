# Stateful battle simulator

Start the local browser app from the BattlePlanner directory:

```powershell
npm.cmd install
npm.cmd run dev
```

Open the local URL printed by Vite, normally `http://localhost:5173`.

## Current workflow

1. Choose three different sync pairs.
2. Set move levels, Superawakening rank, EX/EX Role state, flat gear stats, move/sync gear boosts, and optional PoMaTools grid links.
3. Set enemy defenses, ranks, Grass rebuff, target count, weakness, initial sync countdown/buffs, and terrain.
4. Start the battle and select an action from any team member.
5. Review its damage range and choose which chance-based outcomes proc.
6. Commit the action. The next action uses the resulting countdown, buffs, Next effects, MP, fields, WTZ duration ledger, enemy debuffs, and conditions.
7. Use Undo to restore the complete prior allied and enemy state.

Each action preview also accepts optional observed damage, measured duration in seconds, and a free-form note. Duration advances the battle clock and decrements active WTZ timers. The browser autosaves every committed turn and offers **Resume autosaved battle** on the setup screen.

Use **Export reference** to download a versioned JSON fixture. It contains stable pair/action IDs, builds and grids, selected proc outcomes, predicted and observed damage, duration, notes, and complete before/after snapshots. This is the preferred format for sharing a real battle back for optimizer calibration.

## Team library and loadouts

The setup screen stores named teams in browser-local storage. Saving a team records its three pairs and the enemy/field preconditions. Each team slot has its own named loadouts; a loadout records move and Superawakening levels, EX settings, gear stats and damage boosts, the PoMaTools grid link, and starting pair ranks.

- **Save team** updates the selected team and its active loadouts.
- **Save as** creates a separate team.
- **Save loadout** adds another named configuration to that slot.
- The loadout selector applies a saved configuration immediately.
- **Export** and **Import** transfer or back up the complete team library as versioned JSON.

Team data remains local to the browser until exported. Import merges teams by their stable saved IDs; an imported team with the same ID replaces the local copy.

Damage previews show all eleven discrete rolls from 90% through 100%. Entering observed damage highlights an exact matching roll in green, or the nearest calculated roll in gold. The complete roll table is retained in exported fixtures.

The battle log currently scores the maximum damage roll, matching the optimizer reports. A roll-policy selector and real animation-time consumption are planned.

## Exactness boundary

The GUI shares the existing engine with reports and search. Mechanics already decoded by the engine carry forward automatically. The initial optional-outcome adapter recognizes move-text stat drops plus paralysis, sleep, trapping, and flinching. Unsupported passive and grid outcome families still need typed decoders; the interface should not be read as claiming those mechanics are complete.
