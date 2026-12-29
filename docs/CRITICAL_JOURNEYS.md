# Critical journeys — automated tests

Outside-in tests for the journeys a manager actually takes, asserted on
user-visible outcomes (what is on screen, what is in the save), not on
implementation details. Two layers, **zero new dependencies**:

| Layer | File | Runner |
| --- | --- | --- |
| Engine/store journeys | `tests/journeys/engine.journeys.test.mjs` | Node's built-in test runner, TS engines imported directly (`--experimental-strip-types` + `scripts/alias-loader.mjs`, the same harness `scripts/sim-styles.mjs` uses) |
| Browser journeys | `tests/journeys/browser.journeys.mjs` | Headless Chromium over the DevTools protocol (Node built-in `http`/`WebSocket`), driving the real static export in `out/` |

## How to run

```bash
npm run build            # browser journeys need the static export
npm run test:journeys    # engine + browser (also: npm test)
```

Individually:

```bash
npm run test:journeys:engine    # ~10s, no browser needed
npm run test:journeys:browser   # ~40s; auto-builds only if out/ is missing
npm run typecheck               # existing gate, unchanged
```

Browser discovery, in order: `$TOUCHLINE_CHROME` / `$CHROME_PATH`, a system
`chromium`/`google-chrome` on `PATH`, then Playwright's cached browser under
`~/.cache/ms-playwright` (e.g. after `npx playwright install chromium` —
Playwright itself is **not** a dependency). If no browser is found the
browser suite prints a loud `SKIP` and exits 0; set
`TOUCHLINE_REQUIRE_BROWSER=1` to make a missing browser a failure (CI).

Useful switches:

- `TOUCHLINE_JOURNEY_SHOTS=1` — screenshot every browser journey, not just
  failures. Screenshots land in `tests/journeys/artifacts/` (gitignored).

## What is covered

**Engine/store** (11 tests): club picker spans 120 clubs / six divisions;
world generation (120 clubs, squads, fixtures, valid one-GK XI); pre-season
table alphabetical with real positions (incl. "AFC Bournemouth" under B);
dragged custom position persists per phase, survives JSON round-trip, and
moves shape suitability both ways (small tweak helps, wild drag hurts);
all 11 play styles rewire mentality + every instruction bundle at full
coherence; seeded equal-teams sims prove Control Possession dominates the
ball vs Direct Counter-Attack while mirror styles stay ~50/50; a fixture
simulates to a coherent result (scorers = goals, team stats, 22 rated
players, MOTM = top rating); seeded match reproduces exactly; save
serialization round-trip + old-save migration.

**Browser** (9 journeys, one sequential career at phone size): new career
manager → league → club → home, full table 20 rows P0/Pts0 alphabetical;
all eight tactics tabs render (Formation pitch shows 11 discs); applying
Gegenpress rewires instructions ("Pressing: Much More Often") and
autosaves; dragging the striker with real pointer input creates a custom
shape that persists in IndexedDB and survives reload; full reload restores
the career; 390×844 portrait and 844×390 landscape layouts (no horizontal
overflow, icon-rail nav, rail expand/collapse, horizontal pitch fits);
offline precache + network-off reload of tactics/home with the save intact.

Determinism: world creation uses `Math.random`/`nanoid` for filler players,
so assertions are structural (counts, ordering, invariants). Match sims use
the engine's seeded RNG. Possession assertions check the identity gap
(>57%, >1.5× passes), not exact numbers, so small engine tuning won't flake.

## Bug found by these tests, since fixed

**The app could fail to register its service worker.**
`ServiceWorkerRegistrar` added a `window` `load` listener inside `useEffect`.
On a fast or cached load the event fired before hydration, `register()` was
never called, and offline mode silently never armed. Reproduced
deterministically against the local static export in headless Chromium:
`readyState` complete, no registration after 20s, across reloads — while
registering `/sw.js` manually worked, so `sw.js` itself was sound. Fixed in
`ServiceWorkerRegistrar`: register immediately when `document.readyState` is
already `"interactive"`/`"complete"`, otherwise on `load`, guarded so it
registers at most once per page load. The journey *"offline: app registers
its service worker on load"* is now a normal regression journey, and the
offline-precache journey relies on the app-registered worker (no manual
registration in the harness).

## Gaps

- **Real device excluded**: headless Chromium with emulated viewports/touch
  only — no real phone, Safari/WebKit, PWA install prompt, or OS tab-kill
  behaviour. Viewport assertions cover layout/overflow/rail, not feel.
- **Matchday live journey** (kick off, watch, subs, full-time sequence) is
  covered at engine level (result/stats/ratings data) but not clicked
  through in the browser; the worker-driven live UI needs a longer,
  timing-sensitive harness.
- Calendar advancement, transfers, finances and other screens have no
  journey coverage yet; add journeys here as those flows stabilise.
- Browser journeys share one sequential career (like a first session), so
  an early failure can cascade; failure screenshots show where it stopped.
