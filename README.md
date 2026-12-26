# Field Guide

Field Guide is an unofficial desktop companion for D&D 5e. It includes two anonymous demos, a level 7 Artillerist Artificer and a level 5 College of Glamour Bard. The rules engine uses 2014 rules. You can play either demo in several independent games and sessions.

- **Play board**: the turn as four tokens (action, bonus action, movement, reaction), options ranked from the live state, the incoming-attack sheet with Shield and concentration saves.
- **Quick checks** on Play show five skill modifiers and passive scores. Choose **Customize** to change the skills for this game. Add an ally’s d4 or use Flash of Genius after a roll. **More** opens the same result in Checks & saves.
- **Notes** opens with J when single-key shortcuts are enabled. It autosaves to your character sheet. Press ⌘Enter to log a selection or the current line to the journal, or type `note Meet Nera at midnight` in the HUD or command palette. In the journal, filter by **Notes** to search and copy matching clues.
- **Time and rests** show which timers will run out and when. On Play, +1 min and +10 min ask for confirmation if an effect would end or a short rest is open. During a short rest, enter the face of a Hit Die to preview healing, including the Constitution modifier and HP cap.
- **Rules engine**: every change goes through a pure, tested engine (`src/engine/`) that knows the in-game clock. Rounds, rests, rituals and casting times move time, and spells, conditions, Cannon and effects expire on their own.
- **Keyboard shortcuts** include ⌘K for commands (`-12` takes damage, `+7` heals, `stealth` rolls), ⌘1 to ⌘7 for screens and ⌘Z for undo. Use Ctrl on Windows and Linux. On Play, N starts your turn, A/B/R mark actions, M focuses movement and E ends the turn.
- **Incoming attacks** open with H. Type the attack total and press Enter. If Shield could prevent the hit, choose S to cast it or T to take the hit. Entering damage previews your remaining HP and any concentration save.
- **Compact HUD**: a small always-on-top window (⇧⌘H) for playing over a map or a video call.
- **Dice tray** shares the last 20 rolls of the active session across the main window and HUD. Click the latest result to see the history. Combat cards keep the attack and damage together until you choose Done or change turns.
- **Physical dice** preview the total as you type. Enter faces in the order shown, separated by spaces, or use `=23` for a final total. Death saves, Hit Dice and Song of Rest require the natural face. Escape skips the roll and keeps any spent action. To reverse a cast or attack, use its Undo button in the dice prompt.
- **Session journal**: every event, roll and rest is logged per session, with a recap of last session.
- **Files you own**: saves live in `~/Documents/Field Guide Demo/data`, written atomically, with dated backups in `~/Documents/Field Guide Demo/backups` (the newest 30 are kept).

## Play the same character in another game

Open **Saved games** (⌘8), choose **New game with Bard** or **New game with Artificer**, and name the campaign or one-shot. Each game starts fresh and keeps its own HP, gear, party, notes, dice statistics and journal. Switching games pauses the previous session’s timer. Use **Resume** to return to it.

Use **+ New session** to name a fresh session and review what will be saved before switching. In **⌘K**, type the name or number of a saved session to resume it. Pick a session in the dropdown to restore its HP, resources, inventory, conditions, notes, clock and dice statistics. The party belongs to the game. Sessions remain selected across restarts. In **Session journal** (⌘6), use **Resume session** to play an older save. Sessions without historical stats are labeled **Recap only**.

## Run the desktop app

Use Node.js 24.15+ or 26 and npm. The optional wiki index is generated locally and excluded from this repository. Character sheets, dice and session tracking work without it.

```sh
npm ci
npm run electron:start
```

`npm run electron:dist` builds `release/Field-Guide-<version>-arm64.dmg` (unsigned: right-click → Open the first time).

For development with live reload of the interface, run `npm start` in one terminal and `npm run electron:dev` in another (it loads `http://127.0.0.1:4200`).

Closing the last window quits Field Guide. If the compact HUD is open, you can close the main window and keep playing from the HUD. Use ⌘Q to quit both windows together.

## Saves and demos

Define additional characters in `src/engine/characters/` and register them in its `index.ts`. Give each one a stable ID. Backup imports rely on matching IDs. Use **File → Import…** to restore a compatible backup. Avoid posting screenshots of campaign notes or attaching save files to issues.

## Offline wiki

Press **⌘K** and type a name to preview wiki entries alongside actions. Choose **Pin** on any page to keep that edition in **Pinned** and in the command palette. The Wiki tab in ⌘K lists all your pins when the query is empty. Pick **2014 rules**, **2024 rules** or **General** from the edition menu. Use ↑ and ↓ to pick a result and Return to open it. Escape returns to your board. Choose **Wiki** in the palette to restrict results or **Actions** to find commands. Prefix a spell with “cast” to go straight to casting. Open **Wiki** (⌘9) for category and source filters. Titles rank first. With at least three characters, BM25 ranks full-text matches containing all query terms in any order. Search runs offline in a worker shared with the command palette. Use ↑ and ↓ to read nearby results. Choose **Adventures** explicitly for adventure chapters. Selecting an adventure source can also reveal related creatures and items. The D&D Beyond link opens an online search only when clicked.

For a private local build, run `npm run wiki` before building the app. This needs Python 3.9+, curl and Poppler’s pdftohtml. It caches the [5etools data archive](https://github.com/5etools-mirror-3/5etools-src) and [D&D Beyond SRDs](https://www.dndbeyond.com/srd) under `release/wiki-src` and generates `public/wiki/entries.gz`. Both are gitignored. Move the cache aside before running the command to refresh the downloads. The desktop bundle includes the generated text index, so keep builds containing third-party book text private.

Related editions and reprints share a result. Use the version menu above the title to switch between sources. Book and adventure sections keep their chapter paths. Rules edition uses the source’s explicit edition when available, then the publication date relative to the revised Player’s Handbook (September 17, 2024). The publication year is shown separately. **General** covers source-neutral material and credits.

The importer checks every entry for content, valid editions, table structure, link targets and unresolved formatting tags before replacing the index. It preserves headings, lists, facts, tables and section links. Some variants describe changes relative to a linked base entry. SRDs are organized as linked PDF pages, with simplified formatting and tables. Maps, artwork and subscription content from D&D Beyond are excluded. See **Sources and credits** below each entry for attribution.

## Verify

```sh
npm run test:engine    # rules engine: unit and rules-conformance suites
npm test -- --watch=false   # Angular unit tests (Game service, command palette)
npm run test:electron  # Electron main process: store, backups, protocol, menus
npm run build
npm run electron:smoke # quits with both windows open using throwaway data
FIELD_GUIDE_SMOKE_PLAY=1 npm run electron:smoke # attack and enter damage across both windows
FIELD_GUIDE_SMOKE_WIKI=1 npm run electron:smoke # search the generated wiki
FIELD_GUIDE_SMOKE_CLOSE=1 npm run electron:smoke # closes the last window
```

## Layout

| Path | What it is |
|---|---|
| `src/engine/` | Rules engine: character definitions, state, `apply(def, state, action)`, dice, journal, legacy import. No Angular. |
| `src/engine/conformance/` | Rules-conformance tests with expected values taken from the books. |
| `src/app/` | Angular renderer: the `Game` service, shell, screens, overlays and HUD. |
| `src/styles/` | Design tokens and component styles. |
| `electron/` | Main process, preload bridge, file store, backups, menus and windows. |
| `docs/engine.md` | What the rules engine covers, how it stays sound, and what it doesn't model. |
