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

Choose **GVG tickets** in setup or in the live **Battle** card: 1 ticket starts with 0 sync buffs, 2 tickets with 2, and 3 tickets with 5. Changing this during a battle recalculates every recorded damage roll, the calculated total, and the pending preview. Sync buffs earned by using sync moves remain in addition to the selected starting amount. Actions, proc choices, recorded events, duration, and observed damage stay intact; Undo uses the recalculated snapshots. The selected starting amount and updated results are included in autosaves and exported references. Setup also accepts custom starting sync buffs.

The battle log displays calculated damage as its main value and shows any observed damage separately, so measured results do not hide ticket comparisons.

Use **Export reference** to download a versioned JSON fixture. It contains stable pair/action IDs, builds and grids, selected proc outcomes, predicted and observed damage, duration, notes, and complete before/after snapshots. This is the preferred format for sharing a real battle back for optimizer calibration.

## Teambuilder and shared sync pair builds

Open **Teambuilder** from the simulator header (or `#/teambuilder`). The **Sync pair builds** tab saves named variations of individual sync pairs, including level, potential, move level, Superawakening, lucky skill, EX settings, gear, PoMaTools grid, and starting pair state. Search by build name or sync pair; edit or duplicate a build to create variations.

The **Teams** tab assembles three different sync pairs using those saved builds. Teams store references, so **Save shared build** updates every team that uses it. The editor lists the affected teams. Duplicated builds are independent; duplicated teams continue to share their selected builds until you select alternatives. Builds used by saved teams cannot be deleted until replaced in those teams.

Use **Use in simulator** on a team to load all three builds and its saved battle conditions into setup. On an individual build, choose a simulator slot and use the same action. Existing battles retain their state; loading a team or build opens a fresh setup.

In simulator setup, choose a saved build for each pair. **Update shared build** saves changes to that build across all teams. **Save as new** creates an independent variation. **Save team** saves the selected build references and enemy/field conditions; save build edits first. Unsaved slots receive new builds when the team is saved.

Libraries stay in this browser. **Export library** backs up all builds, teams, and references as versioned JSON. **Import library** adds the incoming library; colliding IDs are remapped so existing builds and teams are preserved. Older team libraries migrate automatically, retaining all slot variations and battle conditions. The original browser storage key is retained as a migration backup.

Damage previews show all eleven discrete rolls from 90% through 100%. Entering observed damage highlights an exact matching roll in green, or the nearest calculated roll in gold. The complete roll table is retained in exported fixtures.

The battle log currently scores the maximum damage roll, matching the optimizer reports. A roll-policy selector and real animation-time consumption are planned.

## Exactness boundary

The GUI shares the existing engine with reports and search. Mechanics already decoded by the engine carry forward automatically. The initial optional-outcome adapter recognizes move-text stat drops plus paralysis, sleep, trapping, and flinching. Unsupported passive and grid outcome families still need typed decoders; the interface should not be read as claiming those mechanics are complete.
