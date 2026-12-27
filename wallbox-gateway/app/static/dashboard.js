// v0.2 Add-on dashboard.
//
// HA Supervisor ingress: this Add-on is served under a path like
// /api/hassio_ingress/<uuid>/ — absolute URLs (/api/status) would
// route to HA Core's domain root, NOT this Add-on. All fetch paths
// are therefore RELATIVE so the browser appends them to the current
// ingress base URL.

const POLL_MS = 10_000;

const $ = (id) => document.getElementById(id);
const setText = (id, v) => { const el = $(id); if (el) el.textContent = (v ?? '--'); };
const setClass = (id, cls) => { const el = $(id); if (el) el.className = cls; };
const showCard = (id, show) => { const el = $(id); if (el) el.hidden = !show; };

let unreachableShown = false;

async function fetchJSON(path, opts) {
  try {
    // opts (method/headers/body) forwarded for POSTs like /api/halo; GET
    // callers pass nothing, so behaviour is unchanged for them.
    const r = await fetch(path, { cache: 'no-store', ...(opts || {}) });
    const body = await r.json().catch(() => ({}));
    return { ok: r.ok, status: r.status, body };
  } catch (e) {
    return { ok: false, status: 0, body: { error: 'fetch_failed', detail: String(e) } };
  }
}

function fmtUptime(seconds) {
  if (typeof seconds !== 'number') return '--';
  if (seconds < 60) return `${seconds}s`;
  const m = Math.floor(seconds / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return `${h}h ${m % 60}m`;
}

// Charge-reminder banner (#127). plug_reminder comes from /api/status; the next
// charge time is computed by WBCost in the CHARGER's local timezone (see
// updateChargeReminder) — the firmware's UTC-only value mislands local-midnight
// windows on the wrong day. Rendered in the charger's timezone so the weekday
// matches the schedule the user set, not the viewing browser's locale.
function fmtChargeTime(epoch) {
  try {
    if (window.WBCost && WBCost.fmtLocal) {
      return WBCost.fmtLocal(epoch, { weekday: 'short', hour: '2-digit', minute: '2-digit' });
    }
    return new Date(epoch * 1000).toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' });
  } catch (e) {
    return new Date(epoch * 1000).toLocaleString();
  }
}
// #129: hide the Mains/House tiles when the charger has no power meter
// (Power Boost absent — r_dca reports unsupported). meter===undefined
// (older gateway firmware) is treated as present, so nothing hides.
function applyMeterCapability(meter) {
  const hide = (meter === false);
  ['stat-mains-tile', 'stat-house-tile'].forEach((id) => {
    const el = $(id);
    if (el) el.style.display = hide ? 'none' : '';
  });
}
// Charge-control owner banner. control_owner (from /api/status) says who may
// drive charging; an external owner pauses the charger's own schedules.
const _CO_INFO = {
  integration: { icon: '\u{1F3E0}', title: 'Controlled by Home Assistant',
    detail: 'The integration’s Charge Assistant is in control — the charger’s own schedules are paused while it manages charging.' },
  addon: { icon: '\u{1F9E9}', title: 'Controlled by the Add-on',
    detail: 'The Add-on is managing charging — the charger’s own schedules are paused.' },
  none: { icon: '\u{1F590}\u{FE0F}', title: 'Manual control only',
    detail: 'No automation is managing charging — schedules are off; start/stop manually or on plug-in.' },
};
// Live "charging now" banner — driven by /api/status charging_now from the
// firmware's charge-interval tracker. Energy is being recorded at the real
// time of day, so cost/heatmap land in the right tariff band.
function updateChargingNow(s) {
  const el = $('charging-banner');
  if (!el) return;
  if (s && s.charging_now) {
    el.style.display = '';
    const det = $('charging-detail');
    if (det) det.textContent = 'Recording this charge at the real time of day for accurate cost.';
  } else {
    el.style.display = 'none';
  }
}
function updateControlOwner(s) {
  const el = $('control-owner');
  if (!el) return;
  const owner = s && s.control_owner;
  const info = _CO_INFO[owner];
  if (!info) { el.hidden = true; return; }   // wallbox_schedule / unknown -> hidden
  el.className = 'banner nav-banner';        // keep nav-banner so it stays compact in the nav row
  setText('co-icon', info.icon);
  setText('co-title', info.title);
  setText('co-detail', info.detail);
  el.title = info.detail ? (info.title + ' — ' + info.detail) : info.title;  // full text on hover (detail is truncated/hidden when narrow)
  el.hidden = false;
}
function updateChargeReminder(s) {
  const el = $('charge-reminder');
  const nav = $('nav-next');
  // Don't trust plug/schedule state when the charger link is down.
  if (!s || s.ble !== 'connected') {
    if (el) el.style.display = 'none';
    if (nav) nav.hidden = true;
    return;
  }
  // Charger-local next charge only — NEVER the firmware's next_scheduled_charge
  // (computed in UTC, it mislands a local-midnight window on the wrong day). The
  // backend folds the correct value into /api/status as next_scheduled_charge_local
  // (right on first paint); WBCost is a client-side fallback for a cold backend
  // cache or an older gateway. If neither is ready we show nothing — a brief
  // blank beats flashing the wrong day and correcting it.
  let nsc = (typeof s.next_scheduled_charge_local === 'number') ? s.next_scheduled_charge_local : 0;
  if (!nsc && window.WBCost && WBCost.nextChargeEpoch) nsc = WBCost.nextChargeEpoch();
  // Nav bar: the routine "next scheduled charge" time (informational).
  if (nav) {
    if (nsc) { setText('nav-next-time', fmtChargeTime(nsc)); nav.hidden = false; }
    else nav.hidden = true;
  }
  // Banner: reserved for the plug-in WARNING only (the routine reminder now
  // lives in the nav bar, so it doesn't take a full banner row). Prefer the
  // backend's tz-correct plug_reminder_local; the firmware's plug_reminder is
  // UTC-timed (a day off for local-midnight schedules).
  const plug = (typeof s.plug_reminder_local === 'boolean') ? s.plug_reminder_local : s.plug_reminder;
  if (el) {
    if (plug) {
      el.className = 'banner banner-warn';
      setText('charge-reminder-icon', '\u{1F50C}');
      setText('charge-reminder-title', 'Not plugged in');
      setText('charge-reminder-detail',
        nsc ? `Scheduled charge at ${fmtChargeTime(nsc)} — connect the cable so it can start.`
            : 'A scheduled charge is due soon — connect the cable so it can start.');
      el.style.display = '';
    } else {
      el.style.display = 'none';
    }
  }
}
// Week/month cost tiles — the Sessions page owns the tariff + cost engine and
// publishes its computed summary to localStorage; we only display it (no
// duplicated cost math). Hidden until a tariff has been set on Sessions.
function updateCostTiles() {
  let sum = null;
  try { sum = JSON.parse(localStorage.getItem('wb-addon-cost-summary')); } catch (e) {}
  const wt = $('stat-weekcost-tile'), mt = $('stat-monthcost-tile');
  // Always show the tiles so the grid never has a hole; when no tariff is set
  // yet, show a "set on Sessions" hint instead of a number.
  if (wt) wt.hidden = false;
  if (mt) mt.hidden = false;
  if (sum && typeof sum.weekCost === 'number' && typeof sum.monthCost === 'number') {
    const cur = sum.currency || '$';
    setText('stat-weekcost', cur + sum.weekCost.toFixed(2));
    setText('stat-monthcost', cur + sum.monthCost.toFixed(2));
    [wt, mt].forEach((el) => el && el.classList.remove('stat-unset'));
  } else {
    setText('stat-weekcost', 'Set tariff');
    setText('stat-monthcost', 'on Sessions');
    [wt, mt].forEach((el) => el && el.classList.add('stat-unset'));
  }
}

// ---- Charging savings (cost.js publishes the figures; we display + tune) ----
const SV_BASELINE_KEY = 'wb-addon-savings-baseline-v1';
const SV_FEEDBACK_KEY = 'wb-addon-savings-feedback-v1';

function loadSvBaseline() {
  try { const b = JSON.parse(localStorage.getItem(SV_BASELINE_KEY)); if (b && b.mode) return b; } catch (e) {}
  return { mode: 'plug_in', fixedTime: '00:00' };
}

// Reflect the active comparison on the quick toggle (fixed_time → neither lit,
// it lives only in the advanced select).
function setSvToggleActive(mode) {
  ['plug_in', 'flat_avg'].forEach((m) => {
    const b = $('sv-tog-' + m);
    if (b) b.classList.toggle('sv-tog-active', m === mode);
  });
}

function updateSavings() {
  const card = $('savings-card');
  if (!card) return;
  let sum = null;
  try { sum = JSON.parse(localStorage.getItem('wb-addon-cost-summary')); } catch (e) {}
  const hasData = sum && typeof sum.weekSaved === 'number';
  card.hidden = !hasData;
  if (!hasData) return;
  const cur = sum.currency || '$';
  const week = sum.weekSaved || 0, month = sum.monthSaved || 0;
  // Annualise from the month, not the rolling 7-day window: a quiet week (no
  // charging) made this read $0/yr even when the month clearly saved money.
  // month × 12 tracks "this month" and stays non-zero when the week is empty.
  const year = month * 12;
  setText('sv-month', cur + month.toFixed(2));
  setText('sv-week', cur + week.toFixed(2));
  setText('sv-year', '~' + cur + year.toFixed(0));
  // Where the savings came from — always shown so "Solar saved" is explicit
  // (matches the official app's green figure), not buried in a chip.
  const shift = sum.monthShiftSaved || 0, solar = sum.monthSolarSaved || 0;
  setText('sv-shift', cur + shift.toFixed(2));
  setText('sv-solar', cur + solar.toFixed(2));
  const cfg = loadSvBaseline();
  setSvToggleActive(cfg.mode);
  const baseName = cfg.mode === 'fixed_time' ? ('a ' + (cfg.fixedTime || '00:00') + ' start')
    : cfg.mode === 'flat_avg' ? 'the average rate' : 'charging at plug-in';
  setText('sv-note', 'Estimated this month vs ' + baseName + ' — measured energy × your tariff. An estimate, not a guarantee.');
  setText('sv-baseline-pill', 'vs ' + (cfg.mode === 'fixed_time' ? ('fixed ' + (cfg.fixedTime || '00:00')) : cfg.mode === 'flat_avg' ? 'avg rate' : 'plug-in'));
}

function exportSavingsFeedback() {
  let sum = null, tariff = null, fb = [];
  try { sum = JSON.parse(localStorage.getItem('wb-addon-cost-summary')); } catch (e) {}
  try { tariff = JSON.parse(localStorage.getItem('wb-addon-tariff-v1')); } catch (e) {}
  try { fb = JSON.parse(localStorage.getItem(SV_FEEDBACK_KEY)) || []; } catch (e) {}
  // Anonymised: tariff SHAPE + savings figures only. No host / entity / SSID
  // (those live elsewhere and are never included).
  const bundle = {
    kind: 'wb-savings-feedback',
    baseline: loadSvBaseline(),
    savings: sum ? {
      weekSaved: sum.weekSaved, monthSaved: sum.monthSaved,
      weekShiftSaved: sum.weekShiftSaved, monthShiftSaved: sum.monthShiftSaved,
      weekSolarSaved: sum.weekSolarSaved, monthSolarSaved: sum.monthSolarSaved,
      weekCost: sum.weekCost, monthCost: sum.monthCost,
      weekKwh: sum.weekKwh, monthKwh: sum.monthKwh,
    } : null,
    tariff: tariff ? { type: tariff.type, flatRate: tariff.flatRate, seasonal: !!tariff.seasonal, bands: (tariff.bands || []).map((b) => ({ id: b.id, rate: b.rate })) } : null,
    feedback: fb,
  };
  const text = JSON.stringify(bundle, null, 2);
  const ok = () => setText('sv-fb-status', 'Copied — paste into a GitHub issue to share. Nothing was sent automatically.');
  const fallback = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    a.download = 'wb-savings-feedback.json'; a.click();
    setText('sv-fb-status', 'Downloaded wb-savings-feedback.json — attach it to share.');
  };
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(ok).catch(fallback);
  } else { fallback(); }
}

// Charge Assistant summary card. Reads the integration's saved config through
// the HA bridge (api/ha/config) and renders it read-only with the shared
// ca_summary module. Best-effort: hidden if the bridge or integration isn't
// available (Container/Core installs, or the integration not added yet).
let _asstNames = null;   // entity_id -> friendly name, fetched once
// Optional car SOC on the Energy Flow vehicle node: the Charge Assistant's own
// SOC sensor (the flat one, or the first car's in a multi-car setup). No
// sensor set -> the node just says "Vehicle", as before.
let _carSocEntity = null;
function carSocEntity(ca) {
  if (ca && ca.soc_entity) return ca.soc_entity;
  const car = (ca && Array.isArray(ca.cars)) ? ca.cars.find((c) => c && c.soc_entity) : null;
  return car ? car.soc_entity : null;
}
async function loadCarSoc() {
  if (!_carSocEntity) { _pf.soc = null; pfRender(); return; }
  const r = await fetchJSON('api/ha/value?entity_id=' + encodeURIComponent(_carSocEntity));
  const v = (r.ok && r.body) ? parseFloat(r.body.state) : NaN;
  _pf.soc = (Number.isFinite(v) && v >= 0 && v <= 100) ? v : null;
  pfRender();
}
// One-off battery balance buttons. The integration sends the plan (start,
// finish, "keeps going until full") as a notification, so the toast only
// confirms the request went through.
async function requestBalance(mode, el) {
  const label = { tonight: 'Balance tonight', now: 'Balance now', cancel: 'Cancel balance' }[mode];
  if (mode === 'now' && !confirm('Start charging to full now, outside your cheap window?')) return;
  if (el) el.disabled = true;
  try {
    const r = await fetchJSON('api/ha/balance', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode }),
    });
    if (r.ok) {
      showToast(mode === 'cancel' ? 'Balance cancelled' : label + ': requested, check your phone for the plan', 'ok');
    } else {
      showToast(label + ' failed: ' + ((r.body && r.body.detail) || 'error'), 'err');
    }
  } finally {
    if (el) el.disabled = false;
  }
}
document.addEventListener('click', (ev) => {
  const b = ev.target.closest && ev.target.closest('[data-balance]');
  if (b) requestBalance(b.getAttribute('data-balance'), b);
});

// Car use (Normal / Home more / Away): the integration's set_car_use. It sends
// what changes as a notification; the card shows the mode in force.
const CAR_USE_NAMES = { normal: 'Normal', home: 'Home more', away: 'Away' };
function renderCarUse(st) {
  const box = $('assistant-caruse');
  if (!box) return;
  if (!st || !st.found) { box.hidden = true; return; }
  box.querySelectorAll('[data-caruse]').forEach((b) => {
    b.classList.toggle('asst-btn-on', b.getAttribute('data-caruse') === st.mode);
  });
  setText('caruse-state', st.label ? 'Now: ' + st.label : '');
  box.hidden = false;
}
async function loadCarUse() {
  const r = await fetchJSON('api/ha/car_use');
  renderCarUse(r.ok ? r.body : null);
}
async function setCarUse(mode, el) {
  const untilEl = $('caruse-until');
  const until = (mode !== 'normal' && untilEl && untilEl.value) ? untilEl.value : null;
  if (el) el.disabled = true;
  try {
    const r = await fetchJSON('api/ha/car_use', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode, until }),
    });
    if (r.ok) {
      showToast('Car use: ' + CAR_USE_NAMES[mode] + (until ? ' until ' + until : ''), 'ok');
      if (untilEl) untilEl.value = '';
      await loadCarUse();
    } else {
      showToast('Car use failed: ' + ((r.body && (r.body.detail || r.body.error)) || 'error'), 'err');
    }
  } finally {
    if (el) el.disabled = false;
  }
}
document.addEventListener('click', (ev) => {
  const b = ev.target.closest && ev.target.closest('[data-caruse]');
  if (b) setCarUse(b.getAttribute('data-caruse'), b);
});

async function loadAssistantCard() {
  const card = $('assistant-card');
  if (!card) return;
  const cfgR = await fetchJSON('api/ha/config');
  if (!cfgR.ok || !cfgR.body || !cfgR.body.found) { card.hidden = true; return; }
  const ca = (cfgR.body.options || {}).charge_assistant || { mode: 'off' };
  _carSocEntity = carSocEntity(ca);
  loadCarSoc();

  // Resolve entity ids to friendly names once (so the summary reads nicely).
  if (_asstNames == null) {
    const st = await fetchJSON('api/ha/states');
    _asstNames = {};
    if (st.ok && st.body && Array.isArray(st.body.entities)) {
      st.body.entities.forEach((e) => { _asstNames[e.entity_id] = e.name || e.entity_id; });
    }
  }
  const nameOf = (eid) => (eid && _asstNames[eid]) ? _asstNames[eid] : eid;

  const S = window.CASummary;
  const mode = ca.mode || 'off';
  setText('assistant-mode', S ? S.modeName(ca) : mode);
  setText('assistant-summary', S ? S.text(ca, nameOf) : '');
  const badge = $('assistant-mode');
  if (badge) badge.className = 'asst-badge asst-' + mode;
  const btn = $('assistant-edit');
  if (btn) btn.textContent = (mode === 'off') ? 'Set up assistant →' : 'Edit setup →';
  // One-off battery balance: Target mode only (the integration runs it).
  const bal = $('assistant-balance');
  if (bal) {
    bal.hidden = (mode !== 'target_soc');
    const lbl = bal.querySelector('.asst-balance-label');
    if (lbl) lbl.textContent = 'Battery balance to ' + (ca.balance_target_pct || 100) + '%';
  }
  // Car use: the modes it changes (target, floor, balance, solar plan).
  if (mode === 'target_soc' || mode === 'smart_solar') loadCarUse(); else renderCarUse(null);
  card.hidden = false;
}

function initSavingsUI() {
  const cfg = loadSvBaseline();
  const modeSel = $('sv-baseline-mode'), fixed = $('sv-fixed-time'), fixedWrap = $('sv-fixed-wrap');
  if (modeSel) modeSel.value = cfg.mode;
  if (fixed) fixed.value = cfg.fixedTime || '00:00';
  if (fixedWrap) fixedWrap.hidden = cfg.mode !== 'fixed_time';
  const apply = () => {
    const m = modeSel ? modeSel.value : 'plug_in';
    const ft = fixed ? (fixed.value || '00:00') : '00:00';
    try { localStorage.setItem(SV_BASELINE_KEY, JSON.stringify({ mode: m, fixedTime: ft })); } catch (e) {}
    // Mirror the baseline to the integration so its savings sensors compare
    // against the same counterfactual the add-on shows (#151). Best-effort.
    try {
      fetch('api/ha/config', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ options: { baseline: { mode: m, fixedTime: ft } } }),
      }).catch(function () {});
    } catch (e) {}
    if (fixedWrap) fixedWrap.hidden = m !== 'fixed_time';
    if (window.WBCost) WBCost.refresh().then(() => { updateCostTiles(); updateSavings(); }).catch(() => {});
  };
  if (modeSel) modeSel.addEventListener('change', apply);
  if (fixed) fixed.addEventListener('change', apply);

  // Quick toggle: vs plug-in / vs avg rate (mirrors the advanced select).
  ['plug_in', 'flat_avg'].forEach((m) => {
    const b = $('sv-tog-' + m);
    if (b) b.addEventListener('click', () => {
      if (modeSel) modeSel.value = m;   // keep the advanced select in sync
      apply();                          // persist + recompute + redraw
      setSvToggleActive(m);
    });
  });
  setSvToggleActive(cfg.mode);

  const recordFb = (verdict) => {
    const note = $('sv-fb-note');
    const entry = { ts: Math.floor(Date.now() / 1000), verdict, note: note ? note.value : '' };
    let arr = []; try { arr = JSON.parse(localStorage.getItem(SV_FEEDBACK_KEY)) || []; } catch (e) {}
    arr.push(entry);
    try { localStorage.setItem(SV_FEEDBACK_KEY, JSON.stringify(arr)); } catch (e) {}
  };
  const up = $('sv-fb-up'), down = $('sv-fb-down'), note = $('sv-fb-note'), exp = $('sv-export');
  if (up) up.addEventListener('click', () => { recordFb('up'); if (note) note.hidden = true; if (exp) exp.hidden = true; setText('sv-fb-status', 'Thanks for the feedback!'); });
  if (down) down.addEventListener('click', () => { if (note) note.hidden = false; if (exp) exp.hidden = false; setText('sv-fb-status', 'Add a note (optional), then Export to share.'); });
  if (exp) exp.addEventListener('click', () => { recordFb('down'); exportSavingsFeedback(); });
}

// Charger-status code -> hero text + state class.
// Mirrors STATUS_CODES from the gateway firmware (BAPI 0..18).
const HERO_STATES = {
  0:  { text: 'Ready',                  cls: '' },
  1:  { text: 'Charging',               cls: 'is-charging' },
  2:  { text: 'Connected — waiting',    cls: '' },
  3:  { text: 'Connected — scheduled',  cls: '' },
  4:  { text: 'Paused',                 cls: '' },
  5:  { text: 'Charge complete',        cls: 'is-charging' },
  6:  { text: 'Locked',                 cls: '' },
  7:  { text: 'Error',                  cls: 'is-error' },
  8:  { text: 'Waiting for current',    cls: '' },
  9:  { text: 'Power sharing unconfig', cls: 'is-error' },
  10: { text: 'Queued (Power Boost)',   cls: '' },
  11: { text: 'Discharging',            cls: 'is-charging' },
  12: { text: 'Waiting for admin (MID)',cls: '' },
  13: { text: 'MID margin exceeded',    cls: 'is-error' },
  14: { text: 'OCPP unavailable',       cls: 'is-error' },
  15: { text: 'OCPP finishing',         cls: '' },
  16: { text: 'OCPP reserved',          cls: '' },
  17: { text: 'Updating firmware',      cls: '' },
  18: { text: 'Queued (Eco-Smart)',     cls: '' },
};

// The original/Zentri Pulsar reports a small status enum that doesn't line up
// with the MAX 0..18 codes (esp. st4 = charge ramp, not "Paused"). Used in
// place of HERO_STATES when /api/status reports zentri:true.
const HERO_STATES_ZENTRI = {
  0: { text: 'Ready',                 cls: '' },
  1: { text: 'Charging',              cls: 'is-charging' },
  2: { text: 'Connected',             cls: '' },
  3: { text: 'Connected — scheduled', cls: '' },
  4: { text: 'Starting',              cls: 'is-charging' },
};

// ---- Power Flow card (matches the gateway's own dashboard) ----
// Grid -> Charger -> Vehicle. cp = charging power (vehicle kW), house =
// grid kW, conn = car connected (the gateway's own car_connected flag, else
// status-code derived, mirroring firmware carConnected(); 15 = OCPP
// "Finishing", cable still in). The Vehicle node swaps to "Plug in" when not
// connected.
const _pf = { cp: null, en: null, conn: null, house: null, surplus: null, green: null, grid: null, soc: null };
function carConn(st) { return [1, 2, 3, 4, 5, 8, 10, 11, 12, 13, 15, 18].indexOf(st) !== -1; }
function pfAnimate(el, on, kw) {
  if (!el) return;
  if (on) {
    const dur = Math.max(500, 1400 - (kw || 0) * 100);
    if (el._anim && Math.abs((el._animDur || 0) - dur) > 50) { el._anim.cancel(); el._anim = null; }
    if (!el._anim) {
      el._anim = el.animate([{ strokeDashoffset: 0 }, { strokeDashoffset: -26 }], { duration: dur, iterations: Infinity });
      el._animDur = dur;
    }
  } else if (el._anim) { el._anim.cancel(); el._anim = null; el._animDur = 0; }
}
function pfRender() {
  const cp = _pf.cp, h = _pf.house, sp = _pf.surplus;
  const kw = (v) => (typeof v === 'number') ? v.toFixed(2) + ' kW' : '--';
  const charging = (typeof cp === 'number' && cp > 0.05);
  // Live split of the car's draw (fw discussion #10), shown like the Wallbox
  // app: while charging, Solar = solar INTO the car and Grid = grid INTO the
  // car. Surplus is the solar AVAILABLE incl. what the car already takes, so
  // solar covers up to it and the grid the rest (same rule as the gateway and
  // the integration's power_split). Not charging: Solar = surplus available,
  // Grid = live house import.
  const avail = Math.max(0, sp || 0);
  const solarKw = charging ? Math.min(cp, avail) : 0;
  const gridKw = charging ? Math.max(0, cp - avail) : 0;
  // Labelled so 0 kW doesn't read as "the panels are off": the charger only
  // sees solar the house isn't using, never the total being generated.
  setText('pf-solar-label', charging ? 'Solar' : 'Spare solar');
  setText('pf-solar-kwh', charging ? kw(solarKw) : kw(sp));
  setText('pf-grid-kwh', charging ? kw(gridKw) : kw(typeof h === 'number' ? Math.max(0, h / 1000) : null));
  setText('pf-car-kwh', kw(cp));                                         // live charge power
  // Battery level always; when the car isn't plugged in the label says so,
  // or "Vehicle 96%" next to "Plug in" read as connected (13 Dec 2026).
  const socTxt = (typeof _pf.soc === 'number') ? ' ' + Math.round(_pf.soc) + '%' : '';
  setText('pf-car-label', (_pf.conn === false ? 'Unplugged' : 'Vehicle') + socTxt);
  setText('pf-session-label', _pf.conn === false ? 'Not plugged in' : 'Since plugged in');
  setText('pf-live', '');
  // Footer: cumulative since-plugged-in split — solar USED (green) vs grid.
  const gp = _pf.green, grp = _pf.grid;
  setText('pf-session', (_pf.conn !== false && (typeof gp === 'number' || typeof grp === 'number'))
    ? '☀️ ' + (gp || 0).toFixed(2) + '  🔌 ' + (grp || 0).toFixed(2) + ' kWh' : '--');
  const hasSolar = solarKw > 0.05;
  let hasGrid = gridKw > 0.05;
  if (charging && !hasSolar && !hasGrid) hasGrid = true;
  const sl = $('pf-solar-line'), gl = $('pf-grid-line');
  if (sl) sl.style.opacity = hasSolar ? '1' : '0';
  if (gl) gl.style.opacity = hasGrid ? '1' : '0';
  pfAnimate(sl, hasSolar, cp);
  pfAnimate(gl, hasGrid, cp);
  const plug = $('pf-plugin'), ck = $('pf-car-kwh');
  if (_pf.conn === false) { if (plug) plug.style.display = ''; if (ck) ck.style.display = 'none'; }
  else { if (plug) plug.style.display = 'none'; if (ck) ck.style.display = ''; }
}
// Persist the last good telemetry so navigating back to the dashboard shows
// the previous values immediately instead of a flash of '--' until the first
// poll lands. Short TTL so we never show badly-stale data as if it were live.
const _DASH_CACHE_KEY = 'wb-dash-cache';
const _DASH_CACHE_TTL_MS = 5 * 60 * 1000;
function cacheDash() {
  try {
    localStorage.setItem(_DASH_CACHE_KEY, JSON.stringify({
      pf: _pf, ts: Date.now(),
      statEnergy: $('stat-energy').textContent,
      statMaxcur: $('stat-maxcur').textContent,
      statVoltage: $('stat-voltage').textContent,
      statHouse: $('stat-house').textContent,
    }));
  } catch (e) {}
}
function hydrateDash() {
  let c = null;
  try { c = JSON.parse(localStorage.getItem(_DASH_CACHE_KEY)); } catch (e) {}
  if (!c || typeof c.ts !== 'number' || Date.now() - c.ts > _DASH_CACHE_TTL_MS) return;
  if (c.pf) Object.assign(_pf, c.pf);
  const put = (id, v) => { if (v && v !== '--') setText(id, v); };
  put('stat-energy', c.statEnergy); put('stat-maxcur', c.statMaxcur);
  put('stat-voltage', c.statVoltage); put('stat-house', c.statHouse);
  pfRender();
}

// Minimum gateway firmware this Add-on's dashboard/integration expect. Below
// this, older firmware may not emit the fields we read (status grid shows --).
const MIN_GW_FW = '3.0.0';

// Parse a gateway version ("v3.2.0-beta.7" / "3.0.0" / "dev") to [maj,min,pat].
// A non-numeric build (dev/unknown) parses to [0,0,0] and is treated as "skip".
function parseFw(v) {
  return String(v || '').replace(/^v/, '').split(/[.\-+]/).slice(0, 3)
    .map((n) => parseInt(n, 10) || 0);
}
function fwLessThan(a, b) {
  const [a0, a1, a2] = parseFw(a), [b0, b1, b2] = parseFw(b);
  if (a0 !== b0) return a0 < b0;
  if (a1 !== b1) return a1 < b1;
  return a2 < b2;
}
function checkGatewayFirmware(gwFw) {
  // Only warn on a real, older release — skip 'dev'/unknown (major 0) to avoid
  // false positives on developer builds.
  const outdated = parseFw(gwFw)[0] > 0 && fwLessThan(gwFw, MIN_GW_FW);
  showCard('fw-outdated', outdated);
  if (outdated) setText('fw-cur', gwFw);
}

// Status text under the power-flow + the schedule-paused banner toggle.
function setStatus(stateCode, schedulePaused, zentri) {
  const info = (zentri && HERO_STATES_ZENTRI[stateCode]) || HERO_STATES[stateCode];
  const card = $('card-powerflow');
  if (card) card.className = 'card pf-card' + (info && info.cls ? ' ' + info.cls : '');
  // Wallbox status 4 ("Paused") means an active override only when gen != 0
  // (schedulePaused). When idle (gen == 0) it's just connected-and-not-charging
  // — match the integration's disambiguation so all surfaces agree.
  let text = info ? info.text : (stateCode == null ? 'Offline' : `Code ${stateCode}`);
  if (stateCode === 4 && !zentri && !schedulePaused) text = 'Connected — not charging';
  setText('pf-status', text);
  const banner = $('paused-banner');
  if (banner) banner.style.display = schedulePaused ? '' : 'none';
}

function setOffline() {
  const card = $('card-powerflow');
  if (card) card.className = 'card pf-card is-offline';
  setText('pf-status', 'Cannot reach the gateway');
  _pf.cp = null; _pf.en = null; _pf.conn = null;
  _pf.house = null; _pf.surplus = null; _pf.green = null; _pf.grid = null;
  setText('pf-solar-kwh', '--'); setText('pf-grid-kwh', '--');
  setText('pf-car-kwh', '--'); setText('pf-session', '--'); setText('pf-live', '');
  pfRender();
  ['dot-ble', 'dot-wifi', 'dot-mqtt'].forEach(id => setClass(id, 'conn-dot is-down'));
  const banner = $('paused-banner');
  if (banner) banner.style.display = 'none';
  const cr = $('charge-reminder');
  if (cr) cr.style.display = 'none';
  const nav = $('nav-next');
  if (nav) nav.hidden = true;
  const co = $('control-owner');
  if (co) co.hidden = true;
}

async function refresh() {
  // ---- Add-on config probe (also gives us the gateway IP for the header) ----
  const cfg = await fetchJSON('api/addon/config');
  if (cfg.ok && !cfg.body.configured) {
    showCard('not-configured', true);
    return;
  }
  showCard('not-configured', false);
  if (cfg.ok) setText('gw-ip', cfg.body.gateway_ip);

  // ---- /api/status ----
  const status = await fetchJSON('api/status');
  if (!status.ok && status.body?.error === 'unreachable') {
    showCard('unreachable', true);
    setText('unreachable-ip', cfg.body?.gateway_ip ?? '?');
    unreachableShown = true;
    setOffline();
    return;
  }
  if (unreachableShown) { showCard('unreachable', false); unreachableShown = false; }

  let chargerName = '--';
  if (status.ok) {
    const s = status.body;
    // Firmware compatibility (3rd axis: gateway firmware <-> add-on). Warn when
    // the gateway is older than the fields this add-on reads. 'dev'/unknown
    // builds and 3.x+ are left alone; only a real, older release warns.
    checkGatewayFirmware(s.gw_fw);
    chargerName = s.dev_name || '--';
    setText('charger-name', s.dev_name);
    setText('charger-fw', s.chg_app_fw);
    setText('charger-project', s.chg_project);
    setText('uptime', fmtUptime(s.uptime));
    setText('heap', s.heap != null ? `${(s.heap / 1024).toFixed(1)} KB` : '--');

    // Connection dots
    if (s.ble === 'connected') {
      setClass('dot-ble', 'conn-dot is-up');
      setText('ble-value', 'Connected');
      setText('ble-rssi', s.rssi != null ? `${s.rssi} dBm` : '--');
    } else {
      setClass('dot-ble', 'conn-dot is-down');
      setText('ble-value', s.ble || 'disconnected');
      setText('ble-rssi', '--');
    }
    if (s.wifi === 'connected') {
      setClass('dot-wifi', 'conn-dot is-up');
      setText('wifi-value', 'Connected');
      setText('wifi-ssid', s.ssid || '');
      setText('ble-value', s.ble === 'connected' ? 'Connected' : (s.ble || '--'));
      // also display WiFi RSSI in BLE row? no — WiFi has its own dBm
      const rssiText = s.wifi_rssi != null ? `${s.wifi_rssi} dBm` : '';
      const detail = $('wifi-ssid');
      if (detail) detail.textContent = (s.ssid || '') + (rssiText ? ' · ' + rssiText : '');
    } else {
      setClass('dot-wifi', 'conn-dot is-down');
      setText('wifi-value', s.wifi || 'disconnected');
      setText('wifi-ssid', '--');
    }
    updateChargeReminder(s);
    applyMeterCapability(s.meter);
    updateControlOwner(s);
    updateChargingNow(s);
    updateCostTiles();
    updateSavings();
    // Last recorded charge burst (charge-log #141) — surfaces the same datum as
    // the HA last_burst_energy / charge_log_count entities, for surface parity.
    const lbRow = $('pf-lastburst-row');
    if (lbRow) {
      const lbw = s.last_burst_wh, clc = s.charge_log_count;
      if (typeof lbw === 'number' && lbw > 0) {
        lbRow.hidden = false;
        setText('pf-lastburst', (lbw / 1000).toFixed(2) + ' kWh'
          + (typeof clc === 'number' && clc > 0 ? ` · ${clc} recorded` : ''));
      } else {
        lbRow.hidden = true;
      }
    }
  }

  // ---- /api/health ---- (we use loop_max_ms for the device info card)
  const health = await fetchJSON('api/health');
  if (health.ok) {
    setText('loop-max', health.body.loop_max_ms != null ? `${health.body.loop_max_ms} ms` : '--');
  }

  // ---- /api/diag/disconnects ---- (reconnect counters + MQTT health)
  const diag = await fetchJSON('api/diag/disconnects');
  if (diag.ok) {
    setText('ble-reconn', diag.body.ble_reconnects);
    setText('mqtt-reconn', diag.body.mqtt_reconnects);
    setText('wifi-reconn', diag.body.wifi_reconnects);
    // MQTT state inferred from recent reconnect count + uptime
    const r = diag.body.mqtt_reconnects ?? 0;
    if (r === 0) {
      setClass('dot-mqtt', 'conn-dot is-up');
      setText('mqtt-value', 'Stable');
      setText('mqtt-detail', '');
    } else {
      setClass('dot-mqtt', 'conn-dot is-warn');
      setText('mqtt-value', `${r} reconnect${r === 1 ? '' : 's'}`);
      setText('mqtt-detail', '');
    }
  }

  // ---- /api/charger ---- (hero + stats grid)
  const zentri = !!(status.ok && status.body && status.body.zentri);
  const charger = await fetchJSON('api/charger');
  // Gate on status.r (r_dat — present on every charger). realtime.r (r_sta) is
  // OPTIONAL: the original/Zentri Pulsar doesn't serve it, so gating the whole
  // hero/stats block on it would blank kW + status on that hardware.
  if (charger.ok && charger.body && charger.body.status && charger.body.status.r) {
    const st = charger.body.status.r;
    const rt = (charger.body.realtime && charger.body.realtime.r) || {};
    // Status code: r_sta.charger_status when present, else r_dat.st (Zentri,
    // which the firmware also uses for carConnected()).
    let stateCode = (typeof rt.charger_status === 'number') ? rt.charger_status
                  : (typeof st.st === 'number') ? st.st : null;
    if (zentri && typeof st.st === 'number') stateCode = st.st;
    const kw = (typeof st.cp === 'number') ? st.cp : null;
    const sessionKwh = (typeof st.en === 'number') ? st.en / 100 : null;
    const maxCur = (typeof st.cur === 'number') ? st.cur : null;
    // Current controls follow the charger's own limit (40 A on a US Pulsar
    // Plus), not a fixed 32 A (#39).
    wbCurrentLimits.applyCeiling(wbCurrentLimits.ceilingFrom(rt, st, status.ok ? status.body : null), ['cur-slider', 'sf-cur']);
    // Authoritative gateway flag (firmware computes it from r_lse.control_mode==1,
    // per-model). st.gen is NOT the pause flag on every charger — on the MAX Pro
    // it's accumulated green energy, so the old `st.gen !== 0` lit the banner
    // during solar and never cleared on Resume.
    const schedulePaused = !!(status.body && status.body.schedule_paused === true);
    setStatus(stateCode, schedulePaused, zentri);
    _pf.cp = kw;
    _pf.en = (typeof st.en === 'number') ? st.en : null;
    // Prefer the gateway's flag (per-model, locked-with-car aware). It is null
    // until the gateway's first status poll after a boot (fw #93); then and on
    // older firmware without it, derive from the status code.
    const flag = status.ok && status.body ? status.body.car_connected : undefined;
    _pf.conn = (typeof flag === 'boolean') ? flag
             : (typeof stateCode === 'number') ? carConn(stateCode) : null;
    pfRender();
    setText('stat-energy', sessionKwh != null ? sessionKwh.toFixed(2) : '--');
    setText('stat-maxcur', maxCur != null ? maxCur : '--');
    syncCurrentSlider(maxCur);
  } else if (!(status.ok && status.body && status.body.ble === 'connected')) {
    // BLE genuinely down — show offline. A transient BLE-busy poll (gateway
    // reachable, BLE up) falls through and KEEPS the last good telemetry
    // instead of flashing everything to '--' on every refresh.
    setStatus(null, false);
    _pf.cp = null; _pf.en = null; _pf.conn = null; pfRender();
    setText('stat-energy', '--');
    setText('stat-maxcur', '--');
  }

  // ---- r_lse (live session energy: solar/grid split) for the Energy flow ----
  const lse = await fetchJSON('api/sess?met=r_lse&par=null&wait=4000');
  if (lse.ok && lse.body && lse.body.r) {
    const r = lse.body.r;
    if (typeof r.charging_power === 'number') _pf.cp = r.charging_power;
    if (typeof r.green_energy === 'number') _pf.green = r.green_energy;
    if (typeof r.grid_energy === 'number') _pf.grid = r.grid_energy;
    const af = r.active_feature;
    _pf.surplus = (af && typeof af.surplus_power === 'number') ? af.surplus_power : null;
    pfRender();
  }

  // ---- /api/meter ---- (BAPI r_dca passthrough: mains voltage + house power)
  // Best-effort: BLE-busy gateway returns nulls, which we display as `--`.
  const meter = await fetchJSON('api/meter');
  if (meter.ok && meter.body && meter.body.r) {
    const r = meter.body.r;
    setText('stat-voltage', (typeof r.v1 === 'number') ? r.v1 : '--');
    if (typeof r.p1 === 'number') {
      const house = (r.p1 || 0) + (r.p2 || 0) + (r.p3 || 0);
      setText('stat-house', house);
      _pf.house = house; pfRender();          // live grid/house power -> Energy Flow
    } else {
      setText('stat-house', '--');
      _pf.house = null; pfRender();
    }
  } else if (!(status.ok && status.body && status.body.ble === 'connected')) {
    // Same as the charger block: only blank the meter readings when BLE is
    // actually down; a transient BLE-busy read keeps the last good values.
    setText('stat-voltage', '--');
    setText('stat-house', '--');
    _pf.house = null; pfRender();
  }
  cacheDash();   // persist last-good telemetry so a page nav doesn't flash '--'
}

// ---- Controls ----
//
// All control buttons hit /api/command on the Add-on proxy, which
// whitelists action against {start, stop, lock, unlock, current,
// reboot} and forwards to the gateway. BLE-busy / unreachable
// gateway -> toast with the error; the next status poll will pick
// up the new state.

function showToast(msg, kind) {
  const t = $('ctrl-toast');
  if (!t) return;
  t.textContent = msg;
  t.className = 'ctrl-toast is-' + (kind || 'info');
  t.hidden = false;
  // auto-hide after 4s for success/info, leave error visible until next action
  if (kind !== 'err') {
    clearTimeout(t._timer);
    t._timer = setTimeout(() => { t.hidden = true; }, 4000);
  }
}

async function sendCmd(action, btn, extraQs) {
  if (btn) btn.classList.add('is-busy');
  const url = 'api/command?action=' + encodeURIComponent(action)
            + (extraQs ? '&' + extraQs : '');
  showToast(`Sending ${action}...`, 'info');
  const r = await fetchJSON(url);
  if (btn) btn.classList.remove('is-busy');
  if (!r.ok) {
    const detail = r.body?.detail || r.body?.error || ('HTTP ' + r.status);
    showToast(`${action} failed: ${detail}`, 'err');
    return;
  }
  if (r.body && r.body.error) {
    showToast(`${action} rejected: ${r.body.error}`, 'err');
    return;
  }
  showToast(`${action} OK`, 'ok');
  // Force a refresh ~1s later so the hero + connection rows reflect
  // the new state (status takes a beat to propagate from charger -> BLE).
  setTimeout(refresh, 1000);
}
window.sendCmd = sendCmd;  // exposed for the inline onclick handlers

// Resume button inside the paused-banner. Calls action=resume which
// the gateway maps to s_cmode {"mode":0} (clears r_dat.gen).
const btnResume = $('btn-resume');
if (btnResume) {
  btnResume.addEventListener('click', () => sendCmd('resume', btnResume));
}

// Max-current slider: live label + debounced send
const slider = $('cur-slider');
let _curTimer = null;
let _curSliderTouched = false;  // don't fight the poll-driven sync
if (slider) {
  slider.addEventListener('input', (e) => {
    _curSliderTouched = true;
    $('cur-value').textContent = e.target.value;
    if (_curTimer) clearTimeout(_curTimer);
    _curTimer = setTimeout(() => {
      sendCmd('current', null, 'value=' + e.target.value);
      // re-allow poll-driven sync ~3s after the user stops dragging
      setTimeout(() => { _curSliderTouched = false; }, 3000);
    }, 350);
  });
}

// Sync slider to charger's reported max current on each poll, unless
// the user is actively dragging it.
function syncCurrentSlider(amps) {
  if (!_curSliderTouched && slider && typeof amps === 'number') {
    slider.value = amps;
    $('cur-value').textContent = amps;
  }
}

// ---- Halo LED (g_halocfg / s_halocfg via the /api/halo proxy) ----
// _haloState holds the last-read {bright, mode, time_s} so each write is a
// read-modify-write — changing standby preserves brightness and vice-versa.
let _haloState = null;
let _haloBrightTouched = false;
let _haloBrightTimer = null;

// Read the charger's halo config and paint the controls. Called once on load,
// and again right after a write so the card reflects the confirmed new state.
// (No periodic poll — the charger has no halo-change event, and reads are BLE
// round-trips, so we only read when there's a reason to: load + after a change.)
async function loadHalo() {
  // Retry + backoff: the read is a BLE round-trip and can lose the boot-burst
  // race against the gateway's /api/command rate-limiter. Without this, one
  // transient miss leaves the card hidden with no re-poll.
  let rr = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    const r = await fetchJSON('api/halo');
    const got = r.ok && r.body ? r.body.r : null;
    if (got && typeof got.bright === 'number') { rr = got; break; }
    if (attempt < 2) await new Promise((res) => setTimeout(res, 800 * (attempt + 1)));
  }
  const card = $('halo-card');
  if (!rr) {
    if (card) card.hidden = true;   // charger didn't return a halo config
    return;
  }
  _haloState = { bright: rr.bright | 0, mode: rr.mode | 0, time_s: rr.time_s | 0 };
  const sb = $('halo-standby');
  if (sb) sb.checked = _haloState.mode === 1;
  const br = $('halo-bright');
  if (br && !_haloBrightTouched) {
    br.value = _haloState.bright;
    setText('halo-bright-val', _haloState.bright);
  }
  if (card) card.hidden = false;
}

async function saveHalo() {
  if (!_haloState) return;
  // Optimistic: the toggle/slider already shows the new value. Write in the
  // background with a bounded retry + backoff so a transient BLE hiccup or the
  // gateway's /api/command rate-limit doesn't silently drop the change. Each
  // attempt re-sends the latest state, so a change mid-retry still lands.
  for (let attempt = 0; attempt < 3; attempt++) {
    const r = await fetchJSON('api/halo', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(_haloState),
    });
    if (r.ok && r.body && !r.body.error) return;   // success — optimistic UI stands
    if (attempt < 2) await new Promise((res) => setTimeout(res, 500 * (attempt + 1)));
  }
  await loadHalo();   // gave up after 3 tries — correct the UI to the charger's real state
}

(function wireHalo() {
  const sb = $('halo-standby');
  if (sb) sb.addEventListener('change', () => {
    if (!_haloState) return;
    _haloState.mode = sb.checked ? 1 : 0;
    saveHalo();
  });
  const br = $('halo-bright');
  if (br) br.addEventListener('input', (e) => {
    _haloBrightTouched = true;
    setText('halo-bright-val', e.target.value);
    if (_haloBrightTimer) clearTimeout(_haloBrightTimer);
    _haloBrightTimer = setTimeout(() => {
      if (_haloState) { _haloState.bright = parseInt(e.target.value, 10) || 0; saveHalo(); }
      setTimeout(() => { _haloBrightTouched = false; }, 3000);
    }, 350);
  });
})();

// ---- Charger notifications (r_not) ----
let _notifs = [];
async function loadNotifs() {
  const r = await fetchJSON('api/notifications');
  const bar = $('notif-bar');
  if (!bar) return;
  const v = (r.ok && r.body && Array.isArray(r.body.r)) ? r.body.r : [];
  _notifs = v;
  if (v.length) { setText('notif-count', v.length); bar.hidden = false; }
  else { bar.hidden = true; }
}
function showNotifs() {
  const list = $('notif-list');
  if (!list) return;
  list.textContent = '';
  if (!_notifs.length) {
    const e = document.createElement('div'); e.className = 'notif-empty'; e.textContent = 'No notifications';
    list.appendChild(e);
  } else {
    _notifs.forEach((n, i) => {
      const msg = n.message || n.msg || n.text || JSON.stringify(n);
      const tsv = n.timestamp || n.ts;
      const row = document.createElement('div'); row.className = 'notif-item';
      const m = document.createElement('div'); m.className = 'notif-msg'; m.textContent = `#${i + 1} ${msg}`;
      row.appendChild(m);
      if (tsv) {
        const t = document.createElement('div'); t.className = 'notif-ts';
        try { t.textContent = new Date(tsv * 1000).toLocaleString(); } catch (e) { t.textContent = String(tsv); }
        row.appendChild(t);
      }
      list.appendChild(row);
    });
  }
  $('notif-modal').hidden = false;
}
(function initNotifs() {
  const bar = $('notif-bar'); if (bar) bar.addEventListener('click', showNotifs);
  const close = $('notif-close'); if (close) close.addEventListener('click', () => { $('notif-modal').hidden = true; });
  const modal = $('notif-modal');
  if (modal) modal.addEventListener('click', (e) => { if (e.target === modal) modal.hidden = true; });
})();

// ---- Charge schedules ----
//
// Reads via /api/sched?met=r_schs, writes via s_sch (insert/update, keyed by
// sid) and clr_sch ({"sid":[N]}) — the same proven shapes the gateway's own
// dashboard sends. Times are entered/displayed LOCAL and stored as the UTC
// HHMM the charger keeps (matching the gateway dashboard's conversion).
// The charger's `days` bitmask is Sunday-first: bit0=Sun … bit6=Sat (verified
// against the official Wallbox app — a Sunday schedule reads days=1, Mon-Fri
// reads days=62). DAY_NAMES is indexed by BIT, so it must lead with Sunday.
const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
// Display order — values are the charger's day BITS (Sun=0 … Sat=6), NOT row
// positions, so labels/reads stay correct whatever the visual order. The week
// start is a user preference (shared across the dashboard + sessions pages via
// localStorage); default Monday-first so the weekend (Sat, Sun) sits together.
function wbWeekStart() {
  try { return localStorage.getItem('wb-week-start') === 'sun' ? 'sun' : 'mon'; }
  catch (e) { return 'mon'; }
}
function wbDayOrder() {
  return wbWeekStart() === 'sun' ? [0, 1, 2, 3, 4, 5, 6] : [1, 2, 3, 4, 5, 6, 0];
}
let DAY_ORDER = wbDayOrder();
let _schedules = [];
let _editingSid = null;

const pad2 = (n) => String(n).padStart(2, '0');
function localToUtc(hhmm) {            // "HH:MM" local -> "HHMM" UTC
  const p = String(hhmm).split(':');
  const d = new Date();
  d.setHours(+p[0] || 0, +p[1] || 0, 0, 0);
  return pad2(d.getUTCHours()) + pad2(d.getUTCMinutes());
}
function utcToLocal(hhmm) {            // "1400"/HHMM UTC -> "HH:MM" local
  const s = String(hhmm).padStart(4, '0');
  const d = new Date();
  d.setUTCHours(+s.slice(0, 2) || 0, +s.slice(2) || 0, 0, 0);
  return pad2(d.getHours()) + ':' + pad2(d.getMinutes());
}
function daysBitsToArray(bits) {       // bitmask (bit0=Sun..bit6=Sat) -> [0/1 x7]
  const a = []; for (let i = 0; i < 7; i++) a.push((bits >> i) & 1); return a;
}
function daysLabel(bits) {
  const on = []; for (const b of DAY_ORDER) if ((bits >> b) & 1) on.push(DAY_NAMES[b]);
  if (on.length === 7) return 'Every day';
  if (on.length === 0) return 'No days';
  return on.join(' ');
}

// Weekly timeline (7 days x 24h), coloured per schedule — matches the gateway.
const SCH_COLORS = ['#3b82f6', '#22c55e', '#f59e0b', '#a855f7', '#ec4899', '#06b6d4', '#84cc16', '#f97316'];
function utcHHMMtoLocalHour(hhmm) {
  const s = String(hhmm).padStart(4, '0');
  const d = new Date();
  d.setUTCHours(+s.slice(0, 2) || 0, +s.slice(2) || 0, 0, 0);
  return d.getHours() % 24;  // browser-local hour (consistent with utcToLocal)
}
function buildScheduleTimeline() {
  const wrap = $('sch-timeline-wrap'), grid = $('sch-timeline'), legend = $('sch-legend');
  if (!wrap || !grid || !legend) return;
  if (!_schedules.length) { wrap.hidden = true; return; }
  wrap.hidden = false;
  // cells[day][hour] = list of schedule indexes covering it (Sun..Sat, bit0=Sun)
  const cells = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => []));
  _schedules.forEach((s, i) => {
    if (!s.enabled) return;
    let fromH = utcHHMMtoLocalHour(s.start);
    let toH = utcHHMMtoLocalHour(s.stop);
    if (toH === fromH) toH = (fromH + 24) % 24;  // full-day block
    for (let d = 0; d < 7; d++) {
      if (!((s.days >> d) & 1)) continue;
      let h = fromH;
      while (h !== toH) { cells[d][h].push(i); h = (h + 1) % 24; }
    }
  });
  grid.textContent = '';
  const cell = (cls, text, title) => {
    const e = document.createElement('div');
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    if (title) e.title = title;
    return e;
  };
  // header: corner + hour ticks
  grid.appendChild(cell('sch-tl-hd'));
  for (let h = 0; h < 24; h++) grid.appendChild(cell('sch-tl-hd', h % 6 === 0 ? h : ''));
  // day rows — Mon→Sun display order; cells[] is bit-indexed so labels/data align
  for (const d of DAY_ORDER) {
    grid.appendChild(cell('sch-tl-day', DAY_NAMES[d]));
    for (let h = 0; h < 24; h++) {
      const c = cells[d][h];
      const box = cell('sch-tl-cell', null, `${DAY_NAMES[d]} ${h}:00`);
      if (c.length === 1) {
        box.style.background = SCH_COLORS[c[0] % SCH_COLORS.length];
        box.title += ` — #${_schedules[c[0]].sid}`;
      } else if (c.length > 1) {
        box.style.background = `repeating-linear-gradient(45deg,${SCH_COLORS[c[0] % SCH_COLORS.length]} 0 4px,${SCH_COLORS[c[1] % SCH_COLORS.length]} 4px 8px)`;
        box.title += ` — overlap: #${c.map((i) => _schedules[i].sid).join(', #')}`;
      }
      grid.appendChild(box);
    }
  }
  // legend
  legend.textContent = '';
  _schedules.forEach((s, i) => {
    if (!s.enabled) return;
    const item = document.createElement('span'); item.className = 'sch-tl-leg-item';
    const sw = document.createElement('span'); sw.className = 'sch-tl-leg-sw';
    sw.style.background = SCH_COLORS[i % SCH_COLORS.length];
    item.appendChild(sw);
    item.appendChild(document.createTextNode(`#${s.sid} ${utcToLocal(s.start)}–${utcToLocal(s.stop)}`));
    legend.appendChild(item);
  });
}

function renderSchedules() {
  buildScheduleTimeline();
  const list = $('sched-list');
  if (!list) return;
  if (!_schedules.length) {
    list.textContent = '';
    const e = document.createElement('div'); e.className = 'sched-empty'; e.textContent = 'No schedules yet.';
    list.appendChild(e); return;
  }
  list.textContent = '';
  // Built with textContent / createElement (no innerHTML) so charger-returned
  // values can never be interpreted as HTML.
  const mk = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };
  _schedules.forEach((s) => {
    const row = mk('div', 'sched-item' + (s.enabled ? '' : ' is-off'));
    const bits = (typeof s.days === 'number') ? s.days : 0;
    const when = mk('div', 'sched-when');
    when.appendChild(mk('strong', null, `${utcToLocal(s.start)}–${utcToLocal(s.stop)}`));
    when.appendChild(mk('span', 'sched-days-lbl', daysLabel(bits)));
    row.appendChild(when);
    row.appendChild(mk('div', 'sched-meta', `${s.mcr || '--'} A${s.enabled ? '' : ' · paused'}`));
    const act = mk('div', 'sched-actions');
    const edit = mk('button', 'sched-mini', 'Edit');
    edit.onclick = () => openSchedForm(s);
    const del = mk('button', 'sched-mini sched-del', 'Delete');
    del.onclick = () => deleteSchedule(s.sid);
    act.appendChild(edit); act.appendChild(del);
    row.appendChild(act);
    list.appendChild(row);
  });
}

async function loadSchedules(retry) {
  const r = await fetchJSON('api/sched?met=r_schs&par=null&wait=6000');
  if (!(r.ok && r.body && r.body.r)) {
    // Transient (the gateway rate-limits /api/command; the dashboard's poll
    // burst can momentarily exhaust its token bucket). Retry once after it
    // refills before declaring "no schedules".
    if (!retry) { setTimeout(() => loadSchedules(true), 1800); return; }
    renderSchedules(); return;
  }
  const rr = r.body.r;
  const rows = Array.isArray(rr) ? rr : (Array.isArray(rr.schedules) ? rr.schedules : []);
  _schedules = rows.filter((x) => x && typeof x.sid !== 'undefined')
    .map((x) => ({ sid: +x.sid, start: x.start, stop: x.stop, days: +x.days || 0, mcr: +x.mcr || 0, enabled: x.enabled ? 1 : 0 }));
  renderSchedules();
}

function openSchedForm(s) {
  _editingSid = s ? s.sid : null;
  $('sched-form-title').textContent = s ? `Edit schedule #${s.sid}` : 'New schedule';
  $('sf-start').value = s ? utcToLocal(s.start) : '23:00';
  $('sf-stop').value = s ? utcToLocal(s.stop) : '07:00';
  const bits = s ? s.days : 0;
  // index by the checkbox's charger BIT (data-day), not DOM position — the day
  // pickers are shown Mon→Sun but stored Sunday-first.
  $('sf-days').querySelectorAll('input').forEach((c) => { c.checked = !!((bits >> (+c.dataset.day)) & 1); });
  const curMax = Number($('sf-cur').max) || 32;  // the charger's limit
  $('sf-cur').value = s ? (s.mcr || curMax) : curMax;
  $('sf-cur-v').textContent = $('sf-cur').value;
  $('sf-en').checked = s ? !!s.enabled : true;
  $('sched-form').hidden = false;
}

function schedToast(msg, kind) {
  const t = $('sched-toast'); if (!t) return;
  t.textContent = msg; t.className = 'ctrl-toast is-' + (kind || 'info'); t.hidden = false;
  if (kind !== 'err') { clearTimeout(t._timer); t._timer = setTimeout(() => { t.hidden = true; }, 4000); }
}

async function saveSchedule() {
  // Build a Sunday-first bit array (index = charger BIT) from the checkboxes'
  // data-day, independent of their Mon→Sun display order.
  const daysArr = [0, 0, 0, 0, 0, 0, 0];
  $('sf-days').querySelectorAll('input').forEach((c) => { if (c.checked) daysArr[+c.dataset.day] = 1; });
  if (!daysArr.some(Boolean)) { schedToast('Pick at least one day', 'err'); return; }
  let sid = _editingSid;
  if (sid === null) sid = _schedules.length ? Math.max(..._schedules.map((s) => s.sid)) + 1 : 0;
  const entry = {
    sid, start: parseInt(localToUtc($('sf-start').value), 10),
    stop: parseInt(localToUtc($('sf-stop').value), 10), days: daysArr,
    mcr: parseInt($('sf-cur').value, 10) || 32, type: 0,
    enabled: $('sf-en').checked ? 1 : 0, target: { type: 0, value: 0 }, repeat: 1,
  };
  const par = encodeURIComponent(JSON.stringify({ schedules: [entry] }));
  schedToast('Saving…', 'info');
  const r = await fetchJSON(`api/sched?met=s_sch&par=${par}&wait=6000`);
  if (!r.ok || (r.body && r.body.error)) {
    schedToast('Save failed: ' + (r.body?.error?.message || r.body?.error || r.body?.detail || 'HTTP ' + r.status), 'err');
    return;
  }
  schedToast(`Schedule #${sid} saved`, 'ok');
  $('sched-form').hidden = true; _editingSid = null;
  setTimeout(loadSchedules, 1500);  // async write — let it land before re-reading
}

async function deleteSchedule(sid) {
  if (!confirm(`Delete schedule #${sid}?`)) return;
  const par = encodeURIComponent(JSON.stringify({ sid: [sid] }));
  schedToast(`Deleting #${sid}…`, 'info');
  const r = await fetchJSON(`api/sched?met=clr_sch&par=${par}&wait=6000`);
  if (!r.ok || (r.body && r.body.error)) {
    schedToast('Delete failed: ' + (r.body?.error?.message || r.body?.error || r.body?.detail || 'HTTP ' + r.status), 'err');
    loadSchedules(); return;
  }
  schedToast(`Schedule #${sid} deleted`, 'ok');
  loadSchedules();
}

// (Re)build the day checkboxes in the current DAY_ORDER, preserving any current
// selection by charger BIT so a week-start change mid-edit doesn't lose ticks.
function buildDayCheckboxes() {
  const days = $('sf-days');
  if (!days) return;
  const was = {};
  days.querySelectorAll('input').forEach((c) => { was[+c.dataset.day] = c.checked; });
  days.textContent = '';
  DAY_ORDER.forEach((b) => {           // display order; data-day is the charger BIT
    const l = document.createElement('label'); l.className = 'sched-day';
    const cb = document.createElement('input'); cb.type = 'checkbox'; cb.dataset.day = b;
    if (was[b]) cb.checked = true;
    const sp = document.createElement('span'); sp.textContent = DAY_NAMES[b];
    l.appendChild(cb); l.appendChild(sp);
    days.appendChild(l);
  });
}

// Apply a new week-start preference: persist it, recompute the order, and
// re-render every day-ordered surface on this page.
function setWeekStart(v) {
  try { localStorage.setItem('wb-week-start', v === 'sun' ? 'sun' : 'mon'); } catch (e) {}
  DAY_ORDER = wbDayOrder();
  buildDayCheckboxes();
  renderSchedules();
  updateWeekStartToggle();
}

function updateWeekStartToggle() {
  const cur = wbWeekStart();
  document.querySelectorAll('#wk-start [data-ws]').forEach((b) => {
    const on = b.dataset.ws === cur;
    b.style.background = on ? 'var(--accent, #6366f1)' : 'transparent';
    b.style.color = on ? '#fff' : 'var(--text2)';
    b.style.borderColor = on ? 'var(--accent, #6366f1)' : 'var(--border, #334155)';
  });
}

// Build the day checkboxes once + wire the form buttons + week-start toggle.
(function initSchedUI() {
  buildDayCheckboxes();
  document.querySelectorAll('#wk-start [data-ws]').forEach((b) => {
    b.addEventListener('click', () => setWeekStart(b.dataset.ws));
  });
  updateWeekStartToggle();
  const cur = $('sf-cur');
  if (cur) cur.addEventListener('input', (e) => { $('sf-cur-v').textContent = e.target.value; });
  const add = $('btn-add-sched'); if (add) add.addEventListener('click', () => openSchedForm(null));
  const save = $('sf-save'); if (save) save.addEventListener('click', saveSchedule);
  const cancel = $('sf-cancel'); if (cancel) cancel.addEventListener('click', () => { $('sched-form').hidden = true; _editingSid = null; });
})();

$('poll-s').textContent = POLL_MS / 1000;
hydrateDash();   // show last-good telemetry instantly, before the first poll
refresh();
// Stagger the BAPI-passthrough reads (schedules, notifications) so they
// don't pile onto refresh()'s request burst and trip the gateway's
// /api/command rate limiter.
setTimeout(loadSchedules, 1200);
setTimeout(loadNotifs, 2400);
setTimeout(loadHalo, 4500);   // after the schedules/notifs boot burst
setInterval(refresh, POLL_MS);
setInterval(loadNotifs, 60_000);   // charger notifications refresh slowly
// Recompute the cost tiles from the real charge windows so they stay current
// without opening the Sessions page (which was the only thing that refreshed
// them before). Staggered off the boot burst; slow cadence since it pulls a
// couple of BAPI reads (schedules, g_tzn) — charge windows change rarely.
function refreshCost() { if (window.WBCost) WBCost.refresh().then(function () { updateCostTiles(); updateSavings(); }).catch(function () {}); }
setTimeout(refreshCost, 3600);
setInterval(refreshCost, 300_000);  // every 5 min
initSavingsUI();
// Assistant summary card — staggered off the boot burst; re-checked slowly so
// it reflects edits made on the Assistant page without a manual refresh.
setTimeout(loadAssistantCard, 1500);
setInterval(loadAssistantCard, 300_000);
setInterval(loadCarSoc, 60_000);   // car SOC on the vehicle node, if a sensor is set
