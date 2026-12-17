<<<<<<< HEAD
# Conquerors of Wraeclast — Live War Map

A live war map + history tracker for the **Path of Exile 2: Conquerors of Wraeclast** API
(`https://web.poecdn.com/api/endgame-castles/Conquerors%20of%20Wraeclast`).

## Run it (Windows / PowerShell — no dependencies)

```powershell
cd conquerors-of-wraeclast
powershell -ExecutionPolicy Bypass -File .\serve.ps1    # terminal 1: site + API proxy
powershell -ExecutionPolicy Bypass -File .\poller.ps1   # terminal 2: record history (optional but recommended)
```

Then open <http://localhost:8000>.

- `serve.ps1` — tiny static server. The PoE CDN sends **no CORS headers**, so the
  browser can't call the API directly; this server proxies it at `/api/castles`
  (cached 60s) and serves the site. No Node/Python needed.
- `poller.ps1` — fetches the API every 5 minutes and records history, because
  **the API only exposes current state**. Every flip you don't record is lost.
  Options: `-Once` (single snapshot), `-IntervalMinutes 15`, `-MaxPolls 96`.

## What you get

- **Live Atlas map** — castles plotted by `block_x/block_y`, coloured by faction
  (Ezomyte blue · Maraketh amber · Karui red). Node size = commanders,
  opacity = relative strength, dashed red edges = contested borders,
  pulsing white ring = flag set (blood moon / under attack).
- **Castle intel panel** — click any castle: owner, capture time/age, garrison,
  strength bar, and clickable adjacent castles.
- **Filters** — faction toggles, border toggle, account search.
- **Faction standings** — castles, commanders, average strength, uncaptured
  castles, frontline count, zero-strength castles.
- **Territory-over-time chart** — grows as the poller collects snapshots.
- **War feed** — flips detected by the poller; until it sees one, it falls back
  to the API's per-castle capture timestamps.
- **Top holders & weakest castles** leaderboards, all click-to-inspect.

## Data files (`data/`, written by the poller)

| File | Contents |
|---|---|
| `latest.json` | Most recent API payload (+ `polled_at`) |
| `snapshots.jsonl` | One full snapshot per poll (append-only) |
| `territory.json` | `[{t, Ezomyte, Maraketh, Karui, commanders}]` for the chart |
| `events.json` | Castle flips detected between consecutive polls |

## Deploying elsewhere

`serve.ps1`/`poller.ps1` are the local-dev rig. To put it on the public web,
any tiny host works the same way: a cron (e.g. every 5 min) runs the poller
logic to refresh `data/`, and the static `index.html`+`style.css`+`app.js`
are served next to it (`app.js` falls back to `data/latest.json` when
`/api/castles` is absent). A Cloudflare Worker / GitHub Action can do the polling.

## Ideas to extend

- Discord webhook alerts (castle under attack, your faction loses one, strength → 0)
- "Weakest enemy castle adjacent to me" target finder + chokepoint analysis on the adjacency graph
- Timelapse replay from `snapshots.jsonl`
- Capture predictor (neighbour pressure vs strength/commanders), backtested on recorded flips
=======
# conquerors-of-wraeclast
conquerors-of-wraeclast
>>>>>>> e88da044b32450dc3fee511aaf184170eb8f4bb3
