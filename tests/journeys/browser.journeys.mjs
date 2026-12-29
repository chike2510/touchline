// Critical-journey tests (browser level) — the same journeys a manager
// takes on a phone, driven through the real static export in headless
// Chromium over the DevTools protocol. Zero new dependencies: Node's
// built-in http/WebSocket + a Chromium binary that is already on the
// machine (Playwright's cached headless shell, a system chromium/chrome,
// or $TOUCHLINE_CHROME / $CHROME_PATH). If no browser is found the suite
// SKIPs loudly (exit 0) unless TOUCHLINE_REQUIRE_BROWSER=1.
//
// Run: npm run build && npm run test:journeys:browser
// (auto-builds only if out/ is missing). Failure screenshots land in
// tests/journeys/artifacts/ (gitignored). See docs/CRITICAL_JOURNEYS.md.
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const OUT_DIR = path.join(ROOT, "out");
const ARTIFACTS = path.join(ROOT, "tests/journeys/artifacts");

// ---------------------------------------------------------------------------
// Browser discovery
// ---------------------------------------------------------------------------
function findChrome() {
  const fromEnv = process.env.TOUCHLINE_CHROME || process.env.CHROME_PATH;
  if (fromEnv && fs.existsSync(fromEnv)) return fromEnv;
  for (const name of ["chromium", "chromium-browser", "google-chrome", "google-chrome-stable", "chrome"]) {
    const found = spawnSync("which", [name], { encoding: "utf8" }).stdout?.trim();
    if (found) return found;
  }
  const cache = path.join(os.homedir(), ".cache/ms-playwright");
  if (fs.existsSync(cache)) {
    const candidates = [];
    for (const entry of fs.readdirSync(cache).sort().reverse()) {
      candidates.push(
        path.join(cache, entry, "chrome-headless-shell-linux64/chrome-headless-shell"),
        path.join(cache, entry, "chrome-linux/chrome"),
        path.join(cache, entry, "chrome-linux64/chrome"),
      );
    }
    for (const c of candidates) if (fs.existsSync(c)) return c;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Static server for the Next export (out/): directory index + trailing slash
// ---------------------------------------------------------------------------
const MIME = {
  ".html": "text/html", ".js": "text/javascript", ".css": "text/css",
  ".json": "application/json", ".png": "image/png", ".jpg": "image/jpeg",
  ".svg": "image/svg+xml", ".ico": "image/x-icon", ".woff2": "font/woff2",
  ".txt": "text/plain", ".webmanifest": "application/manifest+json",
};
function serveStatic() {
  const server = http.createServer((req, res) => {
    const urlPath = decodeURIComponent(new URL(req.url, "http://x").pathname);
    let file = path.join(OUT_DIR, urlPath);
    if (!file.startsWith(OUT_DIR)) { res.writeHead(403).end(); return; }
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, "index.html");
    if (!fs.existsSync(file) && !path.extname(file)) {
      const asDir = path.join(file, "index.html");
      if (fs.existsSync(asDir)) file = asDir;
    }
    if (!fs.existsSync(file)) {
      const notFound = path.join(OUT_DIR, "404.html");
      res.writeHead(404, { "content-type": "text/html" });
      res.end(fs.existsSync(notFound) ? fs.readFileSync(notFound) : "not found");
      return;
    }
    res.writeHead(200, {
      "content-type": MIME[path.extname(file)] ?? "application/octet-stream",
      // sw.js must never be HTTP-cached or offline tests test a stale worker.
      "cache-control": "no-store",
    });
    res.end(fs.readFileSync(file));
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve({ server, port: server.address().port }));
  });
}

// ---------------------------------------------------------------------------
// Minimal CDP client
// ---------------------------------------------------------------------------
class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.nextId = 1;
    this.pending = new Map();
    ws.addEventListener("message", (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(`${msg.error.message} (${msg.error.code})`));
        else resolve(msg.result);
      }
    });
  }
  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression) {
    const result = await this.send("Runtime.evaluate", {
      expression, awaitPromise: true, returnByValue: true,
    });
    if (result.exceptionDetails) {
      const detail = result.exceptionDetails.exception?.description
        || result.exceptionDetails.text || "page evaluation failed";
      throw new Error(detail.split("\n")[0]);
    }
    return result.result?.value;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function launchBrowser(chromePath) {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "touchline-journeys-"));
  const proc = spawn(chromePath, [
    "--headless", "--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage",
    "--remote-debugging-port=0", `--user-data-dir=${userDataDir}`,
    "--window-size=390,844", "about:blank",
  ], { stdio: ["ignore", "pipe", "pipe"] });
  let stderr = "";
  const wsUrl = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Chromium did not start. stderr: ${stderr.slice(-500)}`)), 30000);
    proc.stderr.on("data", (chunk) => {
      stderr += chunk;
      const match = stderr.match(/DevTools listening on (ws:\/\/\S+)/);
      if (match) { clearTimeout(timer); resolve(match[1]); }
    });
    proc.on("exit", (code) => { clearTimeout(timer); reject(new Error(`Chromium exited (${code}). stderr: ${stderr.slice(-500)}`)); });
  });
  // The browser-level endpoint needs a target; create one and attach flat.
  const browserWs = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    browserWs.addEventListener("open", resolve, { once: true });
    browserWs.addEventListener("error", reject, { once: true });
  });
  const browser = new Cdp(browserWs);
  const { targetId } = await browser.send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await browser.send("Target.attachToTarget", { targetId, flatten: true });
  // Flatten mode: session messages ride the same socket with a sessionId.
  const page = new Cdp(browserWs);
  page.nextId = 1000; // keep ids disjoint from the browser-level client's
  page.send = (method, params = {}) => {
    const id = page.nextId++;
    return new Promise((resolve, reject) => {
      page.pending.set(id, { resolve, reject });
      browserWs.send(JSON.stringify({ id, method, params, sessionId }));
    });
  };
  // Session replies ride the same socket and dispatch by id (see Cdp).
  await page.send("Page.enable");
  await page.send("Runtime.enable");
  await page.send("Network.enable");
  return { proc, page, userDataDir };
}

// ---------------------------------------------------------------------------
// Journey harness
// ---------------------------------------------------------------------------
let cdp;
let baseUrl;
const results = [];

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

async function screenshot(name) {
  try {
    fs.mkdirSync(ARTIFACTS, { recursive: true });
    const { data } = await cdp.send("Page.captureScreenshot", { format: "png" });
    const file = path.join(ARTIFACTS, `${name.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}.png`);
    fs.writeFileSync(file, Buffer.from(data, "base64"));
    return file;
  } catch {
    return null;
  }
}

async function journey(name, fn) {
  const started = Date.now();
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`✔ ${name} (${((Date.now() - started) / 1000).toFixed(1)}s)`);
    if (process.env.TOUCHLINE_JOURNEY_SHOTS === "1") await screenshot(`pass-${name}`);
  } catch (err) {
    const shot = await screenshot(`fail-${name}`);
    results.push({ name, ok: false, error: err.message, shot });
    console.log(`✘ ${name}\n    ${err.message}${shot ? `\n    screenshot: ${path.relative(ROOT, shot)}` : ""}`);
  }
}

async function waitFor(expression, label, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      if (await cdp.eval(`Boolean(${expression})`)) return;
    } catch (err) { lastError = err; }
    await sleep(250);
  }
  const where = await cdp.eval("location.pathname").catch(() => "?");
  throw new Error(`Timed out waiting for ${label} (at ${where})${lastError ? `: ${lastError.message}` : ""}`);
}

// Case-insensitive: section headings render uppercase via CSS text-transform,
// and innerText reflects the rendered case ("LEAGUE TABLE").
const waitForText = (text, timeoutMs) =>
  waitFor(
    `document.body && document.body.innerText.toLowerCase().includes(${JSON.stringify(text.toLowerCase())})`,
    `text "${text}"`, timeoutMs,
  );

async function goto(urlPath) {
  await cdp.send("Page.navigate", { url: baseUrl + urlPath });
  await waitFor("document.readyState === 'complete' || document.readyState === 'interactive'", `load ${urlPath}`);
}

async function setViewport(width, height) {
  await cdp.send("Emulation.setDeviceMetricsOverride", {
    width, height, deviceScaleFactor: 2, mobile: true,
  });
  await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  await sleep(350); // let matchMedia-driven layout (land: rail/pitch) settle
}

// Centre of the first visible element matching a JS predicate expression
// that returns an element (or null). Scrolls it into view first.
async function elementCentre(findExpression, label) {
  const point = await cdp.eval(`(() => {
    const el = (${findExpression});
    if (!el) return null;
    el.scrollIntoView({ block: "center", inline: "center" });
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height };
  })()`);
  assert(point && point.w > 0, `Could not find ${label}`);
  await sleep(120);
  return point;
}

async function tap(point) {
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: point.x, y: point.y });
  await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: point.x, y: point.y, button: "left", clickCount: 1 });
  await sleep(60);
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: point.x, y: point.y, button: "left", clickCount: 1 });
  await sleep(250);
}

const byText = (text, selector = "button, a") => `[...document.querySelectorAll(${JSON.stringify(selector)})]
  .find((el) => el.offsetParent !== null && el.innerText && el.innerText.trim().toLowerCase() === ${JSON.stringify(text.toLowerCase())})`;
const byTextIncludes = (text, selector = "button, a") => `[...document.querySelectorAll(${JSON.stringify(selector)})]
  .find((el) => el.offsetParent !== null && el.innerText && el.innerText.toLowerCase().includes(${JSON.stringify(text.toLowerCase())}))`;

async function tapText(text, { exact = true } = {}) {
  const point = await elementCentre(exact ? byText(text) : byTextIncludes(text), `"${text}"`);
  await tap(point);
}

// Tactics top tabs: "Formation" also exists as a header button that opens
// the change-formation sheet, so tabs must be picked from the tab strip.
async function tapTab(tab) {
  const point = await elementCentre(
    `[...document.querySelectorAll("div.overflow-x-auto.border-b > button")]
      .find((b) => b.innerText.trim() === ${JSON.stringify(tab)})`,
    `"${tab}" tab`,
  );
  await tap(point);
}

async function fillInput(placeholder, value) {
  const ok = await cdp.eval(`(() => {
    const input = document.querySelector('input[placeholder=${JSON.stringify(placeholder)}]');
    if (!input) return false;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
    setter.call(input, ${JSON.stringify(value)});
    input.dispatchEvent(new Event("input", { bubbles: true }));
    return input.value === ${JSON.stringify(value)};
  })()`);
  assert(ok, `Could not fill input "${placeholder}"`);
}

// Summary of the persisted save, computed in-page (the world blob is MBs —
// never ship it over CDP whole).
async function readSaveSummary() {
  return cdp.eval(`new Promise((resolve) => {
    const req = indexedDB.open("fm-sim-db");
    req.onerror = () => resolve(null);
    req.onsuccess = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("saveWorld")) return resolve(null);
      const tx = db.transaction(["saveMeta", "saveWorld"], "readonly");
      const metasReq = tx.objectStore("saveMeta").getAll();
      metasReq.onsuccess = () => {
        const metas = metasReq.result || [];
        if (!metas.length) return resolve({ metaCount: 0 });
        const worldReq = tx.objectStore("saveWorld").get(metas[0].id);
        worldReq.onsuccess = () => {
          const w = worldReq.result;
          if (!w) return resolve({ metaCount: metas.length, world: null });
          resolve({
            metaCount: metas.length,
            clubName: metas[0].clubName,
            managerName: metas[0].managerName,
            clubs: Object.keys(w.clubs).length,
            userClubId: w.userClubId,
            styleId: w.activeTactic.tacticalStyleId,
            closingDown: w.activeTactic.outOfPossession.instructions.closingDown,
            customIn: w.activeTactic.inPossession.customPositions || null,
            customOut: w.activeTactic.outOfPossession.customPositions || null,
          });
        };
        worldReq.onerror = () => resolve(null);
      };
      metasReq.onerror = () => resolve(null);
    };
  })`);
}

async function waitForSave(predicate, label, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  let summary = null;
  while (Date.now() < deadline) {
    summary = await readSaveSummary().catch(() => null);
    if (summary && predicate(summary)) return summary;
    await sleep(400);
  }
  throw new Error(`Timed out waiting for saved state: ${label}. Last: ${JSON.stringify(summary)}`);
}

async function layoutSnapshot() {
  return cdp.eval(`(() => {
    const sidebar = document.querySelector('[data-testid="sidebar"]');
    const main = document.querySelector("main");
    const sr = sidebar ? sidebar.getBoundingClientRect() : null;
    const mr = main ? main.getBoundingClientRect() : null;
    return {
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
      docScrollWidth: document.documentElement.scrollWidth,
      bodyScrollWidth: document.body ? document.body.scrollWidth : 0,
      sidebarWidth: sr ? Math.round(sr.width) : null,
      sidebarRight: sr ? Math.round(sr.right) : null,
      mainRight: mr ? Math.round(mr.right) : null,
      railToggleVisible: (() => {
        const t = document.querySelector('[data-testid="rail-toggle"]');
        return !!t && t.offsetParent !== null;
      })(),
      railExpanded: sidebar ? sidebar.getAttribute("data-rail-expanded") : null,
    };
  })()`);
}

function assertNoHorizontalOverflow(snap, label) {
  assert(snap.docScrollWidth <= snap.innerWidth + 1,
    `${label}: page scrolls horizontally (${snap.docScrollWidth} > ${snap.innerWidth})`);
  assert(snap.bodyScrollWidth <= snap.innerWidth + 1,
    `${label}: body overflows horizontally (${snap.bodyScrollWidth} > ${snap.innerWidth})`);
  assert(snap.mainRight !== null && snap.mainRight <= snap.innerWidth + 1,
    `${label}: main column extends past viewport (${snap.mainRight} > ${snap.innerWidth})`);
}

// ---------------------------------------------------------------------------
// The journeys (sequential — one career, like a manager's first session)
// ---------------------------------------------------------------------------
const TACTICS_TABS = [
  ["Overview", "Team Play Style"],
  ["Formation", "Starting XI"],
  ["Instructions", "Attacking Width"],
  ["Player", "Player Instructions"],
  ["Set Pieces", "Corners"],
  ["Penalties", "Penalty takers"],
  ["Captains", "Pick your on-pitch leader"],
  ["Match Plans", "Match Plans"],
];

async function runJourneys() {
  await setViewport(390, 844); // phone portrait

  await journey("new career: manager -> league -> club -> home with alphabetical table", async () => {
    await goto("/");
    await waitFor("location.pathname.startsWith('/new-game')", "redirect to new career");
    await waitForText("New career");
    await fillInput("e.g. Alex", "Journey");
    await fillInput("e.g. Morgan", "Tester");
    await tapText("Next");
    await waitForText("Choose a league");
    await waitForText("Five countries, six divisions");
    await tapText("Premier League", { exact: false });
    await tapText("Next");
    await waitForText("Choose your club");
    const clubButtons = await cdp.eval(
      `[...document.querySelectorAll("button")].filter((b) => b.querySelector("span") && b.innerText.trim().length > 0 && b.closest(".grid")).length`,
    );
    assert(clubButtons === 20, `Premier League picker should list 20 clubs, saw ${clubButtons}`);
    await tapText("Arsenal");
    await tapText("Start career");
    await waitFor("location.pathname.startsWith('/home')", "home after career creation", 60000);
    await waitForText("League Table");
    await waitForText("Next Match");

    // Full table: 20 clubs, positions 1-20, nobody has played, Arsenal top
    // alphabetically (not pinned — the engine suite proves the ordering).
    await tapText("View Full Table");
    await waitForText("Full table");
    const rows = await cdp.eval(`[...document.querySelectorAll("table tbody tr")]
      .map((tr) => [...tr.querySelectorAll("td")].map((td) => td.innerText.trim()))
      .filter((cells) => cells.length >= 8)`);
    assert(rows.length === 20, `full table should have 20 rows, saw ${rows.length}`);
    assert(rows[0][0] === "1" && rows[19][0] === "20", "positions run 1-20");
    assert(rows[0][1].includes("Arsenal"), `Arsenal 1st pre-season, saw "${rows[0][1]}"`);
    assert(rows.every((r) => r[2] === "0" && r[7] === "0"), "everyone on P0 Pts0 pre-season");
    await tapText("Close");

    const summary = await waitForSave((s) => s.clubs === 120, "120-club world in IndexedDB");
    assert(summary.clubName === "Arsenal", `save is for Arsenal, saw ${summary.clubName}`);
    assert(summary.managerName === "Journey Tester", `manager saved, saw ${summary.managerName}`);
  });

  await journey("tactics: all eight tabs render", async () => {
    await tap(await elementCentre(`document.querySelector('a[title="Tactics"]')`, "Tactics nav"));
    await waitFor("location.pathname.startsWith('/tactics')", "tactics page");
    await waitForText("Team Play Style");
    for (const [tab, marker] of TACTICS_TABS) {
      await tapTab(tab);
      await waitForText(marker, 10000);
      if (tab === "Formation") {
        const discs = await cdp.eval(
          `document.querySelectorAll('[data-testid="formation-pitch"] [data-slot-index]').length`,
        );
        assert(discs === 11, `formation pitch should show 11 players, saw ${discs}`);
      }
    }
  });

  await journey("play style: applying Gegenpress rewires instructions and persists", async () => {
    await tapTab("Overview");
    await waitForText("Team Play Style");
    const card = await elementCentre(
      `[...document.querySelectorAll('[data-testid="style-picker"] button')]
        .find((b) => b.innerText.includes("Gegenpress"))`,
      "Gegenpress style card",
    );
    await tap(card);
    await waitForText("Playing Gegenpress");
    await tapTab("Instructions");
    await waitForText("Much More Often"); // Pressing: all-over, in manager language
    const summary = await waitForSave(
      (s) => s.styleId === "gegenpress" && s.closingDown === "all-over",
      "Gegenpress instructions autosaved",
    );
    assert(summary.styleId === "gegenpress");
  });

  await journey("tactics: dragging a player saves a custom shape that survives reload", async () => {
    await tapTab("Formation");
    await waitFor(`document.querySelector('[data-testid="formation-pitch"]')`, "formation pitch");
    // Drag the striker (slot 9 in 4-3-3) deeper and wider with real pointer
    // input, in steps so the drag threshold + move handlers engage.
    const start = await elementCentre(
      `document.querySelector('[data-testid="formation-pitch"] [data-slot-index="9"]')`,
      "striker disc",
    );
    const target = { x: start.x + 46, y: start.y + 64 };
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: start.x, y: start.y });
    await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: start.x, y: start.y, button: "left", clickCount: 1 });
    for (let i = 1; i <= 8; i++) {
      await cdp.send("Input.dispatchMouseEvent", {
        type: "mouseMoved",
        x: start.x + ((target.x - start.x) * i) / 8,
        y: start.y + ((target.y - start.y) * i) / 8,
        button: "left",
      });
      await sleep(40);
    }
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: target.x, y: target.y, button: "left", clickCount: 1 });
    await waitForText("Custom shape", 10000);
    const summary = await waitForSave(
      (s) => s.customIn && Object.keys(s.customIn).length >= 1,
      "custom position autosaved to IndexedDB",
    );
    const dragged = summary.customIn["9"] || Object.values(summary.customIn)[0];
    assert(dragged && Number.isFinite(dragged.x) && Number.isFinite(dragged.y),
      `custom coord persisted, saw ${JSON.stringify(summary.customIn)}`);

    // Reload: career + custom shape come back from IndexedDB untouched.
    await goto("/tactics/");
    await waitForText("Team Play Style", 30000);
    await tapTab("Formation");
    await waitForText("Custom shape", 10000);
    await waitForText("Reset positions", 10000);
  });

  await journey("save/reload: full reload restores the career from IndexedDB", async () => {
    await goto("/");
    await waitFor("location.pathname.startsWith('/home')", "auto-load back to home", 30000);
    await waitForText("League Table");
    const summary = await readSaveSummary();
    assert(summary && summary.metaCount >= 1 && summary.clubs === 120, "save intact after reload");
    assert(summary.styleId === "gegenpress", "style choice survived reload");
  });

  await journey("viewports: 390x844 portrait — no horizontal overflow, icon rail nav", async () => {
    await setViewport(390, 844);
    await goto("/home/");
    await waitForText("League Table");
    const snap = await layoutSnapshot();
    assert(snap.innerWidth === 390 && snap.innerHeight === 844, `portrait viewport, saw ${snap.innerWidth}x${snap.innerHeight}`);
    assertNoHorizontalOverflow(snap, "portrait home");
    assert(snap.sidebarWidth !== null && snap.sidebarWidth <= 72,
      `portrait nav is a slim rail, saw ${snap.sidebarWidth}px`);
    await goto("/tactics/");
    await waitForText("Team Play Style");
    assertNoHorizontalOverflow(await layoutSnapshot(), "portrait tactics");
  });

  await journey("viewports: rotate to 844x390 landscape — rail expands, pitch fits, no overflow", async () => {
    await setViewport(844, 390);
    await goto("/tactics/");
    await waitForText("Team Play Style", 30000);
    let snap = await layoutSnapshot();
    assert(snap.innerWidth === 844 && snap.innerHeight === 390, `landscape viewport, saw ${snap.innerWidth}x${snap.innerHeight}`);
    assertNoHorizontalOverflow(snap, "landscape tactics");
    assert(snap.sidebarWidth !== null && snap.sidebarWidth <= 64,
      `landscape nav collapses to icon rail, saw ${snap.sidebarWidth}px`);
    assert(snap.railToggleVisible, "rail expand toggle visible in landscape");

    await tap(await elementCentre(`document.querySelector('[data-testid="rail-toggle"]')`, "rail toggle"));
    await sleep(400); // width transition
    snap = await layoutSnapshot();
    assert(snap.railExpanded === "true", "rail reports expanded");
    assert(snap.sidebarWidth > 150, `expanded rail shows labels, saw ${snap.sidebarWidth}px`);
    assertNoHorizontalOverflow(snap, "landscape expanded rail");
    await tap(await elementCentre(`document.querySelector('[data-testid="rail-toggle"]')`, "rail toggle"));
    await sleep(400);

    await tapTab("Formation");
    await waitFor(`document.querySelector('[data-testid="formation-pitch"]')`, "landscape pitch");
    const pitch = await cdp.eval(`(() => {
      const el = document.querySelector('[data-testid="formation-pitch"]');
      const r = el.getBoundingClientRect();
      return { left: r.left, right: r.right, width: r.width, height: r.height, innerWidth: window.innerWidth };
    })()`);
    assert(pitch.width > pitch.height, `landscape pitch is horizontal (${Math.round(pitch.width)}x${Math.round(pitch.height)})`);
    assert(pitch.right <= pitch.innerWidth + 1, "pitch fits landscape width");
    assertNoHorizontalOverflow(await layoutSnapshot(), "landscape formation");
    await setViewport(390, 844);
  });

  // Regression journey: ServiceWorkerRegistrar used to add a window-load
  // listener inside useEffect, which a fast/cached load could beat —
  // register() was never called and offline mode silently never armed.
  // It now registers immediately when the document is already parsed.
  await journey("offline: app registers its service worker on load", async () => {
    await goto("/home/");
    await waitForText("League Table", 30000);
    const deadline = Date.now() + 20000;
    let registered = false;
    while (Date.now() < deadline && !registered) {
      registered = await cdp.eval(
        `navigator.serviceWorker.getRegistration().then((r) => !!r)`,
      );
      if (!registered) await sleep(500);
    }
    assert(registered, "no service worker registration 20s after load (readyState complete)");
  });

  await journey("offline: sw.js precache serves app and save with network off", async () => {
    await goto("/home/");
    await waitForText("League Table", 30000);
    // No manual registration: the worker under test is the one the app
    // itself registered (journey above), so precache + offline fallback
    // are proven end to end exactly as a manager would get them.
    await waitFor(
      `navigator.serviceWorker.controller`,
      "service worker controlling page", 30000,
    );
    const cached = await cdp.eval(`caches.keys().then(async (keys) => {
      let urls = [];
      for (const key of keys) {
        const cache = await caches.open(key);
        urls = urls.concat((await cache.keys()).map((r) => new URL(r.url).pathname));
      }
      return urls;
    })`);
    for (const route of ["/home", "/tactics", "/manifest.json"]) {
      assert(cached.some((u) => u === route || u === `${route}/`),
        `offline precache contains ${route} (saw ${cached.length} entries)`);
    }

    // Visit both routes once under the worker so their exact URLs
    // (trailing-slash export paths) are in the shell cache, as they would
    // be for a manager who has opened the app before going offline.
    await goto("/tactics/");
    await waitForText("Team Play Style", 30000);
    await goto("/home/");
    await waitForText("League Table", 30000);

    await cdp.send("Network.emulateNetworkConditions", {
      offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0,
    });
    try {
      await goto("/tactics/");
      await waitForText("Team Play Style", 30000);
      await goto("/home/");
      await waitForText("League Table", 30000);
      const summary = await readSaveSummary();
      assert(summary && summary.clubs === 120, "career still readable offline");
    } finally {
      await cdp.send("Network.emulateNetworkConditions", {
        offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1,
      });
    }
  });
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
async function main() {
  const chromePath = findChrome();
  if (!chromePath) {
    const message = "SKIP browser journeys: no Chromium found (set TOUCHLINE_CHROME, install chromium, or run `npx playwright install chromium`).";
    if (process.env.TOUCHLINE_REQUIRE_BROWSER === "1") {
      console.error(`✘ ${message}`);
      process.exit(1);
    }
    console.log(message);
    return;
  }
  if (!fs.existsSync(path.join(OUT_DIR, "index.html"))) {
    console.log("out/ missing — running `npm run build` first…");
    const build = spawnSync("npm", ["run", "build"], { cwd: ROOT, stdio: "inherit" });
    if (build.status !== 0) throw new Error("npm run build failed; cannot run browser journeys");
  }
  const { server, port } = await serveStatic();
  baseUrl = `http://127.0.0.1:${port}`;
  console.log(`Browser journeys: ${chromePath}\nServing out/ at ${baseUrl}`);
  const browser = await launchBrowser(chromePath);
  cdp = browser.page;
  try {
    await runJourneys();
  } finally {
    browser.proc.kill("SIGKILL");
    server.close();
    fs.rmSync(browser.userDataDir, { recursive: true, force: true });
  }
  const failed = results.filter((r) => !r.ok);
  console.log(
    `\nBrowser journeys: ${results.length - failed.length}/${results.length} passed`,
  );
  if (failed.length) process.exit(1);
}

main().catch((err) => {
  console.error(`Browser journey harness failed: ${err.stack || err.message}`);
  process.exit(1);
});
