/* ============================================================================
   Charge Assistant: "Find a setting" search (ADDITIVE; no config wiring).
   Indexes every setting on the page (each .ca-field and checkbox row, with its
   label, hint and card title), filters as you type, and jumps to the one you
   pick: opens its card, shows it and flashes it. A setting that belongs to a
   different mode is listed with the modes it's in, but not jumped to, since
   changing mode changes what the assistant does. A setting hidden behind an
   option (e.g. "Wait for cheap hours") jumps to that option instead.
   Only reads the DOM and sets textContent: nothing is interpolated as markup.
   ============================================================================ */
(function () {
  "use strict";
  var form = document.getElementById("ca-form");
  var input = document.getElementById("ca-search");
  var list = document.getElementById("ca-search-results");
  if (!form || !input || !list) return;

  var MODE_NAMES = { reminder: "Reminder", target_soc: "Smart charge",
                     solar: "Solar", smart_solar: "Smart + Solar" };
  var ACTING = ["target_soc", "solar", "smart_solar"];
  var MAX = 12;
  var items = null, shown = [], active = -1;

  function clean(t) { return (t || "").replace(/\s+/g, " ").trim(); }

  function cardTitle(card) {
    var h = card && card.querySelector("h2");
    if (!h) return "";
    var t = (h.firstChild && h.firstChild.nodeType === 3) ? h.firstChild.textContent : h.textContent;
    return clean(t);
  }

  // The modes a setting shows in: its mode section, else its card's
  // data-modes / data-acting, else every mode (Integration settings).
  function modesOf(el) {
    var sec = el.closest("[data-section]");
    if (sec) return [sec.getAttribute("data-section")];
    var only = el.closest("[data-modes]");          // a card, or a part of one
    if (only) {
      return only.getAttribute("data-modes").split(",").map(function (s) { return s.trim(); });
    }
    var card = el.closest(".ca-card");
    if (card && card.hasAttribute("data-acting")) return ACTING.slice();
    return null;
  }

  function labelOf(unit) {
    if (unit.classList.contains("ca-check")) {
      var span = unit.querySelector("span");
      var t = clean(span ? span.textContent : unit.textContent);
      var cut = t.search(/[:.(]/);              // the short part before the detail
      return cut > 8 ? t.slice(0, cut) : t;
    }
    var lab = unit.querySelector(":scope > label");
    return clean(lab ? lab.textContent : "");
  }

  function build() {
    items = [];
    var units = form.querySelectorAll(".ca-field, label.ca-check");
    Array.prototype.forEach.call(units, function (u) {
      if (u.closest("#ca-search-box") || u.closest(".ca-hero")) return;
      var card = u.closest(".ca-card");
      if (!card) return;
      var label = labelOf(u);
      if (!label) return;
      var hint = u.querySelector(".ca-hint");
      items.push({
        el: u, card: card, label: label, section: cardTitle(card),
        modes: modesOf(u),
        hay: (label + " " + cardTitle(card) + " " + clean(u.textContent) + " " +
              clean(hint ? hint.textContent : "")).toLowerCase(),
        lab: label.toLowerCase()
      });
    });
  }

  function mode() { return form.dataset.mode || "off"; }

  function inMode(it) { return !it.modes || it.modes.indexOf(mode()) >= 0; }

  function search(q) {
    if (!items) build();
    var words = q.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    var hits = items.filter(function (it) {
      return words.every(function (w) { return it.hay.indexOf(w) >= 0; });
    });
    hits.forEach(function (it) {
      var s = 0;
      words.forEach(function (w) { if (it.lab.indexOf(w) >= 0) s += 2; if (it.section.toLowerCase().indexOf(w) >= 0) s += 1; });
      if (inMode(it)) s += 3;
      it.score = s;
    });
    hits.sort(function (a, b) { return b.score - a.score; });
    // The same setting can sit in several mode sections (e.g. Notification):
    // keep the best ranked of each, which is the current mode's when it has one.
    var seen = {}, out = [];
    hits.forEach(function (it) {
      var k = it.label + "|" + it.section;
      if (seen[k]) return;
      seen[k] = true;
      out.push(it);
    });
    return out.slice(0, MAX);
  }

  function render(q) {
    shown = search(q);
    active = -1;
    list.textContent = "";
    if (!q.trim()) { list.hidden = true; input.setAttribute("aria-expanded", "false"); return; }
    if (!shown.length) {
      var none = document.createElement("li");
      none.className = "ca-sr-none";
      none.textContent = "No setting matches. Try another word, such as solar, balance or reminder.";
      list.appendChild(none);
    }
    shown.forEach(function (it, i) {
      var li = document.createElement("li");
      li.id = "ca-sr-" + i;
      li.setAttribute("role", "option");
      li.className = "ca-sr";
      var a = document.createElement("span");
      a.className = "ca-sr-label";
      a.textContent = it.label;
      var b = document.createElement("span");
      b.className = "ca-sr-where";
      if (inMode(it)) {
        b.textContent = it.section;
      } else {
        li.classList.add("ca-sr-other");
        var names = (it.modes || []).map(function (m) { return MODE_NAMES[m]; }).filter(Boolean);
        b.textContent = it.section + ", only in " + names.join(" or ") + " mode";
      }
      li.appendChild(a); li.appendChild(b);
      li.addEventListener("mousedown", function (e) { e.preventDefault(); pick(i); });
      list.appendChild(li);
    });
    list.hidden = false;
    input.setAttribute("aria-expanded", "true");
  }

  function highlight(i) {
    var lis = list.querySelectorAll(".ca-sr");
    Array.prototype.forEach.call(lis, function (li, k) { li.classList.toggle("active", k === i); });
    active = i;
    if (lis[i]) { input.setAttribute("aria-activedescendant", lis[i].id); lis[i].scrollIntoView({ block: "nearest" }); }
  }

  function flash(el) {
    el.classList.remove("ca-sr-flash"); void el.offsetWidth; el.classList.add("ca-sr-flash");
  }

  function openCard(card) {
    if (card.tagName === "DETAILS") card.open = true;
    card.classList.remove("ca-collapsed");
    var head = card.querySelector(":scope > .ca-card-head");
    if (head && head.classList.contains("ca-collapsible")) head.setAttribute("aria-expanded", "true");
    var outer = card.parentElement && card.parentElement.closest("details");
    if (outer) outer.open = true;
  }

  var noteTimer = null;
  function note(text) {
    var n = document.getElementById("ca-search-note");
    if (!n) return;
    n.textContent = text;
    n.hidden = !text;
    clearTimeout(noteTimer);
    if (text) noteTimer = setTimeout(function () { n.hidden = true; }, 6000);
  }

  function pick(i) {
    var it = shown[i];
    if (!it) return;
    if (!inMode(it)) {
      var names = (it.modes || []).map(function (m) { return MODE_NAMES[m]; }).filter(Boolean);
      note("“" + it.label + "” is part of " + names.join(" or ") +
           " mode. Pick that mode above to see it.");
      return;
    }
    note("");
    openCard(it.card);
    var target = it.el;
    // Behind an option that's off: point at the option that reveals it (the
    // outermost hidden part, tagged data-shown-by in the template).
    var hiddenWrap = null, p = it.el;
    while (p && p !== it.card) { if (p.hidden) hiddenWrap = p; p = p.parentElement; }
    if (hiddenWrap) {
      var by = hiddenWrap.getAttribute("data-shown-by");
      var ctl = by && document.getElementById(by);
      var unit = ctl && ctl.closest(".ca-field, label.ca-check");
      target = (unit && unit.offsetParent !== null) ? unit : it.card;
      note("“" + it.label + "” shows once " +
           (target === it.card ? "an option in this section is on." : "the highlighted option is set."));
    }
    list.hidden = true;
    input.setAttribute("aria-expanded", "false");
    target.scrollIntoView({ behavior: "smooth", block: "center" });
    flash(target);
    var ctl = target.querySelector("input,select,textarea");
    if (ctl && ctl.focus) setTimeout(function () { ctl.focus({ preventScroll: true }); }, 350);
  }

  input.addEventListener("input", function () { note(""); render(input.value); });
  input.addEventListener("focus", function () { if (input.value.trim()) render(input.value); });
  input.addEventListener("blur", function () { setTimeout(function () { list.hidden = true; }, 150); });
  input.addEventListener("keydown", function (e) {
    var n = shown.length;
    if (e.key === "ArrowDown" && n) { e.preventDefault(); highlight((active + 1) % n); }
    else if (e.key === "ArrowUp" && n) { e.preventDefault(); highlight((active - 1 + n) % n); }
    else if (e.key === "Enter") { e.preventDefault(); pick(active >= 0 ? active : 0); }
    else if (e.key === "Escape") { input.value = ""; render(""); note(""); }
  });
  // "/" jumps to the search box from anywhere that isn't a text field.
  document.addEventListener("keydown", function (e) {
    if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey) return;
    var t = e.target;
    if (t && (t.isContentEditable || /^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName))) return;
    e.preventDefault();
    input.focus();
  });
  // Mode changes move settings in and out of reach: re-rank what's shown.
  new MutationObserver(function () { if (input.value.trim()) render(input.value); })
    .observe(form, { attributes: true, attributeFilter: ["data-mode"] });
})();
