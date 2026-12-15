# 08 Data and Persistence

## MVP persistence scope

- Local player profile (display name)
- Match history summary
- Map catalog metadata
- Procedural map seeds used per match
- Client-local preferences in browser `localStorage` under `towerDefense.settings.v1`: `{ "version": 1, "effectsVolume": 0..1, "muted": boolean, "effects": boolean, "musicEnabled": boolean, "musicVolume": 0..1 }`. Defaults are 0.7, false, true, false and 0.4 (`effects` switches the optional visual extras and `musicEnabled`/`musicVolume` the optional music loop, spec/11). Parsing is field-wise: an invalid field falls back to its default without discarding valid ones. Unavailable or throwing storage is tolerated and the settings then live in memory only. Preferences are never sent to the server
- Tour progress in `localStorage` under `towerDefense.tour.v1`: `{ "version": 1, "seen": boolean }`, default false. Anything that does not parse to `seen: true` counts as not seen. Unavailable or throwing storage is tolerated: the tour then shows again on the next page load. Never sent to the server

## Suggested database tables

- local_players
- matches
- match_players
- maps
- map_versions

## What should not be persisted at MVP

- Full event replay stream (optional later)
- Deep progression trees
- Online account/auth data

## IDs and keys

- Use UUIDs for public entity identifiers
- Use createdAt and updatedAt timestamps on all core tables

## Offline to online migration plan

- Keep local player identity separate from future account identity
- Add optional accountId foreign key later without rewriting match history

## Privacy and security

- Store minimal personal data
- Hash auth secrets if account auth is added
- Keep server logs and client diagnostic exports free from sensitive payloads (no tokens, credentials, cookies, or user-entered secrets)
- Client diagnostics stay in a bounded in-memory ring buffer (not persisted to `localStorage`) and are exported only as a local JSON file download on explicit user action; never transmitted over the network
- Server logs write structured JSON lines to stdout at `LOG_LEVEL` (default `info`) and optionally append to a local file when `LOG_FILE` is configured
