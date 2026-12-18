// Charge Assistant config page.
//
// HA Supervisor ingress: all fetch paths are RELATIVE (see dashboard.js) so
// they append to the current ingress base. This page reads HA entities +
// the integration's current config via the Add-on backend's /api/ha/* bridge
// (the backend holds the SUPERVISOR_TOKEN — it's never exposed here), lets the
// user build the Charge Assistant config with live entity pickers, and writes
// it back through the same bridge. The integration remains the single brain.

(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);

  // Field id -> CA option key. Mode-specific notify fields all map to the same
  // notify_service key; we resolve which one to read by the active mode.
  const FIELDS = {
    // reminder
    arrival_entity: "arrival_entity",
    nightly_time: "nightly_time",
    lead_hours: "lead_hours",
    tariff_entity: "tariff_entity",
    tariff_below: "tariff_below",
    solar_remind_kw: "solar_remind_kw",
    soc_entity: "soc_entity",
    skip_above_pct: "skip_above_pct",
    soc_max_age_min: "soc_max_age_min",
    quiet_start: "quiet_start",
    quiet_end: "quiet_end",
    scheduled_within_h: "scheduled_within_h",
    notify_service: "notify_service",
    title: "title",
    tap_path: "tap_path",
    message: "message",
    escalate_min: "escalate_min",
    // target
    soc_entity_t: "soc_entity",
    target_soc_pct: "target_soc_pct",
    departure_time: "departure_time",
    battery_kwh: "battery_kwh",
    charge_power_kw: "charge_power_kw",
    price_entity: "price_entity",
    trip_target_pct: "trip_target_pct",
    trip_until: "trip_until",
    price_cap: "price_cap",
    solar_cap_pct: "solar_cap_pct",
    skip_night_above_pct: "skip_night_above_pct",
    skip_night_above_pct_ss: "skip_night_above_pct",
    // target — hand back to native solar + periodic battery balance
    balance_target_pct: "balance_target_pct",
    balance_interval_days: "balance_interval_days",
    balance_mode: "balance_mode",
    balance_start_pct: "balance_start_pct",
    balance_finish: "balance_finish",
    // target — commute-based adaptive target (learn daily use)
    commute_reserve_pct: "commute_reserve_pct",
    commute_margin_pct: "commute_margin_pct",
    commute_cover_days: "commute_cover_days",
    commute_window_days: "commute_window_days",
    commute_source: "commute_source",
    commute_odometer_entity: "commute_odometer_entity",
    commute_efficiency: "commute_efficiency",
    commute_efficiency_source: "commute_efficiency_source",
    commute_efficiency_entity: "commute_efficiency_entity",
    unknown_car: "unknown_car",
    notify_service_t: "notify_service",
    // solar
    surplus_source: "surplus_source",
    surplus_entity: "surplus_entity",
    grid_entity: "grid_entity",
    solar_entity: "solar_entity",
    load_entity: "load_entity",
    surplus_start: "surplus_start",
    surplus_stop: "surplus_stop",
    surplus_debounce_min: "surplus_debounce_min",
    resume_eco_mode: "resume_eco_mode",
    notify_service_s: "notify_service",
    // solar — dynamic current (Phase 2)
    min_current_a: "min_current_a",
    max_current_a: "max_current_a",
    supply_voltage: "supply_voltage",
    supply_phases: "supply_phases",
    load_limit_w: "load_limit_w",
    load_power_entity: "load_power_entity",
    // smart_solar — combined (target fields + surplus fields), own field ids
    soc_entity_ss: "soc_entity",
    target_soc_pct_ss: "target_soc_pct",
    departure_time_ss: "departure_time",
    battery_kwh_ss: "battery_kwh",
    charge_power_kw_ss: "charge_power_kw",
    surplus_source_ss: "surplus_source",
    surplus_entity_ss: "surplus_entity",
    grid_entity_ss: "grid_entity",
    solar_entity_ss: "solar_entity",
    load_entity_ss: "load_entity",
    surplus_start_ss: "surplus_start",
    solar_max_soc: "solar_max_soc",
    resume_eco_mode_ss: "resume_eco_mode",
    notify_service_ss: "notify_service",
  };
  const CHECKS = {
    only_if_scheduled: "only_if_scheduled",
    actionable: "actionable",
    commute_enabled: "commute_enabled",
    target_autostart: "target_autostart",
    handback_solar: "handback_solar",
    balance_enabled: "balance_enabled",
    balance_remind: "balance_remind",
    cheapest_window: "cheapest_window",
    solar_dynamic: "solar_dynamic",
    grid_export_negative: "grid_export_negative",
    grid_export_negative_ss: "grid_export_negative",
    solar_use_native: "solar_use_native",
    solar_use_native_ss: "solar_use_native",
  };
  // Checkboxes that default to on when the setting has never been saved.
  const CHECKS_DEFAULT_ON = new Set(["balance_remind"]);
  // Fields shown with the integration's default when never saved (a select
  // set to an unknown value would otherwise show blank).
  const FIELD_DEFAULTS = { balance_mode: "any", balance_finish: "cheap" };
  const NUM_KEYS = new Set([
    "lead_hours", "tariff_below", "solar_remind_kw", "skip_above_pct", "soc_max_age_min",
    "scheduled_within_h", "escalate_min", "target_soc_pct", "battery_kwh",
    "charge_power_kw", "surplus_start", "surplus_stop", "surplus_debounce_min",
    "min_current_a", "max_current_a", "supply_voltage", "supply_phases",
    "load_limit_w", "trip_target_pct", "price_cap", "skip_night_above_pct", "solar_cap_pct", "solar_max_soc",
    "balance_target_pct", "balance_interval_days", "balance_start_pct",
    "commute_reserve_pct", "commute_margin_pct", "commute_cover_days",
    "commute_window_days", "commute_efficiency",
  ]);
  // Which CA keys belong to each mode — only these are written on save, so
  // switching modes doesn't carry stale fields from another mode.
  const MODE_KEYS = {
    reminder: [
      "triggers", "arrival_entity", "nightly_time", "lead_hours",
      "tariff_entity", "tariff_below", "solar_remind_kw", "soc_entity", "skip_above_pct",
      "soc_max_age_min", "quiet_start", "quiet_end", "only_if_scheduled",
      "scheduled_within_h", "notify_service", "title", "tap_path", "message",
      "actionable", "escalate_min",
    ],
    target_soc: [
      "soc_entity", "target_soc_pct", "target_autostart", "departure_time",
      "battery_kwh", "charge_power_kw", "handback_solar", "solar_cap_pct",
      "balance_enabled", "balance_target_pct", "balance_interval_days",
      "balance_mode", "balance_start_pct", "balance_finish", "balance_remind",
      "cheapest_window", "price_entity",
      "trip_target_pct", "trip_until", "price_cap", "skip_night_above_pct", "skip_night_days",
      "notify_service",
    ],
    solar: [
      "surplus_source", "surplus_entity", "grid_entity", "grid_export_negative",
      "solar_entity", "load_entity",
      "surplus_start", "surplus_stop", "surplus_debounce_min", "notify_service",
      "solar_dynamic", "min_current_a", "max_current_a", "supply_voltage",
      "supply_phases", "load_limit_w", "load_power_entity",
      "solar_use_native", "resume_eco_mode",
    ],
    smart_solar: [
      "soc_entity", "target_soc_pct", "departure_time", "battery_kwh",
      "charge_power_kw", "surplus_source", "surplus_entity", "grid_entity",
      "grid_export_negative", "solar_entity", "load_entity", "surplus_start",
      "solar_max_soc", "notify_service",
      "solar_use_native", "resume_eco_mode",
      "skip_night_above_pct", "skip_night_days",
    ],
    off: [],
  };
  const TRIGGERS = ["arrival", "nightly", "lead", "tariff", "solar"];

  // Acting strategies drive charging (vs reminder which only notifies). The
  // shared "Charging window" card is shown for these. Window fields live in a
  // card outside the per-mode sections, so they're gathered/applied explicitly
  // (like poll_interval) rather than via the section-scoped FIELDS loop.
  const ACTING_MODES = ["target_soc", "solar", "smart_solar"];
  // Strategies that charge to an SOC target → get the shared Vehicles + Commute
  // cards. Pure Solar is surplus-driven (grabs everything), so it's excluded.
  const COMMUTE_MODES = ["target_soc", "smart_solar"];
  const WINDOW_FIELDS = { window_start: "window_start", window_end: "window_end" };
  const WINDOW_CHECKS = {
    window_enabled: "window_enabled", window_overrun: "window_overrun",
    window_prestart: "window_prestart", window_cost_warn: "window_cost_warn",
    // Solar coexistence (#152): keep the charger's own night schedule running.
    // Gathered for all acting modes but the engine only honours it in Solar.
    keep_native_schedule: "keep_native_schedule",
  };

  // Plug-in reminder LAYER — saved as a nested `reminder` sub-dict so it can
  // ride on top of an acting strategy. Distinct field ids (…_l) so they don't
  // collide with the standalone Reminder mode's fields.
  const RL_TRIGGERS = ["arrival", "nightly", "lead", "tariff", "solar"];
  const RL_FIELDS = {   // layer field id -> reminder sub-dict key
    arrival_entity_l: "arrival_entity", nightly_time_l: "nightly_time",
    lead_hours_l: "lead_hours", tariff_entity_l: "tariff_entity",
    tariff_below_l: "tariff_below", solar_remind_kw_l: "solar_remind_kw",
    home_entity_l: "home_entity", notify_service_l: "notify_service",
  };
  const RL_NUM = new Set(["lead_hours", "tariff_below", "solar_remind_kw"]);

  // Smart defaults — filled the moment a mode is picked (only into empty
  // fields), so the user starts from a sensible config instead of a blank form.
  const DEFAULTS = {
    reminder: {
      skip_above_pct: 80, escalate_min: 0,
      title: "Plug in your car",
      message: "Your car isn't plugged in — plug it in to charge.",
    },
    target_soc: {
      target_soc_pct: 80, battery_kwh: 60, charge_power_kw: 7.4,
      commute_reserve_pct: 20, commute_margin_pct: 10,
      commute_cover_days: 1, commute_window_days: 7,
      commute_source: "charger", commute_efficiency: 18,
    },
    solar: {
      surplus_start: 1.4, surplus_stop: 0.4, surplus_debounce_min: 3,
      // max_current_a left empty: the integration then uses the charger's
      // full limit (40 A on a US Pulsar Plus, #39).
      min_current_a: 6, supply_voltage: 230, supply_phases: 1,
      solar_use_native: true, resume_eco_mode: "keep",
    },
    smart_solar: {
      target_soc_pct: 80, battery_kwh: 60, charge_power_kw: 7.4, surplus_start: 1.4,
      solar_max_soc: 100,
      solar_use_native: true, resume_eco_mode: "keep",
    },
  };
  const OWNER_NAMES = {
    wallbox_schedule: "Wallbox native schedule",
    integration: "Home Assistant Integration",
    addon: "Home Assistant Add-on",
    none: "None (manual / plug-in only)",
  };

  let entities = [];
  let entById = {};
  let notifyServices = [];     // the user's notify.* services (for the picker)
  let host = null;
  let currentMode = "off";
  let ownerState = null;       // gateway charge-control owner (from /api/status)
  let chargerCeiling = null;   // charger's max current, once the charger data loads

  let hideUnavailable = false;  // GUI toggle: only show entities with a live value

  // Saved-vs-editing state. savedSig is the signature of the config currently
  // committed to the integration; comparing it to the live form tells us
  // whether there are unsaved changes. savedCa is the saved config object,
  // rendered into the "Active now" line so the user always sees what's running.
  let savedSig = null;
  let savedCa = { mode: "off" };
  // The full charge_assistant config last loaded/saved — so turning the mode
  // "Off" can PRESERVE your settings (off = inert, not a wipe) instead of
  // saving just {mode:"off"} and erasing window/target/surplus/etc.
  let loadedCa = {};
  let isDirty = false;

  // Escapes for both text and double-quoted attribute contexts (entity ids land
  // in a value="…" attribute at line ~184; friendly names from HA state reach
  // innerHTML via buildSummary). Covers & < > " '.
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const nameOf = (eid) => (eid && entById[eid] ? entById[eid].name : eid);
  const DEAD = ["unavailable", "unknown", "none", ""];
  const isAvailable = (e) => !!e && e.state != null && !DEAD.includes(String(e.state).toLowerCase());
  const liveOf = (eid) => {
    const e = eid ? entById[eid] : null;
    if (!e || e.state == null) return null;
    return e.unit ? `${e.state} ${e.unit}` : `${e.state}`;
  };

  async function fetchJSON(path, opts) {
    try {
      const r = await fetch(path, Object.assign({ cache: "no-store" }, opts || {}));
      const body = await r.json().catch(() => ({}));
      return { ok: r.ok, status: r.status, body };
    } catch (e) {
      return { ok: false, status: 0, body: { error: "fetch_failed", detail: String(e) } };
    }
  }

  // ── entity / notify pickers — single type-to-search comboboxes ──
  function pickerSelects() {
    return Array.from(document.querySelectorAll("select[data-domains]"));
  }
  function notifyInputs() {
    return Array.from(document.querySelectorAll("input[data-notify]"));
  }

  function setupComboboxes() {
    // Entity pickers: single-select, value held in the (hidden) <select>.
    // Skip already-wired pickers so re-running this (e.g. after adding a vehicle
    // row) doesn't rebuild their <option>s and wipe the selected value.
    pickerSelects().forEach((sel) => {
      if (sel._combo) return;
      const domains = (sel.dataset.domains || "").split(",").map((s) => s.trim());
      const dc = sel.dataset.deviceClass || "";
      let matches = entities.filter((e) => domains.includes(e.domain));
      if (dc) {
        matches.sort((a, b) =>
          ((a.device_class === dc ? 0 : 1) - (b.device_class === dc ? 0 : 1)) ||
          a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
      }
      // Keep the hidden select populated so its .value can hold any entity_id.
      sel.innerHTML = '<option value=""></option>' +
        matches.map((e) => `<option value="${esc(e.entity_id)}"></option>`).join("");
      sel.style.display = "none";
      attachCombobox(sel, {
        multi: false,
        placeholder: "🔍 Search entities…",
        items: () => matches.map((e) => {
          const avail = isAvailable(e);
          return {
            value: e.entity_id, label: e.name, sub: e.entity_id,
            val: avail ? liveOf(e.entity_id) : "unavailable",
            avail,
            tag: dc && e.device_class === dc ? "suggested" : "",
          };
        }),
        display: (v) => (entById[v] ? entById[v].name : v),
        onChange: () => { updateLive(sel.id); updateSummary(); },
      });
      updateLive(sel.id);
    });
    // Notify fields: multi-select chips, value = comma-joined services.
    notifyInputs().forEach((inp) => {
      if (inp._combo) return;
      inp.style.display = "none";
      attachCombobox(inp, {
        multi: true,
        freeText: true,
        placeholder: "🔍 Add notify service…",
        items: () => notifyServices.map((s) => ({ value: s, label: s })),
        onChange: () => updateSummary(),
      });
    });
    // Fixed-positioned dropdowns must close on scroll/resize so they don't
    // drift away from their input. Ignore scrolls inside a list itself.
    if (!setupComboboxes._scrollBound) {
      setupComboboxes._scrollBound = true;
      window.addEventListener("scroll", (e) => {
        if (e.target && e.target.classList && e.target.classList.contains("ca-combo-list")) return;
        repositionOpenLists();
      }, true);
      window.addEventListener("resize", repositionOpenLists);
    }
  }

  // Reusable combobox over a hidden value-holder (a <select> or <input>).
  // value: single = "entity_id"; multi = "a,b,c".
  function attachCombobox(holder, cfg) {
    let C = holder._combo;
    if (!C) {
      const wrap = document.createElement("div");
      wrap.className = "ca-combo" + (cfg.multi ? " ca-combo-multi" : "");
      const chips = document.createElement("div");
      chips.className = "ca-combo-chips";
      const inp = document.createElement("input");
      inp.type = "text"; inp.className = "ca-combo-input"; inp.autocomplete = "off";
      inp.placeholder = cfg.placeholder || "Search…";
      const list = document.createElement("div");
      list.className = "ca-combo-list"; list.hidden = true;
      if (cfg.multi) wrap.appendChild(chips);
      wrap.appendChild(inp);
      holder.parentNode.insertBefore(wrap, holder);
      // The dropdown lives on <body>, not inside the form: a card's fade-in
      // transform would otherwise become the containing block for this
      // position:fixed element and throw off its coordinates. On body it's
      // always viewport-relative.
      document.body.appendChild(list);
      C = holder._combo = { wrap, chips, inp, list, cfg };
      inp.addEventListener("focus", () => openList(holder, inp.value));
      inp.addEventListener("input", () => openList(holder, inp.value));
      inp.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter" && cfg.multi && cfg.freeText && inp.value.trim()) {
          ev.preventDefault(); addMulti(holder, inp.value.trim()); inp.value = ""; openList(holder, "");
        } else if (ev.key === "Escape") { C.list.hidden = true; }
      });
      inp.addEventListener("blur", () => setTimeout(() => {
        C.list.hidden = true;
        if (!cfg.multi) syncSingle(holder); else inp.value = "";
      }, 160));
      // Selecting/clearing a value dispatches "change" on the hidden control.
      // Run the combo's own onChange (live preview + summary) — previously only
      // the form-level summary listener caught it, so the live value never
      // refreshed when you PICKED an entity (only on initial load).
      holder.addEventListener("change", () => { if (C.cfg.onChange) C.cfg.onChange(); });
    }
    refreshCombo(holder);
  }

  function openList(holder, query) {
    const C = holder._combo, q = (query || "").trim().toLowerCase();
    let items = C.cfg.items();
    if (C.cfg.multi) {
      const chosen = new Set(splitVals(holder.value));
      items = items.filter((it) => !chosen.has(it.value));
    }
    if (q) {
      const terms = q.split(/\s+/).filter(Boolean);   // each term must appear (substring, anywhere)
      items = items.filter((it) => {
        const hay = (it.label + " " + (it.sub || "")).toLowerCase();
        return terms.every((t) => hay.includes(t));
      });
    }
    if (hideUnavailable && !C.cfg.multi) {
      items = items.filter((it) => it.avail !== false || it.value === holder.value);
    }
    items = items.slice(0, 300);
    C.list.innerHTML = "";
    if (!C.cfg.multi) {
      C.list.appendChild(makeItem(holder, { value: "", label: "— none —" }));
    }
    items.forEach((it) => C.list.appendChild(makeItem(holder, it)));
    C.list.hidden = false;
    positionList(C);
  }

  // Fixed-position the dropdown to the input so it's never clipped by a card
  // or covered by a later card (escapes all overflow / stacking contexts).
  function positionList(C) {
    const r = C.inp.getBoundingClientRect();
    const maxH = 260, below = window.innerHeight - r.bottom;
    C.list.style.position = "fixed";
    C.list.style.left = r.left + "px";
    C.list.style.width = r.width + "px";
    if (below < maxH && r.top > below) {     // not enough room below → flip up
      C.list.style.top = "auto";
      C.list.style.bottom = (window.innerHeight - r.top + 4) + "px";
      C.list.style.maxHeight = Math.min(maxH, r.top - 8) + "px";
    } else {
      C.list.style.bottom = "auto";
      C.list.style.top = (r.bottom + 4) + "px";
      C.list.style.maxHeight = Math.min(maxH, below - 8) + "px";
    }
  }

  function closeAllLists() {
    [...pickerSelects(), ...notifyInputs()].forEach((h) => { if (h._combo) h._combo.list.hidden = true; });
  }

  // On page scroll/resize, keep any open dropdown glued to its input rather
  // than closing it — only close if the input scrolls out of view.
  function repositionOpenLists() {
    [...pickerSelects(), ...notifyInputs()].forEach((h) => {
      const C = h._combo;
      if (!C || C.list.hidden) return;
      const r = C.inp.getBoundingClientRect();
      if (r.bottom < 0 || r.top > window.innerHeight) { C.list.hidden = true; return; }
      positionList(C);
    });
  }

  function makeItem(holder, it) {
    const C = holder._combo;
    const row = document.createElement("div");
    row.className = "ca-combo-item"
      + (it.tag === "suggested" ? " suggested" : "")
      + (it.avail === false ? " unavail" : "");
    const main = document.createElement("div");
    main.className = "ci-main";
    const name = document.createElement("span");
    name.className = "ci-name"; name.textContent = it.label;
    main.appendChild(name);
    if (it.sub && it.sub !== it.label) {
      const sub = document.createElement("span");
      sub.className = "ci-sub"; sub.textContent = it.sub;
      main.appendChild(sub);
    }
    row.appendChild(main);
    if (it.val != null) {
      const v = document.createElement("span");
      v.className = "ci-val" + (it.avail === false ? " bad" : "");
      v.textContent = it.val;
      row.appendChild(v);
    }
    row.addEventListener("mousedown", (ev) => {
      ev.preventDefault();
      if (C.cfg.multi) { if (it.value) addMulti(holder, it.value); C.inp.value = ""; openList(holder, ""); }
      else { holder.value = it.value; syncSingle(holder); C.list.hidden = true; holder.dispatchEvent(new Event("change", { bubbles: true })); }
    });
    return row;
  }

  function splitVals(v) {
    return String(v || "").split(",").map((s) => s.trim()).filter(Boolean);
  }
  function addMulti(holder, val) {
    const vals = splitVals(holder.value);
    if (!vals.includes(val)) vals.push(val);
    holder.value = vals.join(",");
    refreshCombo(holder);
    holder.dispatchEvent(new Event("change", { bubbles: true }));
  }
  function removeMulti(holder, val) {
    holder.value = splitVals(holder.value).filter((v) => v !== val).join(",");
    refreshCombo(holder);
    holder.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function syncSingle(holder) {
    const C = holder._combo;
    C.inp.value = holder.value ? C.cfg.display(holder.value) : "";
  }

  function refreshCombo(holder) {
    const C = holder._combo;
    if (!C) return;
    if (C.cfg.multi) {
      C.chips.innerHTML = "";
      splitVals(holder.value).forEach((val) => {
        const chip = document.createElement("span");
        chip.className = "ca-chip";
        const t = document.createElement("span"); t.textContent = val; chip.appendChild(t);
        const x = document.createElement("button");
        x.type = "button"; x.className = "ca-chip-x"; x.textContent = "×";
        x.addEventListener("click", () => removeMulti(holder, val));
        chip.appendChild(x);
        C.chips.appendChild(chip);
      });
    } else {
      syncSingle(holder);
    }
  }

  function refreshAllCombos() {
    pickerSelects().forEach((s) => s._combo && refreshCombo(s));
    notifyInputs().forEach((i) => i._combo && refreshCombo(i));
  }

  // ── tooltips (hover help on every field) ────────────────────────
  const MODE_TIPS = {
    off: "Assistant does nothing — your charger works exactly as it does now.",
    reminder: "Only sends notifications to nudge you to plug in. Never controls charging.",
    target_soc: "Charges up to a target battery level then stops; can time it for a departure, follow cheapest hours, and cap price.",
    solar: "Charges from excess solar — starts/stops (and optionally modulates current) to follow your surplus.",
  };
  const TOOLTIPS = {
    "trig-arrival": "Remind me when a presence entity turns 'home'.",
    arrival_entity: "The person/device_tracker whose arrival home triggers a reminder.",
    "trig-nightly": "Remind me at a fixed time every evening.",
    nightly_time: "Local time of the nightly reminder.",
    "trig-lead": "Remind me a set number of hours before the charger's next scheduled charge.",
    lead_hours: "How many hours before the scheduled charge to remind.",
    "trig-tariff": "Remind me when the electricity price drops to/below a threshold.",
    tariff_entity: "A price sensor (e.g. Amber). The reminder fires when its value drops to your threshold.",
    tariff_below: "Notify when the price entity is at or below this value.",
    "trig-solar": "Remind me to plug in when there's spare solar. Needs a surplus source set in the Solar settings; only fires while the car is unplugged.",
    solar_remind_kw: "Nudge once surplus reaches this many kW. Blank uses your charge-start level (≈1.4 kW default).",
    soc_entity: "Your car's battery-level sensor. Used to skip reminders when already charged enough.",
    skip_above_pct: "Don't remind if the battery is already at/above this %.",
    soc_max_age_min: "Ignore the battery reading if it's older than this many minutes (stale data).",
    quiet_start: "Start of quiet hours — no reminders during this window.",
    quiet_end: "End of quiet hours.",
    only_if_scheduled: "Only remind if a charge is scheduled within the window below.",
    scheduled_within_h: "How many hours ahead counts as 'scheduled soon'.",
    notify_service: "HA notify service(s) that push to your phone. Add more than one to notify several targets.",
    title: "Notification title.",
    tap_path: "Dashboard path the notification opens when tapped (e.g. /lovelace/energy).",
    message: "Notification body text.",
    actionable: "Add Start / Snooze / Skip buttons to the notification (HA mobile app).",
    escalate_min: "Re-send the reminder after this many minutes if still unplugged (0 = don't).",
    soc_entity_t: "Required — the battery-level sensor the assistant reads to know when to stop.",
    target_soc_pct: "Everyday charge ceiling. Charging stops here (80% is kind to the battery).",
    target_autostart: "Also START charging when below target and plugged in (not just stop at target).",
    commute_enabled: "Learn how much you drive each day (from real charge history) and set the target automatically — enough for your commute plus a margin, no more.",
    commute_reserve_pct: "Never let the learned target fall below this — a floor so you always have a buffer.",
    commute_margin_pct: "Extra headroom added on top of your learned daily use.",
    commute_cover_days: "How many days of driving each charge should cover (1 = top up to one day's use; 2 = charge less often).",
    commute_window_days: "How many days of charge history to average your daily use over.",
    commute_source: "Where daily use comes from. Charger energy needs no car integration. Odometer/SOC read your car integration's history — distance-true and they still count driving when you charge somewhere else.",
    commute_odometer_entity: "A total-distance (km) sensor from your car integration.",
    commute_efficiency_source: "How the km→energy efficiency is set. Auto learns your real kWh/100km from odometer distance vs battery-level drops (self-calibrating); Fixed uses a set number; Sensor reads a consumption entity.",
    commute_efficiency: "Your car's real-world consumption — turns km/day into energy/day.",
    commute_efficiency_entity: "A consumption/efficiency sensor from your car integration (kWh/100km).",
    departure_time: "Be ready by this time — charging starts just-in-time to reach target by then.",
    battery_kwh: "Battery capacity, used to estimate how long charging takes.",
    charge_power_kw: "Typical charge power, used to estimate charging duration.",
    cheapest_window: "Charge only during the cheapest forecast hours that still reach target by departure.",
    price_entity: "A price sensor with a forecast (Amber/Nord Pool/Tibber). Required for cheapest-hours.",
    trip_target_pct: "A higher one-off target for an upcoming trip (e.g. 100%).",
    trip_until: "The trip target applies until this date/time, then reverts to the everyday target.",
    price_cap: "Never charge above this price (your departure time still overrides if needed to be ready).",
    skip_night_above_pct: "On the chosen nights, a car at or above this level isn't charged from the grid, leaving the day to solar. Empty = off.",
    skip_night_above_pct_ss: "On the chosen nights, a car at or above this level isn't charged from the grid, leaving the day to solar. Empty = off.",
    notify_service_t: "HA notify service(s) for charge start/stop alerts. Optional.",
    surplus_source: "Where 'available surplus' comes from: a sensor, your grid power, or solar minus house load.",
    surplus_entity: "A sensor that reports power available to divert to charging.",
    grid_entity: "Your grid-power sensor (exported power becomes surplus).",
    grid_export_negative: "Tick if your grid sensor reads negative when exporting (most whole-home meters do).",
    solar_entity: "Solar production sensor.",
    load_entity: "House load sensor. Surplus = solar − house load.",
    surplus_start: "Start charging when surplus rises to/above this (your sensor's units).",
    surplus_stop: "Stop charging when surplus falls to/below this.",
    surplus_debounce_min: "Surplus must hold past the threshold this long before acting (rides out clouds).",
    solar_dynamic: "Advanced: modulate the charge current to track surplus instead of plain on/off.",
    min_current_a: "Lowest charge current the assistant will set (charger min is 6 A).",
    max_current_a: "Highest charge current the assistant will set. Leave empty for your charger's full limit.",
    supply_voltage: "Your supply voltage — used to convert surplus power to amps.",
    supply_phases: "Number of phases — used to convert surplus power to amps.",
    load_limit_w: "Trim charge current so total house draw stays under this (0 = off).",
    load_power_entity: "House/grid power sensor for the load limit (else the charger's own meter is used).",
    solar_use_native: "When your charger has a built-in Eco-Smart (Full Green / Eco Smart) solar feature, let it follow the sun itself instead of Home Assistant driving start/stop. Turn off to force HA emulation (HA modulates the charge current to follow your surplus).",
    resume_eco_mode: "After a managed charge ends, hand back to the charger's native mode. 'Leave as set' keeps whatever mode it was in; the others force that Eco-Smart mode.",
    notify_service_s: "HA notify service(s) for solar charge start/stop alerts. Optional.",
    poll_interval: "How often the integration reads the gateway (5–300 s).",
    window_enabled: "Only let the assistant charge during a set window — e.g. midnight–6am — so it never runs when power is expensive.",
    window_start: "Start of the cheap window (local time). Can be later than the end to cross midnight.",
    window_end: "End of the cheap window (local time).",
    window_finish_buffer_min: "Plan to finish this many minutes before the window ends (default 30), so a late start or a slower real charge rate still lands inside the cheap window.",
    window_timing: "Where the charge sits in the window. As late as possible finishes at the end; centred leaves slack both sides; as early as possible starts when the window opens, so a car that charges slower than planned still finishes.",
    window_edge_margin_min: "Start and stop this many minutes inside the window (default 3), so a start or stop never lands on the tariff boundary if your provider logs in 5 or 15 minute blocks.",
    window_overrun: "If the target isn't reached by the window end, keep charging past it until it is.",
    window_prestart: "If a departure is set and the cheap window is too short, start before it so you're still ready in time.",
    window_cost_warn: "Send a notification whenever a charge runs outside the cheap window (a pricier period), so you can stop it if you'd rather wait.",
    rl_enabled: "Also send plug-in reminders on top of this charging strategy. Notifications only — never controls charging.",
    arrival_entity_l: "Remind me to plug in when this person/device gets home.",
    nightly_time_l: "Remind me to plug in at this time every evening.",
    lead_hours_l: "Remind me this many hours before the charger's next scheduled charge.",
    tariff_entity_l: "Price sensor that triggers a reminder when the rate drops.",
    solar_remind_kw_l: "Nudge me to plug in when solar surplus reaches this (your surplus source's units). Blank = your charge-start level.",
    home_entity_l: "Only send reminders when this person/device is home. Leave blank for no home check.",
    tariff_below_l: "Remind me when the price entity is at/below this value.",
    notify_service_l: "HA notify service for the plug-in reminders (can differ from the charge-event alerts).",
  };
  function applyTooltips() {
    Object.entries(TOOLTIPS).forEach(([id, tip]) => {
      const el = $(id);
      if (!el) return;
      const field = el.closest(".ca-field") || el.closest(".ca-trigger") || el.closest(".ca-check") || el;
      field.title = tip;                          // hover anywhere on the field
      // Visible ⓘ affordance on the field's label so the help is discoverable.
      const label = field.matches(".ca-check") ? field : (field.querySelector("label") || field);
      if (label && !label.querySelector(".ca-tip")) {
        const tip_el = document.createElement("span");
        tip_el.className = "ca-tip";
        tip_el.textContent = "ⓘ";
        tip_el.title = tip;
        label.appendChild(tip_el);
      }
    });
    document.querySelectorAll(".ca-mode").forEach((m) => {
      const t = MODE_TIPS[m.dataset.mode];
      if (t) m.title = t;
    });
  }

  function updateLive(selId) {
    const span = document.querySelector(`[data-live-for="${selId}"]`);
    if (!span) return;
    const sel = $(selId);
    const e = sel && sel.value ? entById[sel.value] : null;
    span.classList.remove("live-ok", "live-bad");
    if (!e) { span.textContent = "—"; return; }
    if (!isAvailable(e)) {                 // warn: picked entity has no usable value
      span.textContent = "⚠ unavailable";
      span.classList.add("live-bad");
      return;
    }
    span.textContent = e.unit ? `${e.state} ${e.unit}` : `${e.state}`;
    span.classList.add("live-ok");
  }

  // ── load ────────────────────────────────────────────────────────
  async function loadEntities() {
    const r = await fetchJSON("api/ha/states");
    if (!r.ok) {
      $("ca-no-bridge").hidden = false;
      $("ca-bridge-detail").textContent = r.body.detail || r.body.error || `HTTP ${r.status}`;
      $("ca-form").hidden = true;
      return false;
    }
    entities = r.body.entities || [];
    entById = {};
    entities.forEach((e) => { entById[e.entity_id] = e; });
    return true;
  }

  async function loadConfig() {
    // With multiple gateways, target the active one's integration entry so the
    // GUI edits the right charger. (Single-gateway installs resolve to it
    // regardless.) gw.js resolves wbReady once the gateway list has loaded.
    if (window.wbReady) { try { await window.wbReady; } catch (e) { /* ignore */ } }
    const activeIp = (window.wbActiveGatewayIp && window.wbActiveGatewayIp()) || "";
    const cfgUrl = activeIp ? ("api/ha/config?host=" + encodeURIComponent(activeIp)) : "api/ha/config";
    const r = await fetchJSON(cfgUrl);
    if (!r.ok) {
      // Integration installed but too old to expose get_config — actionable,
      // distinct from a generic "can't reach HA" (which is the token/502 case).
      if (r.body && r.body.error === "integration_outdated") {
        $("ca-outdated").hidden = false;
        if (r.body.min_version) $("ca-min-version").textContent = r.body.min_version;
        $("ca-outdated-detail").textContent = r.body.detail || "";
      } else {
        $("ca-no-bridge").hidden = false;
        $("ca-bridge-detail").textContent = r.body.detail || r.body.error || `HTTP ${r.status}`;
      }
      $("ca-form").hidden = true;
      return;
    }
    if (!r.body.found) {
      $("ca-no-integration").hidden = false;
      $("ca-form").hidden = true;
      return;
    }
    host = r.body.host || activeIp || null;
    const opts = r.body.options || {};
    const ca = opts.charge_assistant || {};
    loadedCa = { ...ca };   // remember the full config so "Off" can preserve it
    // Top-level integration tunables (not under charge_assistant).
    const pi = $("poll_interval");
    if (pi) pi.value = opts.poll_interval == null ? "" : opts.poll_interval;
    const ar = $("auto_resume_eco");
    if (ar) ar.checked = opts.auto_resume_eco !== false;   // default on
    const rd = $("release_default");
    if (rd) rd.value = opts.release_default || "resume_eco";  // top-level: handback default (hand back to charger's own schedule/solar)
    applyConfig(ca);
    $("ca-form").hidden = false;
    $("ca-actionbar").hidden = false;
    snapshotSaved();   // form now mirrors the saved config → Active-now + clean
    loadOwner();
    loadSolarEntries();   // forecast integrations for the solar plan checkboxes
  }

  // Charge-control owner — read the gateway's current value and reflect it in
  // the dropdown. Settable here (writes straight to the gateway via the
  // /api/control_owner proxy) so the user never opens the gateway's own page.
  async function loadOwner() {
    const sel = $("ctrl-owner-select");
    const r = await fetchJSON("api/status");
    const owner = r.ok && r.body ? (r.body.control_owner || "") : "";
    ownerState = owner || null;
    if (sel && owner) sel.value = owner;
    // Capability gating: the original Zentri Pulsar can't do live current
    // control over BLE — disable dynamic-current for it.
    applyCapabilities(r.ok && r.body ? !!r.body.zentri : false,
                      r.ok && r.body ? r.body.eco_smart : undefined,
                      r.ok && r.body ? r.body.meter : undefined);
    // Current fields follow the charger's own limit (40 A on a US Pulsar Plus),
    // not a fixed 32 A (#39). Only when the charger data actually loaded.
    const ch = await fetchJSON("api/charger");
    if (ch.ok && ch.body) {
      const rt = (ch.body.realtime && ch.body.realtime.r) || null;
      const st = (ch.body.status && ch.body.status.r) || null;
      // The note only names a ceiling the charger has reported (not the 32 A default).
      chargerCeiling = wbCurrentLimits.knownCeiling(rt, st, r.ok ? r.body : null);
      wbCurrentLimits.applyCeiling(wbCurrentLimits.ceilingFrom(rt, st, r.ok ? r.body : null),
                                   ["min_current_a", "max_current_a"]);
      updateMaxCurrentNote();
    }
    updateOwnerWarn();
    updateSummary();
  }

  // Point out a max current below the charger's ceiling (older forms saved
  // 32 A on their own). The value is kept; clearing it uses the full ceiling.
  function updateMaxCurrentNote() {
    const note = $("max_current_note");
    if (!note) return;
    const v = chargerCeiling == null ? null
      : wbCurrentLimits.belowCeiling($("max_current_a").value, chargerCeiling);
    note.hidden = v == null;
    if (v != null) {
      note.textContent = `Your charger can do ${chargerCeiling} A. Clear this to use the full ${chargerCeiling} A.`;
    }
  }

  // Write the owner to the gateway. Returns true on success.
  async function setOwner(owner) {
    const r = await fetchJSON("api/control_owner", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: "owner=" + encodeURIComponent(owner),
    });
    if (r.ok && r.body && r.body.ok) {
      ownerState = owner;
      const sel = $("ctrl-owner-select");
      if (sel) sel.value = owner;
      updateOwnerWarn();
      updateSummary();
      return true;
    }
    return false;
  }

  function applyCapabilities(isZentri, ecoSmart, hasMeter) {
    const warn = $("ca-dyn-warn");
    const dyn = $("solar_dynamic");
    if (warn) warn.hidden = !isZentri;
    if (dyn && isZentri) {
      dyn.checked = false;
      dyn.disabled = true;
    } else if (dyn) {
      dyn.disabled = false;
    }
    // Grey out the "restore which Eco-Smart mode" pickers when the charger has
    // no Eco-Smart (the server already no-ops the restore without it). Prefer
    // the firmware's explicit `eco_smart` capability (#163/#175); fall back to
    // the no-Power-Boost-meter proxy on older firmware that doesn't report it.
    // Unknown (both undefined) → leave enabled.
    const noEco = (ecoSmart === false) ||
                  (ecoSmart === undefined && hasMeter === false);
    ["resume_eco_mode", "resume_eco_mode_ss"].forEach((id) => {
      const el = $(id);
      if (!el) return;
      // DON'T overwrite the saved value — a disabled <select> still reports its
      // .value on save, so forcing "keep" here would erase the user's choice.
      el.disabled = noEco;
    });
  }

  function applyConfig(ca) {
    // scalar + entity fields
    Object.entries(FIELDS).forEach(([fid, key]) => {
      const el = $(fid);
      if (!el) return;
      const v = ca[key] == null ? FIELD_DEFAULTS[key] : ca[key];
      el.value = v == null ? "" : v;
    });
    // checkboxes
    Object.entries(CHECKS).forEach(([fid, key]) => {
      const el = $(fid);
      // A few settings are on unless turned off (the integration's default).
      if (el) el.checked = (key in ca) ? !!ca[key] : CHECKS_DEFAULT_ON.has(key);
    });
    // nights the overnight grid charge may be skipped (night_skip in the integration)
    const nights = Array.isArray(ca.skip_night_days) ? ca.skip_night_days : [];
    document.querySelectorAll(".ca-nights [data-night]").forEach((cb) => {
      cb.checked = nights.includes(cb.dataset.night);
    });
    // triggers
    const trigs = Array.isArray(ca.triggers) ? ca.triggers : [];
    TRIGGERS.forEach((t) => {
      const cb = $(`trig-${t}`);
      if (cb) cb.checked = trigs.includes(t);
    });
    renderCars(ca.cars);
    refreshTriggerBodies();
    toggleScheduledWithin();
    toggleCheapest();
    toggleCommute();
    toggleBalance();
    // Surplus-source defaults (entity mode; grid-export-negative defaults on).
    if (!$("surplus_source").value) $("surplus_source").value = "entity";
    $("grid_export_negative").checked = ca.grid_export_negative !== false;
    toggleSurplusSource();
    // smart_solar surplus source mirrors the solar one (own fields).
    if ($("surplus_source_ss") && !$("surplus_source_ss").value) $("surplus_source_ss").value = "entity";
    if ($("grid_export_negative_ss")) $("grid_export_negative_ss").checked = ca.grid_export_negative !== false;
    toggleSurplusSourceSS();
    // Native Eco-Smart preference (default ON) + resume-mode (default "keep"),
    // in both Solar and Smart+Solar sections. Mirrors the default-on
    // grid_export_negative checkbox and the surplus_source select defaulting.
    $("solar_use_native").checked = ca.solar_use_native !== false;
    if ($("solar_use_native_ss")) $("solar_use_native_ss").checked = ca.solar_use_native !== false;
    if (!$("resume_eco_mode").value) $("resume_eco_mode").value = "keep";
    if ($("resume_eco_mode_ss") && !$("resume_eco_mode_ss").value) $("resume_eco_mode_ss").value = "keep";
    // Efficiency source defaults to Auto (matches the integration default when
    // odometer + SOC + battery are all set).
    // Backward-compat: an install that already has a fixed efficiency stays on
    // Fixed (don't silently switch it to auto-learning); Auto only for new configs.
    if ($("commute_efficiency_source") && !$("commute_efficiency_source").value) $("commute_efficiency_source").value = (ca.commute_efficiency != null && ca.commute_efficiency !== "") ? "fixed" : "auto";
    // Auto-start grace + charging window (shared acting-mode card).
    if ($("autostart_grace_min")) $("autostart_grace_min").value = ca.autostart_grace_min || 0;
    Object.entries(WINDOW_FIELDS).forEach(([fid, key]) => {
      const el = $(fid); if (el) el.value = ca[key] == null ? "" : ca[key];
    });
    // Finish buffer before the window end (integration 0.37.5+; empty = 30 min).
    if ($("window_finish_buffer_min")) {
      $("window_finish_buffer_min").value = ca.window_finish_buffer_min == null ? "" : ca.window_finish_buffer_min;
    }
    // Where the charge sits in the window, and the edge margin (integration
    // 0.39.1+; default late / 3 min).
    if ($("window_timing")) $("window_timing").value = ca.window_timing || "late";
    if ($("window_edge_margin_min")) {
      $("window_edge_margin_min").value = ca.window_edge_margin_min == null ? "" : ca.window_edge_margin_min;
    }
    Object.entries(WINDOW_CHECKS).forEach(([fid, key]) => {
      const el = $(fid); if (el) el.checked = !!ca[key];
    });
    toggleWindow();
    applySolarPlan(ca);
    // Plug-in reminder layer (nested `reminder` sub-dict).
    const rl = (ca.reminder && typeof ca.reminder === "object") ? ca.reminder : {};
    if ($("rl_enabled")) $("rl_enabled").checked = !!rl.enabled;
    RL_TRIGGERS.forEach((t) => {
      const cb = $(`rl-trig-${t}`);
      if (cb) cb.checked = Array.isArray(rl.triggers) && rl.triggers.includes(t);
    });
    Object.entries(RL_FIELDS).forEach(([fid, key]) => {
      const el = $(fid); if (el) el.value = rl[key] == null ? "" : rl[key];
    });
    toggleReminderLayer();
    refreshRLTriggerBodies();
    refreshAllCombos();   // sync combobox displays/chips to the loaded values
    pickerSelects().forEach((s) => updateLive(s.id));
    selectMode(ca.mode || "off", { fromLoad: true });
  }

  // ── mode + conditional UI ───────────────────────────────────────
  const MODE_NAMES = { off: "Off", reminder: "Reminder", target_soc: "Smart charge", solar: "Solar", smart_solar: "Smart + Solar" };

  function selectMode(mode, opts) {
    if (!MODE_KEYS[mode]) mode = "off";
    currentMode = mode;
    document.querySelectorAll(".ca-mode").forEach((el) => {
      el.classList.toggle("active", el.dataset.mode === mode);
    });
    document.querySelectorAll(".ca-mode-section").forEach((el) => {
      el.classList.toggle("ca-active", el.dataset.section === mode);
    });
    // Shared acting-mode cards. data-acting = ANY acting strategy (e.g. the
    // plug-in reminder layer). data-modes = only the listed strategies (the
    // grace + window cards: pure Solar uses neither, so they hide there).
    const acting = ACTING_MODES.includes(mode);
    document.querySelectorAll("[data-acting]").forEach((el) => { el.hidden = !acting; });
    document.querySelectorAll("[data-modes]").forEach((el) => {
      el.hidden = !el.dataset.modes.split(",").map((s) => s.trim()).includes(mode);
    });
    // The window only gates GRID charging in Smart+Solar — solar still charges
    // on surplus anytime — so a night window must not read as "blocks solar".
    const wd = $("window-desc");
    if (wd) wd.textContent = (mode === "smart_solar")
      ? "Limits GRID top-up to cheap hours (e.g. midnight–6am). Solar still charges anytime there's surplus."
      : (mode === "solar")
      ? "Your daytime solar hours (e.g. 8am–5pm). HA charges on surplus within them; outside them you can keep the charger's own night schedule running (below)."
      : "Restrict charging to cheap hours (e.g. midnight–6am) so it never runs when power is expensive.";
    const form = $("ca-form");
    if (form) form.dataset.mode = mode;
    const pill = $("ca-mode-pill");
    if (pill) { pill.textContent = MODE_NAMES[mode] || ""; pill.hidden = (mode === "off"); }
    // On a user click (not initial load), seed empty fields with smart defaults.
    if (!(opts && opts.fromLoad)) applyDefaults(mode);
    updateOwnerWarn();
    updateSummary();
  }

  function applyDefaults(mode) {
    const d = DEFAULTS[mode];
    const section = document.querySelector(`.ca-mode-section[data-section="${mode}"]`);
    if (d) {
      Object.entries(FIELDS).forEach(([fid, key]) => {
        if (!(key in d)) return;
        const el = $(fid);
        if (!el || (section && !section.contains(el))) return;
        if (el.value === "" || el.value == null) el.value = d[key];
      });
    }
    // Commute fields live in the relocated (shared) card, outside the mode
    // section, so the section-scoped loop above skips them — seed by id here.
    if (COMMUTE_MODES.includes(mode)) {
      const cd = { commute_reserve_pct: 20, commute_margin_pct: 10,
                   commute_cover_days: 1, commute_window_days: 7, commute_efficiency: 18 };
      Object.entries(cd).forEach(([fid, val]) => {
        const el = $(fid);
        if (el && (el.value === "" || el.value == null)) el.value = val;
      });
    }
  }

  // Acting modes (target/solar) only run when the gateway hands us control.
  function updateOwnerWarn() {
    const warn = $("ca-owner-warn");
    if (!warn) return;
    const acting = currentMode === "target_soc" || currentMode === "solar";
    const blocked = acting && ownerState && ownerState !== "integration";
    warn.hidden = !blocked;
    if (blocked) $("ca-owner-cur").textContent = OWNER_NAMES[ownerState] || ownerState;
  }

  // Live plain-English summary of what the assistant will do.
  function updateSummary() {
    updatePriceForecastHint();
    const box = $("ca-summary");
    const out = $("ca-summary-text");
    if (box && out) {
      const html = buildSummary();
      if (!html) { box.hidden = true; }
      else { box.hidden = false; out.innerHTML = html; }
    }
    checkDirty();
  }

  // ── saved vs. being-edited ──────────────────────────────────────
  // A stable signature of the config the form currently describes. Compared to
  // the saved signature to detect unsaved changes. Object key order from
  // gather() + FIELDS iteration is deterministic, so JSON string compare works.
  function signature() {
    const ca = gather();
    const pi = $("poll_interval");
    const poll = pi && pi.value !== "" && Number.isFinite(Number(pi.value)) ? Number(pi.value) : null;
    const ar = $("auto_resume_eco");
    const autoResume = ar ? !!ar.checked : true;
    return JSON.stringify({ ca, poll, autoResume });
  }

  // Capture the current form as "saved" — after load and after a successful
  // save. Renders the Active-now line and resets the dirty state to clean.
  function snapshotSaved() {
    savedCa = gather();
    savedSig = signature();
    renderActive();
    setDirty(false);
  }

  function checkDirty() {
    if (savedSig == null) return;        // nothing snapshotted yet (initial load)
    setDirty(signature() !== savedSig);
  }

  function setDirty(dirty) {
    isDirty = dirty;
    const d = $("ca-dirty");
    if (d) {
      d.textContent = dirty ? "● Unsaved changes" : "✓ Up to date";
      d.className = "ca-dirty " + (dirty ? "dirty" : "clean");
    }
    const tag = $("ca-summary-tag");
    if (tag) tag.hidden = !dirty;        // mark the live summary as a preview while dirty
    const save = $("ca-save");
    if (save) save.disabled = !dirty;    // nothing to save when the form matches saved
    const bar = $("ca-actionbar");
    if (bar) bar.classList.toggle("has-changes", dirty);
  }

  // Render the "Active now" line from the SAVED config (not the live form),
  // using the shared summary module so it matches the dashboard card exactly.
  function renderActive() {
    const box = $("ca-active");
    const txt = $("ca-active-text");
    if (!box || !txt || !window.CASummary) return;
    txt.textContent = CASummary.text(savedCa, nameOf);
    box.hidden = false;
  }

  function buildSummary() {
    const b = (s) => `<b>${esc(s)}</b>`;
    if (currentMode === "off") return "";

    if (currentMode === "reminder") {
      const on = TRIGGERS.filter((t) => { const cb = $(`trig-${t}`); return cb && cb.checked; });
      if (!on.length) return "Pick at least one trigger above to get reminders.";
      const parts = on.map((t) => {
        if (t === "arrival") return `when ${b(nameOf($("arrival_entity").value) || "someone")} gets home`;
        if (t === "nightly") return `every night at ${b($("nightly_time").value || "a set time")}`;
        if (t === "lead") { const h = $("lead_hours").value; return `${b(h ? h + "h" : "a few hours")} before a scheduled charge`; }
        if (t === "tariff") return `when the price drops to ${b($("tariff_below").value || "your threshold")}`;
        return "";
      });
      let s = `If the car isn't plugged in, I'll remind you ${joinList(parts)}`;
      const svc = $("notify_service").value;
      s += svc ? ` via ${b(svc)}.` : ".";
      const conds = [];
      if ($("skip_above_pct").value) conds.push(`already above ${b($("skip_above_pct").value + "%")}`);
      if ($("quiet_start").value && $("quiet_end").value) conds.push(`between ${b($("quiet_start").value)} and ${b($("quiet_end").value)}`);
      if ($("only_if_scheduled").checked) s += " Only when a charge is scheduled soon.";
      if (conds.length) s += ` I'll stay quiet if the battery is ${conds.join(" or ")}.`;
      return s;
    }

    if (currentMode === "target_soc") {
      const soc = $("soc_entity_t").value;
      if (!soc) return "Pick a battery-level entity so I know when to stop.";
      const cap = ($("target_soc_pct").value || "80") + "%";
      let s;
      if ($("commute_enabled").checked) {
        const cover = $("commute_cover_days").value || "1";
        const d = cover === "1" ? "a day's" : `${cover} days'`;
        const src = ($("commute_source") || {}).value || "charger";
        const odo = $("commute_odometer_entity").value;
        const esrc = ($("commute_efficiency_source") || {}).value || "auto";
        const effEnt = $("commute_efficiency_entity") && $("commute_efficiency_entity").value;
        const effPhrase = esrc === "auto"
          ? " (efficiency learned from your driving)"
          : esrc === "sensor"
          ? (effEnt ? ` (efficiency from ${b(nameOf(effEnt))})` : "")
          : ` (at ${b(($("commute_efficiency").value || "18") + " kWh/100km")})`;
        const srcPhrase = src === "odometer"
          ? `from ${odo ? b(nameOf(odo)) : "your car's odometer"}${effPhrase}`
          : src === "soc"
          ? "from your car's battery-level drop"
          : "from charger energy used";
        s = `I'll learn how much you drive ${srcPhrase} and charge enough for ${b(d)} commute ` +
            `(plus ${b(($("commute_margin_pct").value || "10") + "%")} margin, ` +
            `never below ${b(($("commute_reserve_pct").value || "20") + "%")}, ` +
            `capped at ${b(cap)})`;
        if ($("departure_time").value) s += `, ready by ${b($("departure_time").value)}`;
        s += `, reading ${b(nameOf(soc))}`;
        const lv = liveOf(soc);
        if (lv) s += ` (now ${b(lv)})`;
        s += ".";
        if ($("cheapest_window").checked && $("price_entity").value) {
          s += " I'll top up only in the cheapest hours.";
        }
        return s + windowClause() + reminderLayerClause();
      }
      s = `I'll charge up to ${b(cap)}`;
      if ($("departure_time").value) s += `, ready by ${b($("departure_time").value)}`;
      s += `, reading ${b(nameOf(soc))}`;
      const live = liveOf(soc);
      if (live) s += ` (now ${b(live)})`;
      s += ".";
      if ($("cheapest_window").checked) {
        const pe = $("price_entity").value;
        const e = pe ? entById[pe] : null;
        if (pe && e && e.has_forecast) {
          s += ` I'll charge only in the cheapest hours from ${b(nameOf(pe))}, but always ready in time.`;
        } else if (pe) {
          s += " (Cheapest-hours is on, but that price sensor has no forecast — I'll just charge in time for departure.)";
        } else {
          s += " Pick a price forecast entity to charge in the cheapest hours.";
        }
      } else if ($("target_autostart").checked) {
        s += " I'll also start charging when it drops below target.";
      } else {
        s += " I'll stop at the target but won't auto-start.";
      }
      return s + windowClause() + reminderLayerClause();
    }

    if (currentMode === "solar") {
      const src = ($("surplus_source").value) || "entity";
      let label = null, liveEnt = null;
      if (src === "grid") {
        const ge = $("grid_entity").value;
        if (ge) { label = "surplus from " + nameOf(ge); liveEnt = ge; }
      } else if (src === "solar_load") {
        const se = $("solar_entity").value, le = $("load_entity").value;
        if (se && le) label = nameOf(se) + " − " + nameOf(le);
      } else {
        const sp = $("surplus_entity").value;
        if (sp) { label = nameOf(sp); liveEnt = sp; }
      }
      if (!label) return "Pick your surplus source to follow.";
      let s = `I'll charge when ${b(label)} rises to ${b($("surplus_start").value || "the start")}`;
      const live = liveEnt ? liveOf(liveEnt) : null;
      if (live) s += ` (now ${b(live)})`;
      s += `, and pause when it falls to ${b($("surplus_stop").value || "the stop")}.`;
      if ($("solar_dynamic").checked) {
        s += ` I'll modulate the current ${b(($("min_current_a").value || "6") + "–" + ($("max_current_a").value || $("max_current_a").placeholder || "32") + " A")} to track the surplus`;
        s += $("load_limit_w").value && Number($("load_limit_w").value) > 0
          ? `, keeping total house draw under ${b($("load_limit_w").value + " W")}.` : ".";
      }
      return s + windowClause() + coexistClause() + reminderLayerClause();
    }

    if (currentMode === "smart_solar") {
      const soc = $("soc_entity_ss").value;
      if (!soc) return "Pick a battery-level entity so I know when to stop.";
      let s = `I'll charge up to ${b(($("target_soc_pct_ss").value || "80") + "%")} on ${b(nameOf(soc))}`;
      const live = liveOf(soc);
      if (live) s += ` (now ${b(live)})`;
      s += ", from <b>solar surplus</b> whenever it's available";
      if ($("departure_time_ss").value) {
        s += `, topping up from grid only as needed to be ready by ${b($("departure_time_ss").value)}`;
      } else {
        s += ", topping up from grid inside your window";
      }
      s += ".";
      return s + windowClause() + reminderLayerClause();
    }
    return "";
  }

  function joinList(parts) {
    if (parts.length === 1) return parts[0];
    if (parts.length === 2) return `${parts[0]} or ${parts[1]}`;
    return parts.slice(0, -1).join(", ") + ", or " + parts[parts.length - 1];
  }

  function refreshTriggerBodies() {
    document.querySelectorAll(".ca-trigger").forEach((el) => {
      const cb = $(`trig-${el.dataset.trigger}`);
      el.classList.toggle("on", !!(cb && cb.checked));
    });
  }

  function toggleScheduledWithin() {
    const w = $("scheduled_within_wrap");
    if (w) w.hidden = !$("only_if_scheduled").checked;
  }

  function toggleCheapest() {
    const w = $("cheapest-wrap");
    if (w) w.hidden = !$("cheapest_window").checked;
    updatePriceForecastHint();
  }

  function toggleCommute() {
    const w = $("commute-wrap");
    if (w) w.hidden = !$("commute_enabled").checked;
    toggleCommuteSource();
  }

  // ── Plan around tomorrow's solar (integration solar_planner) ─────────────
  const SOLAR_PLAN_NUMS = ["solar_floor_pct", "solar_home_threshold_pct", "solar_baseline_kw",
                           "solar_efficiency_pct", "solar_min_history_days", "solar_inverter_kw"];
  let solarEntries = [];          // installed forecast config entries
  let solarEntriesChosen = [];    // saved selection ([] = all)

  function renderSolarEntries() {
    const box = $("solar_forecast_entries");
    if (!box) return;
    if (!solarEntries.length) {
      box.innerHTML = '<div class="ca-hint">No forecast integration found. Add Forecast.Solar, ' +
        'Solcast or Open-Meteo in Home Assistant, or use an outlook sensor.</div>';
      return;
    }
    // Untitled entries (Forecast.Solar leaves the title empty) get the service
    // name and a number, so two panel planes can be told apart.
    const NAMES = { forecast_solar: "Forecast.Solar", solcast_solar: "Solcast",
                    open_meteo_solar_forecast: "Open-Meteo" };
    const seen = {};
    box.innerHTML = solarEntries.map((e) => {
      const on = !solarEntriesChosen.length || solarEntriesChosen.includes(e.entry_id);
      const base = NAMES[e.domain] || e.domain;
      let label = e.title && e.title !== e.domain ? e.title : "";
      if (!label) { seen[base] = (seen[base] || 0) + 1; label = `${base} ${seen[base]}`; }
      return `<label class="ca-check"><input type="checkbox" data-solar-entry="${esc(e.entry_id)}"${on ? " checked" : ""}> ` +
             `<span>${esc(label)}</span></label>`;
    }).join("");
  }

  async function loadSolarEntries() {
    const r = await fetchJSON("api/ha/solar_forecast_entries");
    solarEntries = (r.ok && Array.isArray(r.body.entries)) ? r.body.entries : [];
    renderSolarEntries();
  }

  function toggleSolarPlan() {
    const mode = ($("solar_plan") || {}).value || "off";
    const wrap = $("solar-plan-wrap");
    if (wrap) wrap.hidden = mode === "off";
    const src = ($("solar_source") || {}).value || "auto";
    const showForecast = src !== "sensor";
    const showSensor = src !== "forecast";
    ["solar-forecast-entries-wrap", "solar-production-wrap", "solar-forecast-tuning"].forEach((id) => {
      const el = $(id); if (el) el.hidden = !showForecast;
    });
    const so = $("solar-outlook-wrap"); if (so) so.hidden = !showSensor;
  }

  function toggleDepartureKeyword() {
    const w = $("departure-keyword-wrap");
    if (w) w.hidden = !(($("departure_entity") || {}).value || "").startsWith("calendar.");
  }

  function applySolarPlan(ca) {
    if (!$("solar_plan")) return;
    $("solar_plan").value = ca.solar_plan || "off";
    if ($("critical_floor_pct")) $("critical_floor_pct").value = ca.critical_floor_pct == null ? "" : ca.critical_floor_pct;
    if ($("home_reserve_pct")) $("home_reserve_pct").value = ca.home_reserve_pct == null ? "" : ca.home_reserve_pct;
    if ($("car_use_suggest")) $("car_use_suggest").checked = ca.car_use_suggest !== false;   // default on
    if ($("routine_zone")) $("routine_zone").value = (Array.isArray(ca.routine_zones) && ca.routine_zones[0]) || "";
    if ($("topup_wait_cheap")) {
      $("topup_wait_cheap").checked = !!ca.topup_wait_cheap;
      $("car_location_entity").value = ca.car_location_entity || "";
      $("departure_entity").value = ca.departure_entity || "";
      $("departure_keyword").value = ca.departure_keyword || "";
      toggleDepartureKeyword();
      $("topup-wait-wrap").hidden = !ca.topup_wait_cheap;
    }
    $("solar_source").value = ca.solar_source || "auto";
    $("solar_outlook_entity").value = ca.solar_outlook_entity || "";
    $("solar_production_entity").value = ca.solar_production_entity || "";
    if ($("solar_home_schedule")) $("solar_home_schedule").value = ca.solar_home_schedule || "";
    SOLAR_PLAN_NUMS.forEach((fid) => {
      const el = $(fid); if (el) el.value = ca[fid] == null ? "" : ca[fid];
    });
    $("solar_plan_notify").checked = ca.solar_plan_notify !== false;   // default on
    solarEntriesChosen = Array.isArray(ca.solar_forecast_entries) ? ca.solar_forecast_entries : [];
    renderSolarEntries();
    toggleSolarPlan();
  }

  function gatherSolarPlan(ca) {
    if (!$("solar_plan")) return;
    const mode = $("solar_plan").value || "off";
    ca.solar_plan = mode;
    // The critical level works with the plan off too, so it's saved either way.
    const crit = (($("critical_floor_pct") || {}).value || "").trim();
    if (crit !== "" && Number.isFinite(Number(crit))) ca.critical_floor_pct = Number(crit);
    // Car use "Home more" reserve: also saved with the plan off (it lowers the
    // commute reserve, which works without the plan).
    const hres = (($("home_reserve_pct") || {}).value || "").trim();
    if (hres !== "" && Number.isFinite(Number(hres))) ca.home_reserve_pct = Number(hres);
    if ($("car_use_suggest") && !$("car_use_suggest").checked) ca.car_use_suggest = false;
    const rz = ($("routine_zone") || {}).value; if (rz) ca.routine_zones = [rz];
    // The car location also feeds Car use suggestions and routine places, so
    // it's kept even with 'wait for cheap hours' off.
    const le = ($("car_location_entity") || {}).value; if (le) ca.car_location_entity = le;
    if ($("topup_wait_cheap") && $("topup_wait_cheap").checked) {
      ca.topup_wait_cheap = true;
      const de = $("departure_entity").value; if (de) ca.departure_entity = de;
      const dk = ($("departure_keyword").value || "").trim();
      if (de && de.startsWith("calendar.") && dk) ca.departure_keyword = dk;
    }
    if (mode === "off") return;    // keep the rest of the settings out of the way
    ca.solar_source = $("solar_source").value || "auto";
    const oe = $("solar_outlook_entity").value; if (oe) ca.solar_outlook_entity = oe;
    const pe = $("solar_production_entity").value; if (pe) ca.solar_production_entity = pe;
    const hs = (($("solar_home_schedule") || {}).value || "").trim(); if (hs) ca.solar_home_schedule = hs;
    SOLAR_PLAN_NUMS.forEach((fid) => {
      const el = $(fid);
      if (el && el.value !== "") { const n = Number(el.value); if (Number.isFinite(n)) ca[fid] = n; }
    });
    ca.solar_plan_notify = !!$("solar_plan_notify").checked;
    const boxes = Array.from(document.querySelectorAll("[data-solar-entry]"));
    const ticked = boxes.filter((b) => b.checked).map((b) => b.dataset.solarEntry);
    // All ticked (or none listed) = use every forecast integration: save nothing.
    if (boxes.length && ticked.length && ticked.length < boxes.length) ca.solar_forecast_entries = ticked;
  }

  function toggleBalance() {
    const w = $("balance-wrap");
    if (w && $("balance_enabled")) w.hidden = !$("balance_enabled").checked;
    // Start level and reminder only apply to a balance that starts low.
    const low = $("balance-low-wrap");
    if (low && $("balance_mode")) low.hidden = $("balance_mode").value !== "from_low";
  }

  function toggleCommuteSource() {
    const src = ($("commute_source") || {}).value || "charger";
    const odo = $("commute-odo-wrap");
    const soc = $("commute-soc-hint");
    if (odo) odo.hidden = src !== "odometer";
    if (soc) soc.hidden = src !== "soc";
    toggleCommuteEfficiency();
  }

  function toggleCommuteEfficiency() {
    const es = ($("commute_efficiency_source") || {}).value || "auto";
    const fx = $("commute-eff-fixed-wrap");
    const sn = $("commute-eff-sensor-wrap");
    if (fx) fx.hidden = es !== "fixed";
    if (sn) sn.hidden = es !== "sensor";
  }

  // ── Vehicles (multi-car) ─────────────────────────────────────────────
  // A repeatable list of car PROFILES, each carrying its own per-car keys
  // (name, soc_entity, battery_kwh, target_soc_pct, departure, commute_*). On
  // save they become the `cars` array; an empty list = single-car (the flat
  // Battery settings below are used, via top-level fallback in the integration).
  let _carSeq = 0;
  function carRows() {
    return Array.from(document.querySelectorAll("#car-list [data-car-row]"));
  }
  function updateCarEmptyHint() {
    const h = $("car-empty-hint");
    if (h) h.hidden = carRows().length > 0;
  }
  function wireCarRow(row) {
    // unique ids on the pickers so the combobox live-value plumbing works
    row.querySelectorAll("[data-picker]").forEach((sel) => {
      const id = `car${_carSeq}_${sel.dataset.k}`;
      sel.id = id;
      const live = sel.parentNode.querySelector(".ca-live");
      if (live) live.setAttribute("data-live-for", id);
    });
    _carSeq++;
    const enab = row.querySelector('[data-k="commute_enabled"]');
    const cwrap = row.querySelector("[data-commute-wrap]");
    const src = row.querySelector("[data-commute-source]");
    const odo = row.querySelector("[data-odo-wrap]");
    const sync = () => {
      if (cwrap) cwrap.hidden = !(enab && enab.checked);
      if (odo) odo.hidden = !(src && src.value === "odometer");
    };
    if (enab) enab.addEventListener("change", () => { sync(); updateSummary(); });
    if (src) src.addEventListener("change", () => { sync(); updateSummary(); });
    const rm = row.querySelector("[data-car-remove]");
    if (rm) rm.addEventListener("click", () => { destroyRowCombos(row); row.remove(); updateCarEmptyHint(); updateSummary(); });
    sync();
  }
  function addCarRow(data) {
    const tmpl = $("car-row-tmpl");
    const row = tmpl.content.firstElementChild.cloneNode(true);
    $("car-list").appendChild(row);
    wireCarRow(row);
    setupComboboxes();                 // wire + populate the new pickers (idempotent)
    if (data) fillCarRow(row, data);
    updateCarEmptyHint();
    return row;
  }
  function destroyRowCombos(scope) {
    // The combobox dropdown list is parented on <body>, so it must be removed
    // explicitly when a row is removed/re-rendered or it orphans on the page.
    scope.querySelectorAll("[data-picker]").forEach((sel) => {
      if (sel._combo && sel._combo.list) sel._combo.list.remove();
    });
  }
  function fillCarRow(row, data) {
    row.querySelectorAll("[data-k]").forEach((el) => {
      const v = data[el.dataset.k];
      if (el.type === "checkbox") el.checked = !!v;
      else el.value = v == null ? "" : v;
      if (el.hasAttribute("data-picker") && el._combo) { refreshCombo(el); updateLive(el.id); }
    });
    const enab = row.querySelector('[data-k="commute_enabled"]');
    const src = row.querySelector("[data-commute-source]");
    if (enab) enab.dispatchEvent(new Event("change"));
    if (src) src.dispatchEvent(new Event("change"));
  }
  function renderCars(list) {
    const host = $("car-list");
    if (host) { carRows().forEach(destroyRowCombos); host.innerHTML = ""; }
    (Array.isArray(list) ? list : []).forEach((c) => addCarRow(c));
    updateCarEmptyHint();
  }
  function gatherCars() {
    return carRows().map((row) => {
      const car = {};
      row.querySelectorAll("[data-k]").forEach((el) => {
        if (el.type === "checkbox") { car[el.dataset.k] = !!el.checked; return; }
        const raw = el.value;
        if (raw === "" || raw == null) return;
        car[el.dataset.k] = el.hasAttribute("data-num") ? Number(raw) : raw;
      });
      return car;
    }).filter((c) => c.name || c.soc_entity);   // drop blank rows
  }

  // Vehicles + Commute apply to every target-bearing strategy (Smart charge AND
  // Smart + Solar), not just Target. They're authored inside the Target section
  // for locality; here we lift them into the shared acting-card area so the
  // existing data-modes show/hide governs them (shown for target_soc +
  // smart_solar, hidden on pure Solar — which just grabs all surplus).
  function relocateSharedCards() {
    const carList = $("car-list"), commuteEn = $("commute_enabled");
    const firstActing = document.querySelector(".ca-acting-card");
    if (!carList || !commuteEn || !firstActing) return;
    const parent = firstActing.parentNode;
    const tmpl = $("car-row-tmpl");
    [carList.closest(".ca-card"), commuteEn.closest(".ca-card")].forEach((card) => {
      if (!card) return;
      card.setAttribute("data-modes", "target_soc,smart_solar");
      parent.insertBefore(card, firstActing);
    });
    if (tmpl) parent.insertBefore(tmpl, firstActing);
  }

  // ── Collapsible cards ────────────────────────────────────────────────
  // Each config card's header toggles its body, so the page isn't a wall of
  // fields. Click or keyboard (Enter/Space) on the header; chevron shows state.
  function setupCollapsible() {
    document.querySelectorAll(".ca-card").forEach((card) => {
      // Native <details> cards (Dynamic current, Integration settings) already
      // collapse via the browser; wrapping them would double-toggle and break
      // their keyboard handling.
      if (card.tagName === "DETAILS") return;
      const head = card.querySelector(":scope > .ca-card-head");
      const body = card.querySelector(":scope > .ca-card-body");
      if (!head || !body || head._collap) return;
      head._collap = true;
      head.classList.add("ca-collapsible");
      head.setAttribute("role", "button");
      head.setAttribute("tabindex", "0");
      head.setAttribute("aria-expanded", "true");
      const chev = document.createElement("span");
      chev.className = "ca-chevron"; chev.setAttribute("aria-hidden", "true");
      chev.textContent = "⌄";
      head.appendChild(chev);
      const toggle = () => {
        const collapsed = card.classList.toggle("ca-collapsed");
        head.setAttribute("aria-expanded", String(!collapsed));
      };
      head.addEventListener("click", (e) => {
        // ignore clicks on any interactive control that might sit in a header
        if (e.target.closest("input,select,button,a,.ca-combo")) return;
        toggle();
      });
      head.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(); }
      });
    });
  }

  function toggleSurplusSource() {
    const src = ($("surplus_source") || {}).value || "entity";
    document.querySelectorAll(".ss-block").forEach((el) => { el.hidden = el.dataset.ss !== src; });
  }
  function toggleSurplusSourceSS() {
    const src = ($("surplus_source_ss") || {}).value || "entity";
    document.querySelectorAll(".ss-block-ss").forEach((el) => { el.hidden = el.dataset.ssx !== src; });
  }

  function toggleWindow() {
    const w = $("window-wrap");
    if (w) w.hidden = !($("window_enabled") && $("window_enabled").checked);
    updateWindowDur();
  }

  // Show the window length (handles midnight wrap) + warn if start == end.
  function updateWindowDur() {
    const el = $("window-dur");
    if (!el) return;
    const a = $("window_start") && $("window_start").value;
    const b = $("window_end") && $("window_end").value;
    el.classList.remove("ca-warn");
    if (!a || !b) { el.textContent = ""; return; }
    if (a === b) { el.textContent = "⚠ Start and end are the same — set a real window."; el.classList.add("ca-warn"); return; }
    const toMin = (t) => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };
    let d = toMin(b) - toMin(a);
    if (d < 0) d += 1440;
    el.textContent = `Window length: ${Math.floor(d / 60)}h ${d % 60}m`;
  }

  function toggleReminderLayer() {
    const w = $("rl-wrap");
    if (w) w.hidden = !($("rl_enabled") && $("rl_enabled").checked);
  }
  function refreshRLTriggerBodies() {
    document.querySelectorAll("[data-rl-trigger]").forEach((el) => {
      const cb = $(`rl-trig-${el.dataset.rlTrigger}`);
      el.classList.toggle("on", !!(cb && cb.checked));
    });
  }

  // Plain-English clause for the plug-in reminder layer, appended to acting
  // strategies' summaries.
  function reminderLayerClause() {
    const en = $("rl_enabled");
    if (!en || !en.checked) return "";
    const on = RL_TRIGGERS.filter((t) => { const cb = $(`rl-trig-${t}`); return cb && cb.checked; });
    if (!on.length) return " It'll also remind you to plug in (pick when).";
    const b = (s) => `<b>${esc(s)}</b>`;
    const parts = on.map((t) => {
      if (t === "arrival") return "you get home";
      if (t === "nightly") { const v = $("nightly_time_l").value; return v ? `nightly at ${b(v)}` : "nightly"; }
      if (t === "lead") return "before a scheduled charge";
      if (t === "tariff") return "the price drops";
      if (t === "solar") return "there's spare solar";
      return "";
    });
    let s = " It'll also remind you to plug in when " + joinList(parts.filter(Boolean));
    const svc = $("notify_service_l").value;
    s += svc ? ` via ${b(svc)}.` : ".";
    return s;
  }

  // Plain-English clause for the allowed charging window, appended to acting
  // strategies' summaries.
  function windowClause() {
    const en = $("window_enabled");
    if (!en || !en.checked) return "";
    const a = $("window_start").value, b = $("window_end").value;
    if (!a || !b) return " Charging is limited to a set window (set the times).";
    let s = ` Charges only between <b>${esc(a)}–${esc(b)}</b>`;
    const extra = [];
    if ($("window_prestart").checked) extra.push("starting earlier if needed for departure");
    if ($("window_overrun").checked) extra.push("finishing late if the target isn't reached");
    if (extra.length) s += ", " + extra.join(" and ");
    s += ".";
    return s;
  }

  // Solar coexistence (#152): the charger's own off-peak schedule keeps running
  // outside the daytime window. Only meaningful in Solar with a window set.
  function coexistClause() {
    const keep = $("keep_native_schedule");
    if (currentMode !== "solar" || !keep || !keep.checked) return "";
    const en = $("window_enabled");
    if (!en || !en.checked || !$("window_start").value || !$("window_end").value) {
      return " Set a daytime window above to keep your charger's night schedule.";
    }
    return " Your charger's own schedule keeps running outside those hours (even if HA is offline).";
  }

  // Be honest about forecast availability — cheapest-window is impossible
  // without one, and many price sensors don't publish a forecast.
  function updatePriceForecastHint() {
    const hint = $("price-forecast-hint");
    if (!hint) return;
    const sel = $("price_entity");
    const eid = sel ? sel.value : "";
    const e = eid ? entById[eid] : null;
    hint.classList.remove("hint-warn", "hint-ok");
    if (!eid) {
      hint.textContent = "Needs a sensor that publishes a price forecast (Amber, Nord Pool, Tibber…).";
    } else if (e && e.has_forecast) {
      hint.textContent = "✓ Forecast detected — cheapest-window will plan against it.";
      hint.classList.add("hint-ok");
    } else {
      hint.textContent = "⚠ No price forecast on this sensor — cheapest-window can't plan ahead. "
        + "It falls back to charging just-in-time for your departure. Pick a forecast sensor for real savings.";
      hint.classList.add("hint-warn");
    }
  }

  // ── gather + save ───────────────────────────────────────────────
  function readField(fid) {
    const el = $(fid);
    if (!el) return undefined;
    const key = FIELDS[fid];
    let v = el.value;
    if (v === "" || v == null) return undefined;
    if (NUM_KEYS.has(key)) {
      let n = Number(v);
      if (!Number.isFinite(n)) return undefined;
      // Clamp to the input's own declared range so a stray value (e.g. a
      // balance level of 200% past the max of 100) can never be saved.
      const mn = parseFloat(el.min), mx = parseFloat(el.max);
      if (Number.isFinite(mn)) n = Math.max(mn, n);
      if (Number.isFinite(mx)) n = Math.min(mx, n);
      return n;
    }
    return v;
  }

  function gather() {
    const ca = { mode: currentMode };
    if (currentMode === "off") {
      // "Off" PRESERVES your saved settings (so switching back doesn't make you
      // reconfigure) but is fully inert: strategy off = no charging, and the
      // reminder layer is disabled so nothing nudges either.
      const preserved = { ...loadedCa, mode: "off" };
      if (preserved.reminder && typeof preserved.reminder === "object") {
        preserved.reminder = { ...preserved.reminder, enabled: false };
      }
      return preserved;
    }

    if (currentMode === "reminder") {
      ca.triggers = TRIGGERS.filter((t) => { const cb = $(`trig-${t}`); return cb && cb.checked; });
    }

    // Vehicles + Commute are shared across the target-bearing strategies
    // (Smart charge + Smart + Solar). They live outside the per-mode section,
    // so gather them explicitly here (not via the section-scoped FIELDS loop).
    if (COMMUTE_MODES.includes(currentMode)) {
      gatherSolarPlan(ca);
      const cars = gatherCars();
      if (cars.length) ca.cars = cars;                       // empty = single-car
      const uc = $("unknown_car");
      if (uc && uc.value) ca.unknown_car = uc.value;         // multi-car safety policy
      if ($("commute_enabled")) ca.commute_enabled = !!$("commute_enabled").checked;
      const esrc = ($("commute_efficiency_source") || {}).value || "auto";
      const strKeys = ["commute_source", "commute_odometer_entity", "commute_efficiency_source"];
      if (esrc === "sensor") strKeys.push("commute_efficiency_entity");  // only relevant for sensor
      strKeys.forEach((fid) => {
        const el = $(fid); if (el && el.value) ca[fid] = el.value;
      });
      const numKeys = ["commute_reserve_pct", "commute_margin_pct", "commute_cover_days",
                       "commute_window_days"];
      if (esrc === "fixed") numKeys.push("commute_efficiency");          // only relevant for fixed
      numKeys.forEach((fid) => {
        const el = $(fid);
        if (el && el.value !== "") { const n = Number(el.value); if (Number.isFinite(n)) ca[fid] = n; }
      });
    }

    const wanted = new Set(MODE_KEYS[currentMode]);
    // scalar/entity fields — read only the field id that lives in the active
    // mode's section. Several keys (notify_service, soc_entity) have a distinct
    // field id per mode; scoping to the active section picks the right one and
    // ignores the others' (empty) inputs.
    const activeSection = document.querySelector(`.ca-mode-section[data-section="${currentMode}"]`);
    Object.entries(FIELDS).forEach(([fid, key]) => {
      if (!wanted.has(key)) return;
      const el = $(fid);
      if (!el) return;
      if (activeSection && !activeSection.contains(el)) return;
      const v = readField(fid);
      if (v !== undefined) ca[key] = v;
    });
    // checkboxes for this mode — section-scoped, since some keys (e.g.
    // grid_export_negative) have a distinct field id per mode.
    Object.entries(CHECKS).forEach(([fid, key]) => {
      if (!wanted.has(key)) return;
      const el = $(fid);
      if (!el) return;
      if (activeSection && !activeSection.contains(el)) return;
      ca[key] = !!el.checked;
    });
    if (wanted.has("skip_night_days")) {
      const box = (activeSection || document).querySelector(".ca-nights");
      const nights = Array.from(box ? box.querySelectorAll("[data-night]") : [])
        .filter((cb) => cb.checked).map((cb) => cb.dataset.night);
      if (nights.length) ca.skip_night_days = nights;
    }
    // Shared acting-mode cards (not section-scoped): charging window + the
    // plug-in reminder layer (nested `reminder` sub-dict).
    if (ACTING_MODES.includes(currentMode)) {
      const gm = $("autostart_grace_min");
      if (gm) ca.autostart_grace_min = Math.max(0, Number(gm.value) || 0);
      Object.entries(WINDOW_FIELDS).forEach(([fid, key]) => {
        const el = $(fid); if (el && el.value) ca[key] = el.value;
      });
      const fb = $("window_finish_buffer_min");
      if (fb && fb.value !== "" && Number.isFinite(Number(fb.value))) {
        ca.window_finish_buffer_min = Math.max(0, Math.min(180, Math.round(Number(fb.value))));
      }
      const wt = $("window_timing");
      if (wt && wt.value) ca.window_timing = wt.value;
      const em = $("window_edge_margin_min");
      if (em && em.value !== "" && Number.isFinite(Number(em.value))) {
        ca.window_edge_margin_min = Math.max(0, Math.min(30, Math.round(Number(em.value))));
      }
      Object.entries(WINDOW_CHECKS).forEach(([fid, key]) => {
        const el = $(fid); if (el) ca[key] = !!el.checked;
      });
      if ($("rl_enabled") && $("rl_enabled").checked) {
        const rl = {
          enabled: true,
          triggers: RL_TRIGGERS.filter((t) => { const cb = $(`rl-trig-${t}`); return cb && cb.checked; }),
        };
        Object.entries(RL_FIELDS).forEach(([fid, key]) => {
          const el = $(fid);
          if (!el || el.value === "" || el.value == null) return;
          if (RL_NUM.has(key)) {
            const n = Number(el.value);
            if (Number.isFinite(n)) rl[key] = n;
          } else {
            rl[key] = el.value;
          }
        });
        ca.reminder = rl;
      } else {
        ca.reminder = { enabled: false };
      }
    }
    return ca;
  }

  async function save() {
    const status = $("ca-save-status");
    status.className = "ca-save-status";
    status.textContent = "Saving…";
    const ca = gather();
    const options = { charge_assistant: ca };
    // Top-level integration tunables ride along in the same merge.
    const pi = $("poll_interval");
    if (pi && pi.value !== "") {
      const n = Number(pi.value);
      if (Number.isFinite(n)) options.poll_interval = n;
    }
    const ar = $("auto_resume_eco");
    if (ar) options.auto_resume_eco = !!ar.checked;   // top-level option (default on)
    const rd = $("release_default");
    if (rd) options.release_default = rd.value;       // top-level: handback default
    const payload = { options };
    if (host) payload.host = host;
    const r = await fetchJSON("api/ha/config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (r.ok && r.body.ok) {
      status.className = "ca-save-status ok";
      status.textContent = "Saved — assistant reloaded.";
      loadedCa = { ...ca };   // this is now the config "Off" will preserve
      snapshotSaved();   // this config is now the saved one → Active-now + clean
      const overview = (buildSummary() || "").replace(/<[^>]+>/g, "").trim();
      showToast("✓ Saved. " + (overview || "Assistant is off — nothing automated."), "ok");
      maybePromptOwner();   // offer to hand control to HA if an acting mode needs it
    } else {
      const msg = "Save failed: " + (r.body.detail || r.body.error || `HTTP ${r.status}`);
      status.className = "ca-save-status err";
      status.textContent = msg;
      showToast("⚠ " + msg, "err");
    }
  }

  // Save the current config, then fire the integration's test_reminder so the
  // user sees the actual notification (message + tap-path + notify service).
  async function sendTest() {
    const hasReminder = currentMode === "reminder" ||
      ($("rl_enabled") && $("rl_enabled").checked);
    if (!hasReminder) {
      showToast("Enable a plug-in reminder first, then test it.", "err");
      return;
    }
    const btn = $("ca-test");
    if (btn) btn.disabled = true;
    showToast("Saving + sending a test…", "info");
    await save();                                        // test uses the saved config
    await new Promise((r) => setTimeout(r, 1800));       // let the entry reload settle
    const r = await fetchJSON("api/ha/test_reminder", { method: "POST" });
    if (r.ok && r.body.ok) {
      showToast("✓ Test reminder sent — check your phone / notifications.", "ok");
    } else {
      showToast("⚠ Test failed: " + (r.body.detail || r.body.error || `HTTP ${r.status}`), "err");
    }
    if (btn) btn.disabled = false;
  }

  // After saving an acting mode, if the gateway owner isn't the integration,
  // the assistant won't actually control charging — offer to fix that here so
  // the user never has to open the gateway's own settings page.
  function maybePromptOwner() {
    if (!ACTING_MODES.includes(currentMode)) return;
    if (ownerState === "integration") return;
    showOwnerPrompt();
  }

  function showOwnerPrompt() {
    const old = $("ca-owner-prompt");
    if (old) old.remove();
    const cur = ownerState ? (OWNER_NAMES[ownerState] || ownerState) : "not set";
    const m = document.createElement("div");
    m.id = "ca-owner-prompt";
    m.className = "ca-modal";
    m.innerHTML =
      '<div class="ca-modal-box" role="dialog" aria-modal="true">' +
      '<h3>Let Home Assistant control charging?</h3>' +
      '<p>This mode drives charging, but the gateway’s control owner is ' +
      '<b>' + esc(cur) + '</b> — so the assistant won’t act yet. ' +
      'Hand charge control to Home Assistant now?</p>' +
      '<div class="ca-modal-btns">' +
      '<button type="button" class="ca-btn ca-btn-ghost" data-act="no">Not now</button>' +
      '<button type="button" class="ca-btn ca-btn-primary" data-act="yes">Enable HA control</button>' +
      '</div></div>';
    document.body.appendChild(m);
    m.addEventListener("click", async (e) => {
      if (e.target === m || e.target.dataset.act === "no") { m.remove(); return; }
      if (e.target.dataset.act === "yes") {
        e.target.disabled = true;
        const ok = await setOwner("integration");
        m.remove();
        showToast(ok ? "✓ Home Assistant now controls charging."
                     : "⚠ Couldn’t set the owner on the gateway.", ok ? "ok" : "err");
      }
    });
  }

  let _toastTimer = null;
  function showToast(msg, kind) {
    let t = $("ca-toast");
    if (!t) {
      t = document.createElement("div");
      t.id = "ca-toast";
      document.body.appendChild(t);
    }
    t.textContent = msg;
    t.className = "ca-toast " + (kind || "") + " show";
    clearTimeout(_toastTimer);
    _toastTimer = setTimeout(() => { t.className = "ca-toast " + (kind || ""); }, 3200);
  }

  // ── wire up ─────────────────────────────────────────────────────
  function wire() {
    $("max_current_a").addEventListener("input", updateMaxCurrentNote);
    document.querySelectorAll(".ca-mode").forEach((el) => {
      el.addEventListener("click", () => selectMode(el.dataset.mode));
    });
    TRIGGERS.forEach((t) => {
      const cb = $(`trig-${t}`);
      if (cb) cb.addEventListener("change", () => { refreshTriggerBodies(); updateSummary(); });
    });
    $("only_if_scheduled").addEventListener("change", () => { toggleScheduledWithin(); updateSummary(); });
    $("cheapest_window").addEventListener("change", () => { toggleCheapest(); updateSummary(); });
    $("commute_enabled").addEventListener("change", () => { toggleCommute(); updateSummary(); });
    if ($("balance_enabled")) $("balance_enabled").addEventListener("change", () => { toggleBalance(); updateSummary(); });
    if ($("balance_mode")) $("balance_mode").addEventListener("change", () => { toggleBalance(); updateSummary(); });
    if ($("solar_plan")) $("solar_plan").addEventListener("change", () => { toggleSolarPlan(); updateSummary(); });
    if ($("topup_wait_cheap")) $("topup_wait_cheap").addEventListener("change", () => {
      $("topup-wait-wrap").hidden = !$("topup_wait_cheap").checked;
    });
    if ($("departure_entity")) $("departure_entity").addEventListener("change", toggleDepartureKeyword);
    if ($("solar_source")) $("solar_source").addEventListener("change", () => { toggleSolarPlan(); updateSummary(); });
    $("commute_source").addEventListener("change", () => { toggleCommuteSource(); updateSummary(); });
    if ($("commute_efficiency_source")) $("commute_efficiency_source").addEventListener("change", () => { toggleCommuteEfficiency(); updateSummary(); });
    $("car-add").addEventListener("click", () => { addCarRow(); updateSummary(); });
    $("surplus_source").addEventListener("change", () => { toggleSurplusSource(); updateSummary(); });
    const sss = $("surplus_source_ss");
    if (sss) sss.addEventListener("change", () => { toggleSurplusSourceSS(); updateSummary(); });
    const os = $("ctrl-owner-select");
    if (os) os.addEventListener("change", async () => {
      const v = os.value;
      const ok = await setOwner(v);
      if (ok) showToast("✓ Charge-control owner set to " + (OWNER_NAMES[v] || v), "ok");
      else { showToast("⚠ Couldn't set the owner on the gateway.", "err"); if (ownerState) os.value = ownerState; }
    });
    const we = $("window_enabled");
    if (we) we.addEventListener("change", () => { toggleWindow(); updateSummary(); });
    ["window_start", "window_end"].forEach((id) => {
      const el = $(id);
      if (el) el.addEventListener("input", () => { updateWindowDur(); updateSummary(); });
    });
    const rle = $("rl_enabled");
    if (rle) rle.addEventListener("change", () => { toggleReminderLayer(); updateSummary(); });
    RL_TRIGGERS.forEach((t) => {
      const cb = $(`rl-trig-${t}`);
      if (cb) cb.addEventListener("change", () => { refreshRLTriggerBodies(); updateSummary(); });
    });
    const hu = $("ca-hide-unavail");
    if (hu) hu.addEventListener("change", (e) => { hideUnavailable = e.target.checked; });
    // Any field edit re-renders the live summary — the always-on feedback that
    // makes this clearer than HA's blind native options flow.
    const form = $("ca-form");
    form.addEventListener("input", updateSummary);
    form.addEventListener("change", updateSummary);
    $("ca-save").addEventListener("click", save);
    if ($("ca-test")) $("ca-test").addEventListener("click", sendTest);
    $("ca-reload").addEventListener("click", () => init());
  }

  async function loadNotifyServices() {
    const r = await fetchJSON("api/ha/notify_services");
    notifyServices = (r.ok && r.body.services) || [];
  }

  // Best-effort: fill the "Tap opens (path)" datalist with the user's Lovelace
  // dashboard/view paths (WS-only — server returns [] on any failure, so the
  // field always works as free-text).
  async function loadPages() {
    try {
      const r = await fetchJSON("api/ha/pages");
      const pages = (r.ok && r.body && r.body.pages) || [];
      const dl = $("ca-pages");
      if (dl && pages.length) {
        dl.innerHTML = pages.map((p) => `<option value="${esc(p)}"></option>`).join("");
      }
    } catch (e) { /* free-text fallback */ }
  }

  // Warn (and explain) when the Add-on has no gateway IP configured — the
  // assistant can't read charger state or drive charging without it.
  async function loadAddonConfig() {
    const r = await fetchJSON("api/addon/config");
    const warn = $("ca-no-gateway");
    if (!warn) return;
    const configured = !!(r.ok && r.body && r.body.configured);
    warn.hidden = configured;
  }

  async function init() {
    $("ca-no-bridge").hidden = true;
    $("ca-no-integration").hidden = true;
    const ok = await loadEntities();
    if (!ok) return;
    await loadNotifyServices();   // before combobox setup so notify list is ready
    setupComboboxes();
    relocateSharedCards();        // Vehicles + Commute → shared (target + smart_solar)
    loadPages();                  // best-effort: fill the "Tap opens" page datalist
    applyTooltips();
    loadAddonConfig();            // best-effort gateway-config warning
    await loadConfig();
    setupCollapsible();           // after the form is built, wire card collapse
  }

  document.addEventListener("DOMContentLoaded", () => {
    wire();
    init();
  });
})();
