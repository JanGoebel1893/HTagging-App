'use strict';

/* =========================================================================
   Keeper Tagging – Tagging-App für Handball-Torhüter
   Reines HTML/CSS/JS, Daten werden lokal im Browser (localStorage) gespeichert.
   ========================================================================= */

const STORAGE_KEY = 'htagging.v1';

const ZONES = [
  { id: 'RR', label: 'Rückraum' },
  { id: 'AU', label: 'Außen' },
  { id: 'KR', label: 'Kreis' },
  { id: '7M', label: '7-Meter' },
];
const ZONE_LABEL = Object.fromEntries(ZONES.map((z) => [z.id, z.label]));

// Torbereiche aus Sicht des Schützen (Blick aufs Tor)
const CELLS = [
  'Oben links', 'Oben Mitte', 'Oben rechts',
  'Mitte links', 'Mitte', 'Mitte rechts',
  'Unten links', 'Unten Mitte', 'Unten rechts',
];

const COURT = { scale: 20, width: 20, depth: 13 }; // Meter -> px (1 m = 20 px)
const SEVEN_M = { x: 10, y: 7 };

/* ---------------------------------------------------------------- Storage */

function load() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.games)) {
        parsed.games.forEach(migrateGame);
        parsed.scouting = Array.isArray(parsed.scouting) ? parsed.scouting : [];
        return parsed;
      }
    }
  } catch (e) {
    console.warn('Daten konnten nicht geladen werden', e);
  }
  return { version: 1, games: [], scouting: [] };
}

/* Spielstand wird aus Ereignissen berechnet:
   - eigene Tore: g.ownGoals (per Klick)
   - Gegentore: getaggte Würfe mit Ergebnis „Tor“ + g.oppExtra (Gegentore ohne Tagging,
     z. B. wenn der andere Torhüter im Tor stand).
   Ältere Spiele mit manuell eingetippten Ständen werden einmalig umgewandelt. */
function migrateGame(g) {
  g.shots = g.shots || [];
  g.timer = g.timer || { elapsed: 0, startedAt: null };
  if (Array.isArray(g.ownGoals) && Array.isArray(g.oppExtra)) return g;
  const n = (v) => (v === '' || v == null || isNaN(v) ? null : Math.max(0, parseInt(v, 10)));
  const ht = g.halftime || {}, ft = g.final || {};
  const h2Start = (g.halfLength || 30) * 60000;
  const mk = (count, half) => Array.from({ length: Math.max(0, count) }, () => ({ id: uid(), t: half === 1 ? 0 : h2Start, half }));
  const tagged = (h) => g.shots.filter((x) => x.result === 'goal' && (!h || x.half === h)).length;

  const htOwn = n(ht.own), ftOwn = n(ft.own), htOpp = n(ht.opp), ftOpp = n(ft.opp);
  const own1 = htOwn ?? 0;
  const own2 = ftOwn != null ? Math.max(0, ftOwn - own1) : 0;
  g.ownGoals = [...mk(own1, 1), ...mk(own2, 2)];

  const opp1 = htOpp != null ? Math.max(0, htOpp - tagged(1)) : 0;
  const opp2 = ftOpp != null ? Math.max(0, ftOpp - (htOpp ?? 0) - tagged(2)) : 0;
  g.oppExtra = [...mk(opp1, 1), ...mk(opp2, 2)];
  delete g.halftime;
  delete g.final;
  return g;
}

// Spielstand (half = 1 -> Halbzeitstand, sonst Gesamt)
function gameScore(g, half) {
  const inHalf = (e) => !half || e.half <= half;
  return {
    own: g.ownGoals.filter(inHalf).length,
    opp: g.shots.filter((x) => x.result === 'goal' && inHalf(x)).length + g.oppExtra.filter(inHalf).length,
  };
}

function save() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch (e) {
    toast('Speichern fehlgeschlagen – Speicher voll?', 'error');
  }
}

let data = load();
const ui = {
  pending: emptyPending(),
  statsFilter: 'ALL',
  scoutPlayer: 'ALL',
  scoutZone: 'ALL',
  scoutTeam: null,
  rosterEdit: false,
  ticker: null,
};

function emptyPending() {
  return { x: null, y: null, zone: null, cell: null, player: null, variant: null };
}

/* ---------------------------------------------------------------- Helpers */

const $ = (sel, root = document) => root.querySelector(sel);

function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

function todayISO() {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 10);
}

function fmtDate(iso) {
  if (!iso) return '–';
  const [y, m, d] = iso.split('-');
  return `${d}.${m}.${y}`;
}

function fmtTime(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function parseTime(str) {
  const m = String(str).trim().match(/^(\d{1,3})(?::(\d{1,2}))?$/);
  if (!m) return null;
  const min = parseInt(m[1], 10);
  const sec = m[2] ? parseInt(m[2], 10) : 0;
  if (sec > 59) return null;
  return (min * 60 + sec) * 1000;
}

function calc(shots) {
  const n = shots.length;
  const saves = shots.filter((s) => s.result === 'save').length;
  return { n, saves, goals: n - saves, rate: n ? saves / n : null };
}

function pct(rate) {
  return rate == null ? '–' : `${Math.round(rate * 100)}%`;
}

// Farbe abhängig von der Quote: rot (0 %) -> gelb (~35 %) -> grün (≥ 55 %)
function rateColor(rate, alpha = 1) {
  if (rate == null) return `rgba(148,163,184,${alpha * 0.25})`;
  const stops = [
    [0, [244, 63, 94]],
    [0.35, [245, 180, 60]],
    [0.55, [34, 197, 94]],
    [1, [16, 185, 129]],
  ];
  let a = stops[0], b = stops[stops.length - 1];
  for (let i = 0; i < stops.length - 1; i++) {
    if (rate >= stops[i][0] && rate <= stops[i + 1][0]) { a = stops[i]; b = stops[i + 1]; break; }
  }
  const t = b[0] === a[0] ? 0 : (rate - a[0]) / (b[0] - a[0]);
  const c = a[1].map((v, i) => Math.round(v + (b[1][i] - v) * t));
  return `rgba(${c[0]},${c[1]},${c[2]},${alpha})`;
}

function getGame(id) {
  return data.games.find((g) => g.id === id);
}

function gameElapsed(g) {
  const t = g.timer;
  return t.elapsed + (t.startedAt ? Date.now() - t.startedAt : 0);
}

function halfOf(game, ms) {
  return ms < (game.halfLength || 30) * 60000 ? 1 : 2;
}

function scoreStr(sc) {
  return `${sc.own} : ${sc.opp}`;
}

function toast(msg, type = '') {
  const el = $('#toast');
  el.textContent = msg;
  el.className = `toast show${type ? ' t-' + type : ''}`;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { el.className = 'toast'; }, 2200);
}

/* Automatische Zonen-Erkennung anhand der Wurfposition (in Metern).
   x: 0–20 (Spielfeldbreite), y: Abstand zur Torlinie. */
function zoneFor(x, y) {
  let d;
  if (x >= 8.5 && x <= 11.5) d = y;
  else {
    const px = x < 8.5 ? 8.5 : 11.5;
    d = Math.hypot(x - px, y);
  }
  if (x < 2.5 || x > 17.5 || ((x < 4.5 || x > 15.5) && y < 6)) return 'AU';
  if (d <= 7.6) return 'KR';
  return 'RR';
}

/* ------------------------------------------------------------------ Icons */

const ICONS = {
  play: '<path d="M7 4.5v15l12-7.5z" fill="currentColor"/>',
  pause: '<rect x="6" y="4.5" width="4" height="15" rx="1" fill="currentColor"/><rect x="14" y="4.5" width="4" height="15" rx="1" fill="currentColor"/>',
  reset: '<path d="M4 12a8 8 0 1 0 2.3-5.6M4 4v4.5h4.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
  back: '<path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>',
  plus: '<path d="M12 5v14M5 12h14" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>',
  chart: '<path d="M5 20V10M12 20V4M19 20v-7" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>',
  trash: '<path d="M4 7h16M9 7V4.5h6V7M6.5 7l1 13h9l1-13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>',
  download: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
  upload: '<path d="M12 16V5M7 10l5-5 5 5M5 20h14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
  table: '<rect x="4" y="5" width="16" height="14" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M4 10h16M10 10v9" stroke="currentColor" stroke-width="2"/>',
  undo: '<path d="M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>',
  ball: '<circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-width="2"/><path d="M4.5 9.5c4 1 11 1 15 0M4.5 14.5c4-1 11-1 15 0M12 4c-2.5 4-2.5 12 0 16" fill="none" stroke="currentColor" stroke-width="1.6"/>',
  print: '<path d="M7 9V4h10v5M7 17H5v-6a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v6h-2M7 14h10v6H7z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>',
  eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><circle cx="12" cy="12" r="3" fill="none" stroke="currentColor" stroke-width="2"/>',
  target: '<circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="4.5" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="1.2" fill="currentColor"/>',
  clock: '<circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 7.5V12l3 2" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
};

function icon(name, cls = '') {
  return `<svg class="ic ${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name] || ''}</svg>`;
}

/* ----------------------------------------------------------------- Router */

function route() {
  const h = location.hash.replace(/^#\/?/, '');
  const [view, id] = h.split('/');
  return { view: view || 'home', id };
}

function go(hash) {
  if (location.hash === hash) render();
  else location.hash = hash;
}

window.addEventListener('hashchange', () => {
  ui.pending = emptyPending();
  ui.rosterEdit = false;
  render();
  window.scrollTo({ top: 0 });
});

function render() {
  clearInterval(ui.ticker);
  ui.ticker = null;
  const r = route();
  const app = $('#app');

  if (r.view === 'game') {
    const g = getGame(r.id);
    if (!g) return go('#/');
    app.innerHTML = viewGame(g);
    startTicker(g);
  } else if (r.view === 'stats') {
    if (r.id === 'all') {
      app.innerHTML = viewStats(null);
    } else {
      const g = getGame(r.id);
      if (!g) return go('#/');
      app.innerHTML = viewStats(g);
    }
  } else if (r.view === 'scout') {
    if (!r.id) {
      app.innerHTML = viewScoutList();
    } else {
      const t = getTeam(r.id);
      if (!t) return go('#/scout');
      app.innerHTML = viewScout(t);
    }
  } else if (r.view === 'scoutstats') {
    const t = getTeam(r.id);
    if (!t) return go('#/scout');
    app.innerHTML = viewScoutStats(t);
  } else {
    app.innerHTML = viewHome();
  }
}

/* -------------------------------------------------------------- View: Home */

function viewHome() {
  const games = [...data.games].sort((a, b) => (b.date || '').localeCompare(a.date || '') || b.createdAt - a.createdAt);
  const allShots = data.games.flatMap((g) => g.shots);
  const tot = calc(allShots);

  const rows = games.map((g) => {
    const s = calc(g.shots);
    const zoneCells = ZONES.map((z) => {
      const zs = calc(g.shots.filter((x) => x.zone === z.id));
      return `<td class="num zone-col" data-label="${z.label}">${zs.n ? `<span class="rate-pill" style="--c:${rateColor(zs.rate)}">${pct(zs.rate)}</span><small>${zs.saves}/${zs.n}</small>` : '<span class="muted">–</span>'}</td>`;
    }).join('');
    return `
      <tr>
        <td data-label="Datum">${fmtDate(g.date)}</td>
        <td data-label="Gegner" class="strong">${esc(g.opponent) || '<span class="muted">Unbenannt</span>'}</td>
        <td class="num" data-label="Halbzeit">${scoreStr(gameScore(g, 1))}</td>
        <td class="num" data-label="Endstand">${scoreStr(gameScore(g))}</td>
        <td class="num" data-label="Würfe">${s.n}</td>
        <td class="num" data-label="Paraden">${s.saves}</td>
        <td class="num" data-label="Quote"><span class="rate-pill big" style="--c:${rateColor(s.rate)}">${pct(s.rate)}</span></td>
        ${zoneCells}
        <td class="actions">
          <a class="btn icon-btn ghost" href="#/game/${g.id}" title="Erfassen">${icon('edit')}</a>
          <a class="btn icon-btn ghost" href="#/stats/${g.id}" title="Statistik">${icon('chart')}</a>
          <button class="btn icon-btn ghost danger" data-action="delete-game" data-id="${g.id}" title="Löschen">${icon('trash')}</button>
        </td>
      </tr>`;
  }).join('');

  const totalZones = ZONES.map((z) => {
    const zs = calc(allShots.filter((x) => x.zone === z.id));
    return `<td class="num zone-col" data-label="${z.label}">${zs.n ? `<span class="rate-pill" style="--c:${rateColor(zs.rate)}">${pct(zs.rate)}</span><small>${zs.saves}/${zs.n}</small>` : '<span class="muted">–</span>'}</td>`;
  }).join('');

  const table = games.length ? `
    <div class="table-wrap">
      <table class="games-table">
        <thead>
          <tr>
            <th>Datum</th><th>Gegner</th><th class="num">Halbzeit</th><th class="num">Endstand</th>
            <th class="num">Würfe</th><th class="num">Paraden</th><th class="num">Quote</th>
            ${ZONES.map((z) => `<th class="num zone-col">${z.label}</th>`).join('')}
            <th></th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
        <tfoot>
          <tr>
            <td data-label="">Gesamt</td>
            <td data-label="Spiele">${games.length} Spiel${games.length === 1 ? '' : 'e'}</td>
            <td class="num" data-label="Halbzeit"></td><td class="num" data-label="Endstand"></td>
            <td class="num" data-label="Würfe">${tot.n}</td>
            <td class="num" data-label="Paraden">${tot.saves}</td>
            <td class="num" data-label="Quote"><span class="rate-pill big" style="--c:${rateColor(tot.rate)}">${pct(tot.rate)}</span></td>
            ${totalZones}
            <td class="actions"><a class="btn icon-btn ghost" href="#/stats/all" title="Gesamtstatistik">${icon('chart')}</a></td>
          </tr>
        </tfoot>
      </table>
    </div>` : `
    <div class="empty">
      <div class="empty-icon">${icon('ball')}</div>
      <h3>Noch keine Spiele erfasst</h3>
      <p>Lege dein erstes Spiel an und beginne mit dem Tagging der Würfe.</p>
      <button class="btn primary" data-action="new-game">${icon('plus')} Neues Spiel</button>
    </div>`;

  return `
    ${brandHeader(`
        <button class="btn ghost" data-action="import" title="Backup importieren">${icon('upload')}<span class="hide-sm">Import</span></button>
        <button class="btn ghost" data-action="export-json" title="Backup exportieren">${icon('download')}<span class="hide-sm">Backup</span></button>
        <button class="btn ghost" data-action="export-csv" title="Tabelle als CSV exportieren">${icon('table')}<span class="hide-sm">CSV</span></button>
        <button class="btn primary" data-action="new-game">${icon('plus')}<span>Neues Spiel</span></button>`)}
    ${mainTabs('games')}

    <section class="kpi-row">
      ${kpi('Spiele', data.games.length)}
      ${kpi('Würfe gesamt', tot.n)}
      ${kpi('Paraden', tot.saves, 'save')}
      ${kpi('Gegentore', tot.goals, 'goal')}
      ${kpi('Fangquote', pct(tot.rate), 'rate', tot.rate)}
    </section>

    <section class="card">
      <div class="card-head">
        <h2>Spielübersicht</h2>
        ${games.length ? `<a class="btn ghost sm" href="#/stats/all">${icon('chart')} Gesamtstatistik</a>` : ''}
      </div>
      ${table}
    </section>
    <p class="footnote">Alle Daten werden lokal auf diesem Gerät gespeichert. Nutze „Backup“, um sie zu sichern oder auf ein anderes Gerät zu übertragen.</p>
  `;
}

function brandHeader(actions) {
  return `
    <header class="topbar">
      <div class="brand">
        <img src="icon.svg" alt="" class="brand-logo" />
        <div>
          <h1>Keeper Tagging</h1>
          <p class="sub">Handball · Torhüter-Analyse</p>
        </div>
      </div>
      <div class="topbar-actions">${actions}</div>
    </header>`;
}

function kpi(label, value, kind = '', rate = null) {
  const style = kind === 'rate' ? ` style="--c:${rateColor(rate)}"` : '';
  return `<div class="kpi ${kind}"${style}><span class="kpi-label">${label}</span><span class="kpi-value">${value}</span></div>`;
}

/* -------------------------------------------------------------- View: Game */

function viewGame(g) {
  const s = calc(g.shots);
  const running = !!g.timer.startedAt;
  const el = gameElapsed(g);
  const p = ui.pending;
  const ready = p.zone && p.cell != null;
  const score = gameScore(g);

  return `
    <header class="topbar">
      <div class="brand">
        <a class="btn icon-btn ghost" href="#/" title="Zur Übersicht">${icon('back')}</a>
        <div>
          <h1 id="game-title">vs. ${esc(g.opponent) || 'Gegner'}</h1>
          <p class="sub">${fmtDate(g.date)} · Tagging</p>
        </div>
      </div>
      <div class="topbar-actions">
        <a class="btn ghost" href="#/stats/${g.id}">${icon('chart')}<span>Statistik</span></a>
      </div>
    </header>

    <div class="game-top">
      <section class="card timer-card ${running ? 'running' : ''}">
        <div class="timer-head">
          <span class="badge" id="half-badge">${halfOf(g, el)}. Halbzeit</span>
          <span class="timer-state">${running ? '<span class="dot-live"></span> läuft' : 'gestoppt'}</span>
        </div>
        <button class="timer-display" id="timer-display" data-action="edit-time" title="Zeit korrigieren">${fmtTime(el)}</button>
        <div class="timer-controls">
          <button class="btn ${running ? 'warn' : 'primary'} lg" data-action="toggle-timer">
            ${running ? icon('pause') + 'Stopp' : icon('play') + (el > 0 ? 'Weiter' : 'Start')}
          </button>
          <button class="btn ghost lg icon-only" data-action="reset-timer" title="Zeit zurücksetzen">${icon('reset')}</button>
        </div>
      </section>

      <section class="card meta-card">
        <div class="field-grid">
          <label class="field wide">
            <span>Gegner</span>
            <input type="text" data-field="opponent" value="${esc(g.opponent)}" placeholder="z. B. TV Musterstadt" />
          </label>
          <label class="field">
            <span>Datum</span>
            <input type="date" data-field="date" value="${esc(g.date)}" />
          </label>
          <label class="field">
            <span>HZ-Länge (Min.)</span>
            <input type="number" min="5" max="45" data-field="halfLength" value="${g.halfLength || 30}" />
          </label>
        </div>
      </section>

      <section class="card score-card">
        <div class="scoreboard">
          <div class="team own">
            <span class="team-name">Wir</span>
            <div class="team-ctrl">
              <button class="btn score-btn minus" data-action="score" data-team="own" data-delta="-1" title="Eigenes Tor entfernen" ${score.own ? '' : 'disabled'}>−</button>
              <span class="score-num">${score.own}</span>
              <button class="btn score-btn plus" data-action="score" data-team="own" data-delta="1" title="Eigenes Tor hinzufügen">+</button>
            </div>
          </div>
          <span class="score-sep">:</span>
          <div class="team opp">
            <span class="team-name">${esc(g.opponent) || 'Gegner'}</span>
            <div class="team-ctrl">
              <button class="btn score-btn minus" data-action="score" data-team="opp" data-delta="-1" title="Gegentor ohne Tagging entfernen" ${g.oppExtra.length ? '' : 'disabled'}>−</button>
              <span class="score-num">${score.opp}</span>
              <button class="btn score-btn plus" data-action="score" data-team="opp" data-delta="1" title="Gegentor ohne Tagging hinzufügen (z. B. anderer Torhüter)">+</button>
            </div>
          </div>
        </div>
        <p class="score-sub">
          Halbzeit <b>${scoreStr(gameScore(g, 1))}</b>
          · Gegentore: ${s.goals} getaggt${g.oppExtra.length ? ` + ${g.oppExtra.length} ohne Tagging` : ''}
        </p>
      </section>

      <section class="card live-card">
        <div class="ring-wrap">${ring(s.rate)}</div>
        <div class="live-stats">
          <div><span class="kpi-label">Würfe</span><b>${s.n}</b></div>
          <div class="save"><span class="kpi-label">Gehalten</span><b>${s.saves}</b></div>
          <div class="goal"><span class="kpi-label">Tore</span><b>${s.goals}</b></div>
        </div>
      </section>
    </div>

    <div class="tag-grid">
      <section class="card court-card">
        <div class="card-head">
          <h2><span class="step ${p.x != null || p.zone === '7M' ? 'done' : ''}">1</span> Wurfposition</h2>
          <span class="hint">Tippe auf die Position des Schützen</span>
        </div>
        ${courtSVG(g.shots, p, true)}
        <div class="card-head tight">
          <h3><span class="step ${p.zone ? 'done' : ''}">2</span> Wurfart</h3>
        </div>
        <div class="segmented" role="group" aria-label="Wurfart">
          ${ZONES.map((z) => `<button class="seg ${p.zone === z.id ? 'active' : ''}" data-action="set-zone" data-zone="${z.id}">${z.label}</button>`).join('')}
        </div>
      </section>

      <section class="card goal-card">
        <div class="card-head">
          <h2><span class="step ${p.cell != null ? 'done' : ''}">3</span> Torbereich</h2>
          <span class="hint">Sicht des Schützen</span>
        </div>
        ${goalView(g.shots, { pendingCell: p.cell, clickable: true })}
        <div class="legend">
          <span><i class="lg-dot save"></i>Gehalten</span>
          <span><i class="lg-dot goal"></i>Tor</span>
        </div>
        <div class="result-row">
          <button class="btn result save" data-action="save-shot" data-result="save" ${ready ? '' : 'disabled'}>${icon('check')} Gehalten</button>
          <button class="btn result goal" data-action="save-shot" data-result="goal" ${ready ? '' : 'disabled'}>${icon('ball')} Tor</button>
        </div>
        <p class="pending-info">${pendingText(p)}</p>
      </section>
    </div>

    <section class="card">
      <div class="card-head">
        <h2>Wurfprotokoll <span class="count">${g.shots.length}</span></h2>
        ${g.shots.length ? `<button class="btn ghost sm" data-action="undo">${icon('undo')} Letzten Wurf löschen</button>` : ''}
      </div>
      ${shotLog(g)}
    </section>
  `;
}

function pendingText(p) {
  const parts = [];
  parts.push(p.zone ? `<b>${ZONE_LABEL[p.zone]}</b>` : '<span class="muted">Wurfart wählen</span>');
  parts.push(p.cell != null ? `<b>${CELLS[p.cell]}</b>` : '<span class="muted">Torbereich wählen</span>');
  if (p.zone || p.cell != null || p.x != null) parts.push('<button class="link" data-action="clear-pending">zurücksetzen</button>');
  return parts.join(' · ');
}

function shotLog(g) {
  if (!g.shots.length) return '<p class="muted center pad">Noch keine Würfe erfasst.</p>';
  const items = [...g.shots].reverse().map((s, i) => `
    <li class="shot-item ${s.result}">
      <span class="shot-no">#${g.shots.length - i}</span>
      <span class="shot-time">${icon('clock')}${fmtTime(s.t)} <small>${s.half}. HZ</small></span>
      <span class="shot-zone">${ZONE_LABEL[s.zone]}</span>
      <span class="shot-cell">${CELLS[s.cell]}</span>
      <span class="shot-result">${s.result === 'save' ? 'Gehalten' : 'Tor'}</span>
      <button class="btn icon-btn ghost sm" data-action="toggle-result" data-id="${s.id}" title="Ergebnis umkehren">${icon('reset')}</button>
      <button class="btn icon-btn ghost sm danger" data-action="delete-shot" data-id="${s.id}" title="Wurf löschen">${icon('trash')}</button>
    </li>`).join('');
  return `<ul class="shot-log">${items}</ul>`;
}

function ring(rate) {
  const r = 42, c = 2 * Math.PI * r;
  const v = rate == null ? 0 : rate;
  return `
    <svg class="ring" viewBox="0 0 100 100">
      <circle cx="50" cy="50" r="${r}" class="ring-bg"/>
      <circle cx="50" cy="50" r="${r}" class="ring-fg" style="stroke:${rateColor(rate)}"
        stroke-dasharray="${(c * v).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 50 50)"/>
      <text x="50" y="49" class="ring-val">${pct(rate)}</text>
      <text x="50" y="66" class="ring-lbl">Quote</text>
    </svg>`;
}

/* ------------------------------------------------------------------ Court */

function courtSVG(shots, pending, interactive) {
  const S = COURT.scale;
  const W = COURT.width * S;
  const H = COURT.depth * S;
  const lp = 8.5 * S, rp = 11.5 * S;   // Torpfosten
  const r6 = 6 * S, r9 = 9 * S;
  const y9 = Math.sqrt(r9 * r9 - lp * lp); // Schnittpunkt 9-m-Linie mit Seitenlinie

  const markers = shots.filter((s) => s.x != null).map((s) =>
    `<circle class="mk ${s.result || (s.zone === '7M' ? 'seven' : 'neutral')}" cx="${s.x * S}" cy="${s.y * S}" r="6"/>`).join('');

  let pend = '';
  if (pending && pending.x != null) {
    pend = `<g class="mk-pending" transform="translate(${pending.x * S} ${pending.y * S})">
      <circle r="14" class="pulse"/><circle r="7"/></g>`;
  }

  return `
  <svg class="court ${interactive ? 'interactive' : ''}" ${interactive ? 'data-action="court"' : ''} viewBox="-6 -34 ${W + 12} ${H + 40}" role="img" aria-label="Spielfeld mit 6- und 9-Meter-Linie">
    <defs>
      <linearGradient id="floor" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#1d4a80"/><stop offset="1" stop-color="#173a66"/>
      </linearGradient>
      <linearGradient id="area" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#f59e0b" stop-opacity=".85"/><stop offset="1" stop-color="#ea7a0c" stop-opacity=".8"/>
      </linearGradient>
      <pattern id="net" width="6" height="6" patternUnits="userSpaceOnUse">
        <path d="M0 0L6 6M6 0L0 6" stroke="#ffffff" stroke-opacity=".25" stroke-width=".7"/>
      </pattern>
    </defs>
    <rect x="0" y="0" width="${W}" height="${H}" rx="4" fill="url(#floor)"/>
    <path class="zone-area" d="M ${lp - r6} 0 A ${r6} ${r6} 0 0 0 ${lp} ${r6} L ${rp} ${r6} A ${r6} ${r6} 0 0 0 ${rp + r6} 0 Z" fill="url(#area)"/>
    <path class="line" d="M ${lp - r6} 0 A ${r6} ${r6} 0 0 0 ${lp} ${r6} L ${rp} ${r6} A ${r6} ${r6} 0 0 0 ${rp + r6} 0"/>
    <path class="line dashed" d="M 0 ${y9} A ${r9} ${r9} 0 0 0 ${lp} ${r9} L ${rp} ${r9} A ${r9} ${r9} 0 0 0 ${W} ${y9}"/>
    <line class="line" x1="${9.5 * S}" y1="${7 * S}" x2="${10.5 * S}" y2="${7 * S}"/>
    <line class="line thin" x1="${9.85 * S}" y1="${4 * S}" x2="${10.15 * S}" y2="${4 * S}"/>
    <line class="line" x1="0" y1="0" x2="${W}" y2="0"/>
    <text class="court-lbl" x="${W / 2 + 46}" y="${6 * S - 8}">6 m</text>
    <text class="court-lbl" x="${W / 2 + 46}" y="${9 * S - 8}">9 m</text>
    <text class="court-lbl small" x="${W / 2 + 22}" y="${7 * S + 3}">7 m</text>
    <rect x="${lp}" y="-20" width="${rp - lp}" height="20" fill="url(#net)" stroke="#fff" stroke-opacity=".5"/>
    <rect x="${lp - 4}" y="-22" width="4" height="22" class="post"/>
    <rect x="${rp}" y="-22" width="4" height="22" class="post"/>
    ${markers}
    ${pend}
  </svg>`;
}

/* ------------------------------------------------------------------- Goal */

function goalView(shots, opts = {}) {
  const { pendingCell = null, clickable = false, heat = false, dist = false, scout = false, seven = false } = opts;
  const maxN = Math.max(1, ...CELLS.map((_, i) => shots.filter((s) => s.cell === i).length));
  const cells = CELLS.map((name, i) => {
    const cs = shots.filter((s) => s.cell === i);
    const st = calc(cs);
    let inner;
    if (dist) {
      const share = shots.length ? st.n / shots.length : 0;
      inner = `
        <span class="cell-rate">${st.n ? Math.round(share * 100) + '%' : '–'}</span>
        <span class="cell-count">${st.n ? `${st.n} Wurf${st.n === 1 ? '' : 'e'}` : 'keine Würfe'}</span>`;
    } else if (heat) {
      inner = `
        <span class="cell-rate">${pct(st.rate)}</span>
        <span class="cell-count">${st.n ? `${st.saves}/${st.n} gehalten` : 'keine Würfe'}</span>`;
    } else {
      const dots = cs.slice(-12).map((s) => `<i class="dot ${scout ? (s.zone === '7M' ? 'seven' : 'neutral') : s.result}"></i>`).join('');
      const mini = scout ? `<b>${st.n}</b>` : `<b class="s">${st.saves}</b>/<b class="g">${st.goals}</b>`;
      inner = `
        <span class="cell-dots">${dots}</span>
        ${st.n ? `<span class="cell-mini">${mini}</span>` : ''}`;
    }
    let style = heat ? ` style="--heat:${rateColor(st.rate, st.n ? 0.55 : 0.12)}"` : '';
    if (dist) {
      const a = st.n ? 0.15 + 0.7 * (st.n / maxN) : 0;
      style = ` style="--heat:${seven ? `rgba(251,146,60,${a})` : `rgba(56,189,248,${a})`}"`;
    }
    const tag = clickable ? 'button' : 'div';
    const act = clickable ? ` data-action="set-cell" data-cell="${i}"` : '';
    return `<${tag} class="goal-cell ${pendingCell === i ? 'selected' : ''} ${heat || dist ? 'heat' : ''}"${act}${style} title="${name}" aria-label="${name}">${inner}</${tag}>`;
  }).join('');

  return `
    <div class="goal-frame">
      <div class="goal-post left"></div>
      <div class="goal-bar"></div>
      <div class="goal-post right"></div>
      <div class="goal-net">${cells}</div>
    </div>`;
}

/* ------------------------------------------------------------- View: Stats */

function viewStats(g) {
  const games = g ? [g] : data.games;
  const allShots = games.flatMap((x) => x.shots);
  const f = ui.statsFilter;
  const shots = f === 'ALL' ? allShots : allShots.filter((s) => s.zone === f);
  const s = calc(allShots);

  const title = g ? `vs. ${esc(g.opponent) || 'Gegner'}` : 'Gesamtstatistik';
  const sub = g
    ? `${fmtDate(g.date)} · Halbzeit ${scoreStr(gameScore(g, 1))} · Endstand ${scoreStr(gameScore(g))}`
    : `${games.length} Spiel${games.length === 1 ? '' : 'e'}`;

  // Wurfpositionen
  const zoneRows = ZONES.map((z) => {
    const zs = calc(allShots.filter((x) => x.zone === z.id));
    return statRow(z.label, zs);
  }).join('');

  // Torbereiche
  const cellRows = CELLS.map((name, i) => statRow(name, calc(shots.filter((x) => x.cell === i)))).join('');

  // Halbzeiten
  const halfRows = [1, 2].map((h) => statRow(`${h}. Halbzeit`, calc(allShots.filter((x) => x.half === h)))).join('');

  // Matrix Wurfart × Torbereich-Höhe
  const filterChips = [{ id: 'ALL', label: 'Alle' }, ...ZONES].map((z) =>
    `<button class="chip ${f === z.id ? 'active' : ''}" data-action="stats-filter" data-zone="${z.id}">${z.label}</button>`).join('');

  const fStats = calc(shots);

  return `
    <header class="topbar">
      <div class="brand">
        <a class="btn icon-btn ghost" href="${g ? `#/game/${g.id}` : '#/'}" title="Zurück">${icon('back')}</a>
        <div>
          <h1>${title}</h1>
          <p class="sub">${sub}</p>
        </div>
      </div>
      <div class="topbar-actions">
        ${g ? `<a class="btn ghost" href="#/game/${g.id}">${icon('edit')}<span class="hide-sm">Erfassen</span></a>` : ''}
        <a class="btn ghost" href="#/">${icon('table')}<span class="hide-sm">Übersicht</span></a>
        <button class="btn ghost" data-action="print">${icon('print')}<span class="hide-sm">Drucken</span></button>
      </div>
    </header>

    <section class="kpi-row stats-kpis">
      <div class="kpi ring-kpi">${ring(s.rate)}</div>
      ${kpi('Würfe', s.n)}
      ${kpi('Gehalten', s.saves, 'save')}
      ${kpi('Gegentore', s.goals, 'goal')}
      ${g ? kpi('Halbzeit', scoreStr(gameScore(g, 1))) : kpi('Spiele', games.length)}
      ${g ? kpi('Endstand', scoreStr(gameScore(g))) : kpi('Ø Würfe / Spiel', games.length ? (s.n / games.length).toFixed(1).replace('.', ',') : '–')}
    </section>

    <section class="card">
      <div class="card-head">
        <h2>Wurfpositionen</h2>
      </div>
      <table class="stat-table">
        <thead><tr><th>Position</th><th class="num">Würfe</th><th class="num">Gehalten</th><th class="num">Tore</th><th class="bar-col">Quote</th></tr></thead>
        <tbody>${zoneRows}</tbody>
        <tfoot>${statRow('Gesamt', s)}</tfoot>
      </table>
    </section>

    <div class="filter-bar">
      <span class="muted">Filter Wurfart:</span>
      <div class="chips">${filterChips}</div>
      <span class="filter-sum">${fStats.n} Würfe · ${pct(fStats.rate)}</span>
    </div>

    <div class="tag-grid">
      <section class="card">
        <div class="card-head"><h2>Torbereiche – Quote</h2><span class="hint">Sicht des Schützen</span></div>
        ${goalView(shots, { heat: true })}
      </section>
      <section class="card">
        <div class="card-head"><h2>Wurfpositionen – Karte</h2>
          <div class="legend inline"><span><i class="lg-dot save"></i>Gehalten</span><span><i class="lg-dot goal"></i>Tor</span></div>
        </div>
        ${courtSVG(shots, null, false)}
      </section>
    </div>

    <div class="tag-grid">
      <section class="card">
        <div class="card-head"><h2>Quadrate</h2>${f !== 'ALL' ? `<span class="badge">${ZONE_LABEL[f]}</span>` : ''}</div>
        <table class="stat-table">
          <thead><tr><th>Torbereich</th><th class="num">Würfe</th><th class="num">Gehalten</th><th class="num">Tore</th><th class="bar-col">Quote</th></tr></thead>
          <tbody>${cellRows}</tbody>
        </table>
      </section>
      <section class="card">
        <div class="card-head"><h2>Halbzeiten</h2></div>
        <table class="stat-table">
          <thead><tr><th>Abschnitt</th><th class="num">Würfe</th><th class="num">Gehalten</th><th class="num">Tore</th><th class="bar-col">Quote</th></tr></thead>
          <tbody>${halfRows}</tbody>
        </table>
        <div class="card-head" style="margin-top:1.25rem"><h2>Wurfart × Torhöhe</h2></div>
        ${zoneHeightMatrix(allShots)}
      </section>
    </div>
  `;
}

function statRow(label, st) {
  const w = st.rate == null ? 0 : Math.round(st.rate * 100);
  return `
    <tr>
      <td>${label}</td>
      <td class="num">${st.n}</td>
      <td class="num save-txt">${st.saves}</td>
      <td class="num goal-txt">${st.goals}</td>
      <td class="bar-col">
        <div class="bar-wrap">
          <div class="bar"><div class="bar-fill" style="width:${w}%;background:${rateColor(st.rate)}"></div></div>
          <span class="bar-val">${pct(st.rate)}</span>
        </div>
      </td>
    </tr>`;
}

function zoneHeightMatrix(shots) {
  const rows = ['Oben', 'Mitte', 'Unten'];
  const head = `<tr><th></th>${rows.map((r) => `<th class="num">${r}</th>`).join('')}</tr>`;
  const body = ZONES.map((z) => {
    const cells = rows.map((_, ri) => {
      const st = calc(shots.filter((s) => s.zone === z.id && Math.floor(s.cell / 3) === ri));
      return `<td class="num"><span class="rate-pill" style="--c:${rateColor(st.rate)}">${pct(st.rate)}</span><small>${st.n ? `${st.saves}/${st.n}` : ''}</small></td>`;
    }).join('');
    return `<tr><td>${z.label}</td>${cells}</tr>`;
  }).join('');
  return `<table class="stat-table matrix">${head}${body}</table>`;
}

/* ========================================================================
   Gegner-Scouting: Wurfbilder der nächsten Gegner erstellen
   ======================================================================== */

const SCOUT_ZONES = [
  { id: 'RR', label: 'Rückraum' },
  { id: 'AU', label: 'Außen' },
  { id: 'KR', label: 'Kreis' },
  { id: 'GS', label: 'Gegenstoß' },
  { id: '7M', label: '7-Meter' },
];
ZONE_LABEL.GS = 'Gegenstoß';
const VARIANTS = ['Sprungwurf', 'Schlagwurf', 'Hüftwurf', 'Heber', 'Dreher', 'Aufsetzer'];

function getTeam(id) {
  return data.scouting.find((t) => t.id === id);
}

function currentTeam() {
  const r = route();
  return r.view === 'scout' || r.view === 'scoutstats' ? getTeam(r.id) : null;
}

function sortedPlayers(t) {
  return [...t.players].sort((a, b) => (parseInt(a.number, 10) || 999) - (parseInt(b.number, 10) || 999) || a.name.localeCompare(b.name));
}

function playerLabel(p) {
  if (!p) return 'Unbekannt';
  return `${p.number !== '' && p.number != null ? `#${esc(p.number)} ` : ''}${esc(p.name)}`.trim() || 'Spieler';
}

function mainTabs(active) {
  return `
    <nav class="main-tabs" aria-label="Bereiche">
      <a href="#/" class="${active === 'games' ? 'active' : ''}">${icon('table')} Eigene Spiele</a>
      <a href="#/scout" class="${active === 'scout' ? 'active' : ''}">${icon('eye')} Gegner-Scouting</a>
    </nav>`;
}

// Häufigster Torbereich
function favCell(shots) {
  if (!shots.length) return '–';
  const counts = CELLS.map((_, i) => shots.filter((s) => s.cell === i).length);
  const max = Math.max(...counts);
  const idx = counts.map((c, i) => (c === max ? i : -1)).filter((i) => i >= 0);
  return `${idx.map((i) => CELLS[i]).join(' / ')} <small class="muted">${Math.round((max / shots.length) * 100)}%</small>`;
}

/* ---------------------------------------------------------- Team-Übersicht */

function viewScoutList() {
  const teams = [...data.scouting].sort((a, b) => b.createdAt - a.createdAt);
  const cards = teams.map((t) => {
    const n7 = t.shots.filter((s) => s.zone === '7M').length;
    return `
      <article class="team-card">
        <div class="team-card-main">
          <div class="team-avatar">${esc((t.name || '?').trim().charAt(0).toUpperCase())}</div>
          <div>
            <h3>${esc(t.name) || 'Unbenannt'}</h3>
            <p class="muted">${t.players.length} Spieler · ${t.shots.length - n7}&nbsp;Feldwürfe · ${n7}&nbsp;×&nbsp;7m</p>
          </div>
        </div>
        <div class="team-card-actions">
          <a class="btn primary sm" href="#/scout/${t.id}">${icon('edit')} Erfassen</a>
          <a class="btn ghost sm" href="#/scoutstats/${t.id}">${icon('target')} Wurfbilder</a>
          <button class="btn icon-btn ghost sm danger" data-action="delete-team" data-id="${t.id}" title="Team löschen">${icon('trash')}</button>
        </div>
      </article>`;
  }).join('');

  return `
    ${brandHeader(`<button class="btn primary" data-action="new-team">${icon('plus')}<span>Neues Team</span></button>`)}
    ${mainTabs('scout')}
    <section class="card">
      <div class="card-head">
        <h2>Gegner-Teams</h2>
        <span class="hint">Wurfbilder für die Spielvorbereitung</span>
      </div>
      ${teams.length ? `<div class="team-grid">${cards}</div>` : `
        <div class="empty">
          <div class="empty-icon">${icon('eye')}</div>
          <h3>Noch keine Gegner gescoutet</h3>
          <p>Lege ein Gegner-Team mit Kader an und erfasse die Würfe z. B. beim Videostudium.</p>
          <button class="btn primary" data-action="new-team">${icon('plus')} Neues Team</button>
        </div>`}
    </section>`;
}

/* ---------------------------------------------------------------- Erfassen */

function viewScout(t) {
  const p = ui.pending;
  const players = sortedPlayers(t);
  const sel = players.find((x) => x.id === p.player);
  const ready = sel && p.zone && p.cell != null;
  const shown = sel ? t.shots.filter((s) => s.playerId === sel.id) : [];
  const shownField = shown.filter((s) => s.zone !== '7M');
  const goalShots = p.zone === '7M' ? shown.filter((s) => s.zone === '7M') : shownField;

  const chips = players.map((pl) => {
    const n = t.shots.filter((s) => s.playerId === pl.id).length;
    return `<button class="player-chip ${p.player === pl.id ? 'active' : ''} ${ui.rosterEdit ? 'editing' : ''}"
      data-action="${ui.rosterEdit ? 'edit-player' : 'pick-player'}" data-id="${pl.id}">
      <span class="pc-num">${esc(pl.number) || '–'}</span>
      <span class="pc-name">${esc(pl.name) || 'Spieler'}</span>
      ${ui.rosterEdit ? icon('edit', 'pc-ic') : (n ? `<span class="pc-count">${n}</span>` : '')}
    </button>`;
  }).join('');

  return `
    <header class="topbar">
      <div class="brand">
        <a class="btn icon-btn ghost" href="#/scout" title="Zur Team-Übersicht">${icon('back')}</a>
        <div>
          <h1 id="team-title">${esc(t.name) || 'Gegner'}</h1>
          <p class="sub">Scouting · Würfe erfassen</p>
        </div>
      </div>
      <div class="topbar-actions">
        <a class="btn ghost" href="#/scoutstats/${t.id}">${icon('target')}<span>Wurfbilder</span></a>
      </div>
    </header>

    <section class="card">
      <div class="card-head">
        <h2><span class="step ${sel ? 'done' : ''}">1</span> Schütze</h2>
        <div class="card-head-actions">
          <label class="team-name-field"><span class="muted">Team</span>
            <input type="text" data-tfield="name" value="${esc(t.name)}" placeholder="Teamname" />
          </label>
          ${players.length ? `<button class="btn ghost sm ${ui.rosterEdit ? 'on' : ''}" data-action="toggle-roster-edit">${icon('edit')} ${ui.rosterEdit ? 'Fertig' : 'Kader bearbeiten'}</button>` : ''}
          <button class="btn sm" data-action="add-player">${icon('plus')} Spieler</button>
        </div>
      </div>
      ${players.length
        ? `<div class="player-chips">${chips}</div>${ui.rosterEdit ? '<p class="hint" style="margin:10px 0 0">Tippe auf einen Spieler, um ihn zu bearbeiten oder zu löschen.</p>' : ''}`
        : '<p class="muted">Lege zuerst den Kader an: <button class="link" data-action="add-player">Spieler hinzufügen</button></p>'}
    </section>

    <div class="tag-grid">
      <section class="card court-card">
        <div class="card-head">
          <h2><span class="step ${p.x != null || p.zone === '7M' ? 'done' : ''}">2</span> Wurfposition</h2>
          <span class="hint">${sel ? `Bisherige Würfe von ${playerLabel(sel)}` : 'Tippe auf die Position des Schützen'}</span>
        </div>
        ${courtSVG(shownField, p, true)}
        <div class="card-head tight"><h3><span class="step ${p.zone ? 'done' : ''}">3</span> Wurfart</h3></div>
        <div class="segmented five" role="group" aria-label="Wurfart">
          ${SCOUT_ZONES.map((z) => `<button class="seg ${p.zone === z.id ? 'active' : ''}" data-action="set-zone" data-zone="${z.id}">${z.label}</button>`).join('')}
        </div>
        <div class="card-head tight"><h3>Wurfvariante <small class="muted">(optional)</small></h3></div>
        <div class="chips">
          ${VARIANTS.map((v) => `<button class="chip ${p.variant === v ? 'active' : ''}" data-action="set-variant" data-variant="${v}">${v}</button>`).join('')}
        </div>
      </section>

      <section class="card goal-card">
        <div class="card-head">
          <h2><span class="step ${p.cell != null ? 'done' : ''}">4</span> Torbereich</h2>
          <span class="hint">Sicht des Schützen${sel ? ` · ${p.zone === '7M' ? '7-Meter' : 'Feldwürfe'} von ${playerLabel(sel)}` : ''}</span>
        </div>
        ${goalView(goalShots, { pendingCell: p.cell, clickable: true, scout: true })}
        <button class="btn primary result-wide" data-action="scout-save" ${ready ? '' : 'disabled'}>${icon('check')} Wurf speichern</button>
        <p class="pending-info">${scoutPendingText(p, sel)}</p>
      </section>
    </div>

    <section class="card">
      <div class="card-head">
        <h2>Erfasste Würfe <span class="count">${t.shots.length}</span></h2>
        ${t.shots.length ? `<button class="btn ghost sm" data-action="scout-undo">${icon('undo')} Letzten Wurf löschen</button>` : ''}
      </div>
      ${scoutLog(t)}
    </section>`;
}

function scoutPendingText(p, sel) {
  const parts = [
    sel ? `<b>${playerLabel(sel)}</b>` : '<span class="muted">Schütze wählen</span>',
    p.zone ? `<b>${ZONE_LABEL[p.zone]}</b>` : '<span class="muted">Wurfart wählen</span>',
    p.cell != null ? `<b>${CELLS[p.cell]}</b>` : '<span class="muted">Torbereich wählen</span>',
  ];
  if (p.variant) parts.push(`<b>${p.variant}</b>`);
  if (sel || p.zone || p.cell != null || p.x != null || p.variant) parts.push('<button class="link" data-action="clear-pending">zurücksetzen</button>');
  return parts.join(' · ');
}

function scoutLog(t) {
  if (!t.shots.length) return '<p class="muted center pad">Noch keine Würfe erfasst.</p>';
  const items = [...t.shots].reverse().slice(0, 200).map((s, i) => {
    const pl = t.players.find((x) => x.id === s.playerId);
    return `
      <li class="shot-item scout ${s.zone === '7M' ? 'seven' : 'neutral'}">
        <span class="shot-no">#${t.shots.length - i}</span>
        <span class="shot-player">${playerLabel(pl)}</span>
        <span class="shot-zone">${ZONE_LABEL[s.zone]}</span>
        <span class="shot-cell">${CELLS[s.cell]}</span>
        <span class="shot-variant muted">${s.variant || ''}</span>
        <button class="btn icon-btn ghost sm danger" data-action="scout-delete-shot" data-id="${s.id}" title="Wurf löschen">${icon('trash')}</button>
      </li>`;
  }).join('');
  return `<ul class="shot-log">${items}</ul>`;
}

/* -------------------------------------------------------------- Wurfbilder */

function viewScoutStats(t) {
  if (ui.scoutTeam !== t.id) { ui.scoutTeam = t.id; ui.scoutPlayer = 'ALL'; ui.scoutZone = 'ALL'; }
  const players = sortedPlayers(t);
  if (ui.scoutPlayer !== 'ALL' && !players.some((p) => p.id === ui.scoutPlayer)) ui.scoutPlayer = 'ALL';
  const sel = players.find((p) => p.id === ui.scoutPlayer);
  const shots = sel ? t.shots.filter((s) => s.playerId === sel.id) : t.shots;
  const sevens = shots.filter((s) => s.zone === '7M');
  const fieldAll = shots.filter((s) => s.zone !== '7M');
  const field = ui.scoutZone === 'ALL' ? fieldAll : fieldAll.filter((s) => s.zone === ui.scoutZone);

  const playerChips = [`<button class="chip ${!sel ? 'active' : ''}" data-action="scout-player" data-id="ALL">Ganzes Team <small>${t.shots.length}</small></button>`,
    ...players.map((p) => `<button class="chip ${sel && sel.id === p.id ? 'active' : ''}" data-action="scout-player" data-id="${p.id}">${playerLabel(p)} <small>${t.shots.filter((s) => s.playerId === p.id).length}</small></button>`)].join('');

  const zoneChips = [{ id: 'ALL', label: 'Alle' }, ...SCOUT_ZONES.filter((z) => z.id !== '7M')].map((z) =>
    `<button class="chip sm ${ui.scoutZone === z.id ? 'active' : ''}" data-action="scout-zone" data-zone="${z.id}">${z.label}</button>`).join('');

  const zoneRows = SCOUT_ZONES.filter((z) => z.id !== '7M').map((z) => shareRow(z.label, fieldAll.filter((s) => s.zone === z.id).length, fieldAll.length)).join('');
  const variantRows = [...VARIANTS, null].map((v) => {
    const n = shots.filter((s) => (s.variant || null) === v).length;
    return v === null && !n ? '' : shareRow(v || 'ohne Angabe', n, shots.length);
  }).join('');

  const rosterRows = players.map((p) => {
    const ps = t.shots.filter((s) => s.playerId === p.id);
    const pf = ps.filter((s) => s.zone !== '7M');
    const p7 = ps.filter((s) => s.zone === '7M');
    const zc = SCOUT_ZONES.filter((z) => z.id !== '7M').map((z) => [z.label, pf.filter((s) => s.zone === z.id).length]).sort((a, b) => b[1] - a[1]);
    return `
      <tr class="clickable" data-action="scout-player" data-id="${p.id}">
        <td class="strong">${esc(p.number) || '–'}</td>
        <td>${esc(p.name) || '–'}</td>
        <td class="num">${pf.length}</td>
        <td>${pf.length ? zc[0][0] : '–'}</td>
        <td>${favCell(pf)}</td>
        <td class="num">${p7.length}</td>
        <td>${favCell(p7)}</td>
      </tr>`;
  }).join('');

  return `
    <header class="topbar">
      <div class="brand">
        <a class="btn icon-btn ghost" href="#/scout" title="Zur Team-Übersicht">${icon('back')}</a>
        <div>
          <h1>Wurfbilder · ${esc(t.name) || 'Gegner'}</h1>
          <p class="sub">${sel ? playerLabel(sel) : 'Ganzes Team'} · ${shots.length} Würfe</p>
        </div>
      </div>
      <div class="topbar-actions">
        <a class="btn ghost" href="#/scout/${t.id}">${icon('edit')}<span class="hide-sm">Erfassen</span></a>
        <button class="btn ghost" data-action="print">${icon('print')}<span class="hide-sm">Drucken</span></button>
      </div>
    </header>

    <div class="filter-bar">
      <span class="muted">Spieler:</span>
      <div class="chips">${playerChips}</div>
    </div>

    <section class="kpi-row four">
      ${kpi('Feldwürfe', fieldAll.length)}
      ${kpi('7-Meter', sevens.length, 'seven')}
      <div class="kpi wide-kpi"><span class="kpi-label">Lieblingsecke Feld</span><span class="kpi-value sm">${favCell(fieldAll)}</span></div>
      <div class="kpi wide-kpi seven"><span class="kpi-label">Lieblingsecke 7-Meter</span><span class="kpi-value sm">${favCell(sevens)}</span></div>
    </section>

    <div class="tag-grid even">
      <section class="card">
        <div class="card-head">
          <h2>Wurfbild Feldwürfe</h2>
          <span class="hint">${field.length} Würfe · Sicht des Schützen</span>
        </div>
        <div class="chips" style="margin-bottom:14px">${zoneChips}</div>
        ${goalView(field, { dist: true })}
      </section>
      <section class="card">
        <div class="card-head">
          <h2>Wurfbild 7-Meter</h2>
          <span class="hint">${sevens.length} Würfe · Sicht des Schützen</span>
        </div>
        ${goalView(sevens, { dist: true, seven: true })}
      </section>
    </div>

    <div class="tag-grid even">
      <section class="card">
        <div class="card-head"><h2>Wurfpositionen</h2><span class="hint">Feldwürfe${ui.scoutZone !== 'ALL' ? ` · ${ZONE_LABEL[ui.scoutZone]}` : ''}</span></div>
        ${courtSVG(field, null, false)}
      </section>
      <section class="card">
        <div class="card-head"><h2>Wurfart</h2><span class="hint">Feldwürfe</span></div>
        <table class="stat-table">
          <thead><tr><th>Wurfart</th><th class="num">Würfe</th><th class="bar-col">Anteil</th></tr></thead>
          <tbody>${zoneRows}</tbody>
        </table>
        <div class="card-head" style="margin-top:1.25rem"><h2>Wurfvariante</h2><span class="hint">alle Würfe</span></div>
        <table class="stat-table">
          <thead><tr><th>Variante</th><th class="num">Würfe</th><th class="bar-col">Anteil</th></tr></thead>
          <tbody>${variantRows}</tbody>
        </table>
      </section>
    </div>

    <section class="card">
      <div class="card-head"><h2>Kader-Übersicht</h2><span class="hint">Zeile antippen = Wurfbild des Spielers</span></div>
      ${players.length ? `
      <div class="table-wrap">
        <table class="stat-table roster-table">
          <thead><tr><th>Nr.</th><th>Name</th><th class="num">Feldwürfe</th><th>Hauptposition</th><th>Lieblingsecke Feld</th><th class="num">7-Meter</th><th>Lieblingsecke 7m</th></tr></thead>
          <tbody>${rosterRows}</tbody>
        </table>
      </div>` : '<p class="muted">Noch keine Spieler angelegt.</p>'}
    </section>`;
}

function shareRow(label, n, total) {
  const share = total ? n / total : 0;
  return `
    <tr>
      <td>${label}</td>
      <td class="num">${n}</td>
      <td class="bar-col">
        <div class="bar-wrap">
          <div class="bar"><div class="bar-fill" style="width:${Math.round(share * 100)}%;background:var(--grad)"></div></div>
          <span class="bar-val">${total ? Math.round(share * 100) + '%' : '–'}</span>
        </div>
      </td>
    </tr>`;
}

/* ------------------------------------------------------------------ Modals */

function teamModal() {
  openModal(`
    <h2>Neues Gegner-Team</h2>
    <label class="field">
      <span>Teamname</span>
      <input name="name" type="text" required placeholder="z. B. HSG Beispielstadt" autocomplete="off" />
    </label>
    <div class="modal-actions">
      <button class="btn ghost" value="cancel" formnovalidate>Abbrechen</button>
      <button class="btn primary" value="ok">${icon('plus')} Team anlegen</button>
    </div>`, (fd) => {
    const t = { id: uid(), name: String(fd.get('name') || '').trim(), players: [], shots: [], createdAt: Date.now() };
    data.scouting.push(t);
    save();
    go(`#/scout/${t.id}`);
  });
}

function playerModal(t, pl) {
  openModal(`
    <h2>${pl ? 'Spieler bearbeiten' : 'Spieler hinzufügen'}</h2>
    <div class="field-row narrow-first">
      <label class="field">
        <span>Nummer</span>
        <input name="number" type="text" inputmode="numeric" maxlength="3" value="${pl ? esc(pl.number) : ''}" placeholder="7" />
      </label>
      <label class="field">
        <span>Name</span>
        <input name="name" type="text" value="${pl ? esc(pl.name) : ''}" placeholder="z. B. Müller" autocomplete="off" />
      </label>
    </div>
    ${pl ? '' : '<label class="check"><input type="checkbox" name="more" checked /> Danach weiteren Spieler anlegen</label>'}
    <div class="modal-actions">
      ${pl ? `<button class="btn danger-solid" value="delete" formnovalidate style="margin-right:auto">${icon('trash')} Löschen</button>` : ''}
      <button class="btn ghost" value="cancel" formnovalidate>Abbrechen</button>
      <button class="btn primary" value="ok">${pl ? 'Speichern' : `${icon('plus')} Hinzufügen`}</button>
    </div>`, (fd, action) => {
    if (action === 'delete') {
      const n = t.shots.filter((s) => s.playerId === pl.id).length;
      setTimeout(() => confirmModal('Spieler löschen?', `${playerLabel(pl)} und ${n} erfasste Würfe werden gelöscht.`, 'Löschen', () => {
        t.players = t.players.filter((x) => x.id !== pl.id);
        t.shots = t.shots.filter((s) => s.playerId !== pl.id);
        if (ui.pending.player === pl.id) ui.pending.player = null;
        save();
        render();
      }), 0);
      return;
    }
    const number = String(fd.get('number') || '').trim();
    const name = String(fd.get('name') || '').trim();
    if (!number && !name) { toast('Bitte Nummer oder Name angeben', 'error'); return false; }
    if (t.players.some((x) => x !== pl && number && x.number === number)) { toast(`Nummer ${number} ist schon vergeben`, 'error'); return false; }
    if (pl) {
      pl.number = number;
      pl.name = name;
    } else {
      t.players.push({ id: uid(), number, name });
    }
    save();
    render();
    if (!pl && fd.get('more')) setTimeout(() => playerModal(t, null), 0);
  });
}

/* ----------------------------------------------------------------- Aktionen */

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action]');
  if (!el) return;
  const t = currentTeam();
  switch (el.dataset.action) {
    case 'new-team':
      teamModal();
      break;
    case 'delete-team': {
      const team = getTeam(el.dataset.id);
      if (!team) return;
      confirmModal('Team löschen?', `<b>${esc(team.name) || 'Unbenannt'}</b> mit ${team.players.length} Spielern und ${team.shots.length} Würfen wird endgültig gelöscht.`, 'Löschen', () => {
        data.scouting = data.scouting.filter((x) => x.id !== team.id);
        save();
        render();
        toast('Team gelöscht');
      });
      break;
    }
    case 'add-player':
      if (t) playerModal(t, null);
      break;
    case 'edit-player':
      if (t) playerModal(t, t.players.find((x) => x.id === el.dataset.id));
      break;
    case 'toggle-roster-edit':
      ui.rosterEdit = !ui.rosterEdit;
      render();
      break;
    case 'pick-player':
      ui.pending.player = ui.pending.player === el.dataset.id ? null : el.dataset.id;
      render();
      break;
    case 'set-variant':
      ui.pending.variant = ui.pending.variant === el.dataset.variant ? null : el.dataset.variant;
      render();
      break;
    case 'scout-save': {
      if (!t) return;
      const p = ui.pending;
      if (!p.player || !p.zone || p.cell == null) { toast('Bitte Schütze, Wurfart und Torbereich wählen', 'error'); return; }
      t.shots.push({ id: uid(), playerId: p.player, x: p.x, y: p.y, zone: p.zone, cell: p.cell, variant: p.variant || null, ts: Date.now() });
      save();
      ui.pending = emptyPending();
      render();
      toast('Wurf gespeichert', 'save');
      if (navigator.vibrate) navigator.vibrate(30);
      break;
    }
    case 'scout-undo':
      if (!t || !t.shots.length) return;
      t.shots.pop();
      save();
      render();
      toast('Letzter Wurf gelöscht');
      break;
    case 'scout-delete-shot':
      if (!t) return;
      t.shots = t.shots.filter((s) => s.id !== el.dataset.id);
      save();
      render();
      break;
    case 'scout-player':
      ui.scoutPlayer = el.dataset.id;
      render();
      if (el.tagName === 'TR') window.scrollTo({ top: 0, behavior: 'smooth' });
      break;
    case 'scout-zone':
      ui.scoutZone = el.dataset.zone;
      render();
      break;
  }
});

document.addEventListener('input', (e) => {
  const el = e.target.closest('[data-tfield]');
  if (!el) return;
  const t = currentTeam();
  if (!t) return;
  t[el.dataset.tfield] = el.value;
  save();
  const h = $('#team-title');
  if (h) h.textContent = el.value || 'Gegner';
});

/* ------------------------------------------------------------------ Timer */

function startTicker(g) {
  const update = () => {
    const el = gameElapsed(g);
    const t = $('#timer-display');
    const b = $('#half-badge');
    if (t) t.textContent = fmtTime(el);
    if (b) b.textContent = `${halfOf(g, el)}. Halbzeit`;
  };
  update();
  if (g.timer.startedAt) ui.ticker = setInterval(update, 250);
}

/* ----------------------------------------------------------------- Modals */

function openModal(html, onSubmit) {
  const dlg = $('#modal');
  const form = $('#modal-form');
  form.innerHTML = html;
  form.onsubmit = (e) => {
    const submitter = e.submitter;
    if (submitter && submitter.value === 'cancel') return;
    e.preventDefault();
    const ok = onSubmit(new FormData(form), submitter && submitter.value);
    if (ok !== false) dlg.close();
  };
  dlg.showModal();
  const first = form.querySelector('input');
  if (first) setTimeout(() => first.focus(), 30);
}

function confirmModal(title, text, confirmLabel, onConfirm) {
  openModal(`
    <h2>${title}</h2>
    <p class="muted">${text}</p>
    <div class="modal-actions">
      <button class="btn ghost" value="cancel" formnovalidate>Abbrechen</button>
      <button class="btn danger-solid" value="ok">${confirmLabel}</button>
    </div>`, () => { onConfirm(); });
}

function newGameModal() {
  openModal(`
    <h2>Neues Spiel</h2>
    <label class="field">
      <span>Gegner</span>
      <input name="opponent" type="text" required placeholder="z. B. TV Musterstadt" autocomplete="off" />
    </label>
    <div class="field-row">
      <label class="field">
        <span>Datum</span>
        <input name="date" type="date" value="${todayISO()}" required />
      </label>
      <label class="field">
        <span>Halbzeitlänge (Min.)</span>
        <input name="halfLength" type="number" min="5" max="45" value="30" required />
      </label>
    </div>
    <div class="modal-actions">
      <button class="btn ghost" value="cancel" formnovalidate>Abbrechen</button>
      <button class="btn primary" value="ok">${icon('plus')} Spiel anlegen</button>
    </div>`, (fd) => {
    const g = {
      id: uid(),
      opponent: String(fd.get('opponent') || '').trim(),
      date: fd.get('date') || todayISO(),
      halfLength: parseInt(fd.get('halfLength'), 10) || 30,
      ownGoals: [],
      oppExtra: [],
      timer: { elapsed: 0, startedAt: null },
      shots: [],
      createdAt: Date.now(),
    };
    data.games.push(g);
    save();
    go(`#/game/${g.id}`);
  });
}

function editTimeModal(g) {
  const wasRunning = !!g.timer.startedAt;
  openModal(`
    <h2>Spielzeit korrigieren</h2>
    <label class="field">
      <span>Zeit (mm:ss)</span>
      <input name="time" type="text" inputmode="numeric" value="${fmtTime(gameElapsed(g))}" pattern="\\d{1,3}(:\\d{1,2})?" required />
    </label>
    <div class="modal-actions">
      <button class="btn ghost" value="cancel" formnovalidate>Abbrechen</button>
      <button class="btn primary" value="ok">Übernehmen</button>
    </div>`, (fd) => {
    const ms = parseTime(fd.get('time'));
    if (ms == null) { toast('Ungültiges Format – bitte mm:ss', 'error'); return false; }
    g.timer.elapsed = ms;
    g.timer.startedAt = wasRunning ? Date.now() : null;
    save();
    render();
  });
}

/* ---------------------------------------------------------------- Actions */

function currentGame() {
  const r = route();
  return r.view === 'game' || r.view === 'stats' ? getGame(r.id) : null;
}

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action]');
  if (!el) return;
  const action = el.dataset.action;
  const g = currentGame();

  switch (action) {
    case 'new-game':
      newGameModal();
      break;

    case 'delete-game': {
      const game = getGame(el.dataset.id);
      if (!game) return;
      confirmModal('Spiel löschen?', `Das Spiel gegen <b>${esc(game.opponent) || 'Unbenannt'}</b> mit ${game.shots.length} Würfen wird endgültig gelöscht.`, 'Löschen', () => {
        data.games = data.games.filter((x) => x.id !== game.id);
        save();
        render();
        toast('Spiel gelöscht');
      });
      break;
    }

    case 'toggle-timer':
      if (!g) return;
      if (g.timer.startedAt) {
        g.timer.elapsed += Date.now() - g.timer.startedAt;
        g.timer.startedAt = null;
      } else {
        g.timer.startedAt = Date.now();
      }
      save();
      render();
      break;

    case 'reset-timer':
      if (!g) return;
      confirmModal('Zeit zurücksetzen?', 'Die Spielzeit wird auf 00:00 gesetzt. Erfasste Würfe bleiben erhalten.', 'Zurücksetzen', () => {
        g.timer = { elapsed: 0, startedAt: null };
        save();
        render();
      });
      break;

    case 'edit-time':
      if (g) editTimeModal(g);
      break;

    case 'court': {
      if (!g && !currentTeam()) return;
      const svg = el;
      const pt = svg.createSVGPoint();
      pt.x = e.clientX; pt.y = e.clientY;
      const p = pt.matrixTransform(svg.getScreenCTM().inverse());
      const x = Math.min(COURT.width, Math.max(0, p.x / COURT.scale));
      const y = Math.min(COURT.depth, Math.max(0, p.y / COURT.scale));
      ui.pending.x = Math.round(x * 10) / 10;
      ui.pending.y = Math.round(y * 10) / 10;
      ui.pending.zone = zoneFor(x, y);
      render();
      break;
    }

    case 'set-zone':
      ui.pending.zone = el.dataset.zone;
      if (ui.pending.zone === '7M') {
        ui.pending.x = SEVEN_M.x;
        ui.pending.y = SEVEN_M.y;
      }
      render();
      break;

    case 'set-cell': {
      const c = parseInt(el.dataset.cell, 10);
      ui.pending.cell = ui.pending.cell === c ? null : c;
      render();
      break;
    }

    case 'clear-pending':
      ui.pending = emptyPending();
      render();
      break;

    case 'save-shot': {
      if (!g) return;
      const p = ui.pending;
      if (!p.zone || p.cell == null) { toast('Bitte Wurfart und Torbereich wählen', 'error'); return; }
      const t = gameElapsed(g);
      g.shots.push({
        id: uid(),
        t,
        half: halfOf(g, t),
        x: p.x, y: p.y,
        zone: p.zone,
        cell: p.cell,
        result: el.dataset.result,
      });
      save();
      ui.pending = emptyPending();
      render();
      toast(el.dataset.result === 'save' ? 'Parade gespeichert' : 'Gegentor gespeichert', el.dataset.result);
      if (navigator.vibrate) navigator.vibrate(30);
      break;
    }

    case 'score': {
      if (!g) return;
      const list = el.dataset.team === 'own' ? g.ownGoals : g.oppExtra;
      if (el.dataset.delta === '1') {
        const t = gameElapsed(g);
        list.push({ id: uid(), t, half: halfOf(g, t) });
        toast(el.dataset.team === 'own' ? 'Tor für uns!' : 'Gegentor (ohne Tagging) hinzugefügt', el.dataset.team === 'own' ? 'save' : 'goal');
        if (navigator.vibrate) navigator.vibrate(30);
      } else if (list.length) {
        list.pop();
      }
      save();
      render();
      break;
    }

    case 'undo':
      if (!g || !g.shots.length) return;
      g.shots.pop();
      save();
      render();
      toast('Letzter Wurf gelöscht');
      break;

    case 'delete-shot':
      if (!g) return;
      g.shots = g.shots.filter((s) => s.id !== el.dataset.id);
      save();
      render();
      break;

    case 'toggle-result': {
      if (!g) return;
      const s = g.shots.find((x) => x.id === el.dataset.id);
      if (!s) return;
      s.result = s.result === 'save' ? 'goal' : 'save';
      save();
      render();
      break;
    }

    case 'stats-filter':
      ui.statsFilter = el.dataset.zone;
      render();
      break;

    case 'print':
      window.print();
      break;

    case 'export-json':
      exportJSON();
      break;

    case 'export-csv':
      exportCSV();
      break;

    case 'import':
      $('#import-file').click();
      break;
  }
});

// Eingabefelder (Gegner, Datum, Spielstände) direkt speichern
document.addEventListener('input', (e) => {
  const el = e.target.closest('[data-field]');
  if (!el) return;
  const g = currentGame();
  if (!g) return;
  const path = el.dataset.field.split('.');
  let val = el.value;
  if (el.type === 'number') val = val === '' ? '' : Math.max(0, parseInt(val, 10) || 0);
  if (path.length === 2) g[path[0]][path[1]] = val;
  else g[path[0]] = val;
  if (path[0] === 'halfLength') g.halfLength = parseInt(el.value, 10) || 30;
  save();
  if (path[0] === 'opponent') $('#game-title').textContent = `vs. ${g.opponent || 'Gegner'}`;
});

/* ---------------------------------------------------------- Import/Export */

function download(filename, content, type) {
  const blob = new Blob([content], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}

function exportJSON() {
  download(`keeper-tagging-backup-${todayISO()}.json`, JSON.stringify(data, null, 2), 'application/json');
  toast('Backup exportiert');
}

function exportCSV() {
  const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const head = ['Datum', 'Gegner', 'Halbzeit', 'Endstand', 'Würfe', 'Paraden', 'Gegentore', 'Quote %',
    ...ZONES.flatMap((z) => [`${z.label} Würfe`, `${z.label} gehalten`, `${z.label} Quote %`]),
    ...CELLS.map((c) => `${c} Quote %`)];
  const lines = [head.map(q).join(';')];
  for (const g of data.games) {
    const s = calc(g.shots);
    const row = [fmtDate(g.date), g.opponent, scoreStr(gameScore(g, 1)), scoreStr(gameScore(g)), s.n, s.saves, s.goals,
      s.rate == null ? '' : Math.round(s.rate * 100)];
    for (const z of ZONES) {
      const zs = calc(g.shots.filter((x) => x.zone === z.id));
      row.push(zs.n, zs.saves, zs.rate == null ? '' : Math.round(zs.rate * 100));
    }
    CELLS.forEach((_, i) => {
      const cs = calc(g.shots.filter((x) => x.cell === i));
      row.push(cs.rate == null ? '' : Math.round(cs.rate * 100));
    });
    lines.push(row.map(q).join(';'));
  }
  download(`keeper-tagging-${todayISO()}.csv`, '﻿' + lines.join('\r\n'), 'text/csv;charset=utf-8');
  toast('CSV exportiert');
}

$('#import-file').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    const parsed = JSON.parse(await file.text());
    if (!parsed || !Array.isArray(parsed.games)) throw new Error('format');
    const existing = new Set(data.games.map((g) => g.id));
    const incoming = parsed.games.filter((g) => g && g.id && Array.isArray(g.shots));
    let added = 0;
    const teamIds = new Set(data.scouting.map((t) => t.id));
    for (const t of (Array.isArray(parsed.scouting) ? parsed.scouting : [])) {
      if (!t || !t.id || teamIds.has(t.id) || !Array.isArray(t.players) || !Array.isArray(t.shots)) continue;
      data.scouting.push(t);
      added++;
    }
    for (const g of incoming) {
      if (existing.has(g.id)) continue;
      data.games.push(migrateGame(g));
      added++;
    }
    save();
    render();
    toast(`${added} Einträge importiert`);
  } catch {
    toast('Datei konnte nicht gelesen werden', 'error');
  }
});

/* ------------------------------------------------------------------- Init */

render();

if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
