# 13 Release QA Checklist

Phase 4 release readiness (issue #131): a repeatable manual QA pass run against the packaged offline build (from #129) before cutting a release candidate. Running the pass requires the packaged build and a human tester, so the run record and known-issues sections below start empty.

## Prerequisites

- Packaged offline release archive (built via the #129 packaging flow) and a static in-browser build (`VITE_IN_BROWSER_SERVER=true`).
- A desktop browser with a fresh profile (or cleared site data) so first-run defaults and settings persistence can be verified cleanly.
- A mobile/touch device (real phone preferred; responsive touch emulation as fallback) for layout and tap-target checks.
- Network disconnected (airplane mode or offline machine) for the clean offline unpack and startup checks.
- Note the commit hash, archive filename, and Node version in the QA Run Record before starting.

## 1. Clean offline unpack and startup (Node-hosted build)

- [ ] Disconnect from the internet and unpack the offline release archive into a clean directory outside the repo.
- [ ] Follow `RUN.md` inside the archive to start the server without running `npm install` or fetching anything over the network.
- [ ] Confirm the server starts cleanly on the configured port (default `http://localhost:4173`) with no missing-module errors.
- [ ] Confirm `GET /health` returns HTTP `200` with a healthy JSON response.
- [ ] Open `GET /` in the browser and confirm the game loads with no 404s, no missing assets, no console errors, and no leaked `.d.ts` or `.test.js` files in the served client bundle.
- [ ] Stop the server with `Ctrl+C` (`SIGINT`) and confirm it shuts down cleanly without hanging.

## 2. Static in-browser build (`VITE_IN_BROWSER_SERVER=true`)

- [ ] Build the client with `VITE_IN_BROWSER_SERVER=true` and serve `apps/client/dist` using a plain static file server while offline (no Node game server running).
- [ ] Open the app and confirm it boots with zero failing `/api/*` or `/health` network requests and no uncaught console errors.
- [ ] Play through setup, tower placement, at least one full wave, an upgrade, and a rematch to verify the in-browser host (`local-host.ts`) handles the full loop.

## 3. Desktop and mobile / touch browser smoke checks

- [ ] **Desktop layout** (1280×800 or wider): menu, battlefield, HUD, next-wave preview (fixed 3-line wrap), settings dialog, and end-game screen render cleanly with no clipped controls or horizontal overflow.
- [ ] **Mobile / touch layout** (phone width, portrait and landscape): menu does not overflow, text stays legible, buttons and tower spots have comfortable tap targets, and opening the next-wave preview toggle/overlay shows the full text without shifting or shrinking the board.
- [ ] **Touch placement**: first tap on or near a free tower spot (snapping within 1.5 cells) selects the spot and shows the ghost tower and range circle without placing; a second tap on the same spot or tapping Place confirms placement.
- [ ] **Desktop placement**: clicking a free tower spot places the tower immediately.
- [ ] **Turn banner**: in multi-player hot-seat matches, the centered turn banner shows the active player's name in their color, scales cleanly on narrow screens without overflowing, and does not block clicks or taps.

## 4. Players, bots, procedural maps, and seed determinism

- [ ] **1-player solo match**: starts and runs cleanly (no redundant multi-player turn banner).
- [ ] **8-player mixed match**: configure 8 seats mixing human players and bots across all three difficulties (`easy`, `medium`, `hard`) and start the match.
- [ ] **Bot behavior**: bots wait for human players to finish placing, perform valid prep actions (place, upgrade, ready), and retain their bot type and difficulty after a rematch.
- [ ] **Procedural map preview & seed determinism**: changing the seed updates the map preview; starting two fresh matches with the same seed generates the exact same road layout and tower spots.
- [ ] **Map constraints**: the creature road stays 2 cells wide and clear; dedicated tower spots sit adjacent to the road and never on it.

## 5. Full match loop

- [ ] **Initial tower placement**: place all three tower types (`arrow`, `cannon`, `frost`); confirm tooltips, ghost preview, and range circles match the chosen tower type.
- [ ] **Placement validation & targeting rules**: attempting to place off a valid spot or block the path is rejected with a clear reason in Last Action; towers never target or damage other towers.
- [ ] **Damage types & next-wave preview**: next-wave line lists upcoming creatures with weak/resists hints; switching damage type works in prep before readying up and visibly affects combat damage and hit sparks.
- [ ] **Wave combat & archetypes**: combat begins once all players are ready; Pause/Play (`P`) and speed controls (`1x` / `2x` / `4x`) work; waves progress through standard creatures, the **splitter** (wave 4+, splits on death), and the **juggernaut** boss (wave 5+, boss warning and heavy HP); cannon splash and frost slow effects visibly apply.
- [ ] **Upgrades**: purchasing upgrades during prep deducts points deterministically and increases tower stats; upgrades are rejected when points are insufficient or during active combat.
- [ ] **One free tower move**: moving a tower is rejected before 5 completed rounds; after 5 rounds, each player can move their tower once during prep before ready; a second move or moving during combat is rejected.
- [ ] **End-of-round auto-repair & tower loss**: damaged surviving towers auto-repair at end of round with visible feedback; a tower reduced to 0 HP plays its destruction effect and leaves ruins while remaining creatures continue routing cleanly.
- [ ] **Win at 1000 & rematch**: first player to reach 1000 points ends the match and displays the end-game summary; clicking Rematch starts a fresh match keeping player names and bot settings.

## 6. Audio, music, visual effects, and reduced motion

- [ ] **Settings dialog & defaults**: open Settings and confirm effects volume (default 70), music volume (default 40), Music toggle (default off), Mute sound toggle, Visual effects toggle (default on), and Close button; confirm gameplay hotkeys (such as `P`) do not trigger while the dialog is open.
- [ ] **Audio & music behavior**: sound unlocks after first user interaction; enabling Music plays the quiet loop, muting silences both effects and music immediately, and hiding/switching the browser tab pauses music.
- [ ] **Visual effects toggle**: turning Visual effects off keeps essential combat cues (shots, kill burst and points, tower flash/shake, explosion, wave-clear banner) while dropping extra flourishes and the wave-start banner.
- [ ] **Persistence across reload**: change volume sliders, music, mute, and visual effects, then reload the page (check both Node-hosted and static in-browser builds) and confirm all settings persist.
- [ ] **Reduced motion**: enable `prefers-reduced-motion: reduce` in the OS or browser dev tools and confirm screen shake, particle bursts, and banner animations are suppressed (flashes become short static highlights).

## 7. Local diagnostics export and server logs

- [ ] **Local diagnostic export** (from #130): trigger "Export diagnostics" in both Node-hosted and static in-browser modes; confirm a JSON file downloads locally with no network transmission.
- [ ] **Export contents**: inspect the downloaded JSON and confirm it includes match seed, player setup, lifecycle transitions, rejected commands, app version, and optional `?perf=1` stats when enabled — and contains no sensitive payloads.
- [ ] **Server logs (Node-hosted build)**: inspect stdout logs (and `LOG_FILE` / `LOG_LEVEL` if configured) and confirm structured JSON entries are emitted for server startup, match creation, wave transitions, match completion, and request failures, with no unexpected stack traces or sensitive data.

## QA Run Record & Sign-off

Fill in this section when running the manual pass against a packaged offline build.

- Date: ______
- Tester: ______
- Build (commit / tag): ______
- Offline archive filename: ______
- Node version: ______
- Desktop OS & browser: ______
- Mobile device, OS & browser: ______
- Static in-browser build tested: yes / no

| Section | Result (Pass / Fail / Blocked) | Notes |
| --- | --- | --- |
| 1. Clean offline unpack and startup |  |  |
| 2. Static in-browser build |  |  |
| 3. Desktop and mobile / touch smoke |  |  |
| 4. Players, bots, maps, determinism |  |  |
| 5. Full match loop |  |  |
| 6. Audio, music, effects, reduced motion |  |  |
| 7. Local diagnostics and server logs |  |  |

- Release readiness decision: Pass / Pass with non-blocking issues / Blocked
- Sign-off (name & date): ______
- Overall notes: ______

## Known Issues / Follow-up Bugs

Record every bug or gap found during the QA pass. File a GitHub issue for each item and link it below. All **Blocker** items must be resolved before cutting a release candidate.

| Issue | Severity (Blocker / Major / Minor) | Section | Summary | Status |
| --- | --- | --- | --- | --- |
|  |  |  |  |  |
