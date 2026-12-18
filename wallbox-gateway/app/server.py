"""Flask entrypoint for the Wallbox BLE Gateway HA Add-on.

v0.2 scope: read-only dashboard (v0.1) PLUS firmware OTA upload
proxy. User drops a firmware.bin onto the OTA page, the Add-on
streams it to the gateway's /api/ota with the MD5 attached for
end-to-end integrity verification.

Run via the s6 service in rootfs/etc/services.d/wallbox/run.
For local dev: WB_GATEWAY_IP=... python3 server.py
"""

from __future__ import annotations

import json
import logging
import re
from typing import Tuple
from urllib.parse import quote

from flask import Flask, jsonify, render_template, request
from requests import HTTPError

from proxy import (
    GatewayNotConfigured,
    GatewayUnreachable,
    config_for,
    fetch_json,
    gateways,
    post_form,
)
import ha_bridge
import ota


app = Flask(__name__)
logging.basicConfig(level=logging.INFO)
log = logging.getLogger("wallbox-addon")

# Cache-busting: templates append `?v={{ ASSET_V }}` to their JS/CSS so a new
# build (which changes the file mtime) is fetched fresh instead of the browser
# serving a stale copy of the same-named asset. Static files are also given a
# short max-age so a missed ?v can't pin an old asset for long.
import os as _os
_STATIC_DIR = _os.path.join(_os.path.dirname(_os.path.abspath(__file__)), "static")
app.config["SEND_FILE_MAX_AGE_DEFAULT"] = 300


@app.context_processor
def _inject_asset_v():
    try:
        v = max(
            int(_os.path.getmtime(_os.path.join(_STATIC_DIR, f)))
            for f in _os.listdir(_STATIC_DIR)
            if f.endswith((".js", ".css"))
        )
    except (OSError, ValueError):
        v = 0
    return {"ASSET_V": v}


@app.after_request
def _no_store_html(resp):
    """Never let the browser/ingress cache an HTML page — otherwise a rebuilt
    add-on keeps serving the old markup until a manual hard-refresh (the ?v
    cache-buster only covers JS/CSS, not the page itself). Matches the firmware
    dashboard's no-store policy. Static assets keep their short max-age."""
    ctype = resp.headers.get("Content-Type", "")
    if ctype.startswith("text/html"):
        resp.headers["Cache-Control"] = "no-store, max-age=0"
    return resp


def _gateway_error(exc: Exception) -> Tuple[dict, int]:
    if isinstance(exc, GatewayNotConfigured):
        return {"error": "not_configured", "detail": str(exc)}, 503
    if isinstance(exc, GatewayUnreachable):
        return {"error": "unreachable", "detail": str(exc)}, 504
    if isinstance(exc, HTTPError):
        return {"error": "upstream", "detail": str(exc)}, 502
    return {"error": "unknown", "detail": repr(exc)}, 500


def _cfg():
    """The gateway a request targets — the `?gw=<index>` param (default 0). All
    gateway-proxy routes go through this so the UI can switch chargers."""
    return config_for(request.args.get("gw"))


# ── Charger-local "next scheduled charge" ───────────────────────────────────
# The firmware computes next_scheduled_charge in UTC, which lands a local-
# midnight schedule on the wrong day. We recompute it here with a real tz
# database from the charger's own schedules (r_schs) + zone (g_tzn) and fold it
# into /api/status as next_scheduled_charge_local, so the UI shows the right day
# on first paint — no client-side catch-up. Schedules change rarely, so a
# background thread refreshes a small per-gateway cache and the status route only
# READS it (never blocks a poll on a BLE round-trip).
import threading
import time as _time
from next_charge import compute_next_charge, plug_reminder_due

_SCHED_TTL = 300.0
_sched_cache: dict = {}          # gateway ip -> {"ts", "schedules", "tz"}
_sched_lock = threading.Lock()


def _fetch_schedules(cfg) -> None:
    """Read r_schs + g_tzn from the gateway and update the cache. Best-effort —
    keeps the previous good values on a transient BLE miss."""
    key = getattr(cfg, "ip", "") or ""
    schedules = tz = None
    try:
        r = fetch_json(cfg, "/api/command?action=bapi&met=r_schs&par=null&wait=6000", timeout=10.0)
        rr = (r or {}).get("r")
        if isinstance(rr, dict):
            schedules = rr.get("schedules")
        elif isinstance(rr, list):
            schedules = rr
    except Exception:
        schedules = None
    try:
        t = fetch_json(cfg, "/api/command?action=bapi&met=g_tzn&par=null&wait=6000", timeout=8.0)
        tz = ((t or {}).get("r") or {}).get("timezone")
    except Exception:
        tz = None
    with _sched_lock:
        prev = _sched_cache.get(key) or {}
        _sched_cache[key] = {
            "ts": _time.time(),
            "schedules": schedules if schedules is not None else prev.get("schedules"),
            "tz": tz or prev.get("tz"),
        }


def _cached_schedules(cfg):
    key = getattr(cfg, "ip", "") or ""
    with _sched_lock:
        ent = _sched_cache.get(key)
        if ent:
            return ent.get("schedules"), ent.get("tz")
    return None, None


def _sched_warmer() -> None:
    """Refresh every configured gateway's schedule cache on a TTL, starting
    immediately so the value is ready by the time a browser connects."""
    while True:
        try:
            for g in gateways():
                if getattr(g, "configured", False):
                    _fetch_schedules(g)
        except Exception:
            pass
        _time.sleep(_SCHED_TTL)


threading.Thread(target=_sched_warmer, name="sched-warmer", daemon=True).start()


@app.route("/api/gateways")
def api_gateways():
    """The configured gateways, for the UI's gateway switcher. Never returns the
    auth password."""
    return jsonify({
        "gateways": [
            {"index": i, "name": g.name or f"Gateway {i + 1}",
             "ip": g.ip, "configured": g.configured}
            for i, g in enumerate(gateways())
        ]
    })


@app.route("/")
def dashboard():
    return render_template("index.html")


@app.route("/ota")
def ota_page():
    return render_template("ota.html")


@app.route("/sessions")
def sessions_page():
    return render_template("sessions.html")


@app.route("/charge-assistant")
def charge_assistant_page():
    return render_template("charge_assistant.html")


# Session-history BAPI methods the /sessions page reads: r_ses (last id +
# ring size), r_log (one session by id), r_dca (lifetime energy counter),
# g_tzn (charger timezone — so times render in the charger's TZ).
_ALLOWED_SESS_METS = {"r_ses", "r_log", "r_dca", "g_tzn", "r_lse"}


@app.route("/api/sess")
def api_sess():
    """Proxy session-history BAPI reads to the gateway passthrough.
    met validated against the whitelist; par (the session id for r_log)
    forwarded verbatim.
    """
    cfg = _cfg()
    met = (request.args.get("met") or "").strip()
    if met not in _ALLOWED_SESS_METS:
        return jsonify({
            "error": "bad_met",
            "detail": f"met '{met}' not allowed",
            "allowed": sorted(_ALLOWED_SESS_METS),
        }), 400
    qs = request.query_string.decode("utf-8")
    path = "/api/command?action=bapi&" + qs
    try:
        return jsonify(fetch_json(cfg, path, timeout=10.0))
    except Exception as e:
        body, code = _gateway_error(e)
        return jsonify(body), code


@app.route("/api/health")
def api_health():
    cfg = _cfg()
    try:
        return jsonify(fetch_json(cfg, "/api/health"))
    except Exception as e:
        body, code = _gateway_error(e)
        return jsonify(body), code


@app.route("/api/status")
def api_status():
    cfg = _cfg()
    try:
        status = fetch_json(cfg, "/api/status")
    except Exception as e:
        body, code = _gateway_error(e)
        return jsonify(body), code
    # Fold in the charger-local next charge (best-effort; never fail the status
    # on it). Reads the cached schedules only — no BLE round-trip on this path.
    try:
        if isinstance(status, dict):
            schedules, tz = _cached_schedules(cfg)
            now = _time.time()
            nc = compute_next_charge(schedules, tz, now)
            status["next_scheduled_charge_local"] = nc
            # Recompute the plug-in reminder against the tz-correct next charge;
            # None => leave the firmware's plug_reminder flag as the fallback.
            plug = plug_reminder_due(
                nc, status.get("rem_lead"), status.get("car_connected"), now)
            if plug is not None:
                status["plug_reminder_local"] = plug
    except Exception:
        pass
    return jsonify(status)


@app.route("/api/charge_log")
def api_charge_log():
    """Real per-session charge-burst windows recorded by the gateway firmware."""
    cfg = _cfg()
    try:
        return jsonify(fetch_json(cfg, "/api/charge_log"))
    except Exception as e:
        body, code = _gateway_error(e)
        return jsonify(body), code


@app.route("/api/charger")
def api_charger():
    cfg = _cfg()
    try:
        return jsonify(fetch_json(cfg, "/api/charger"))
    except Exception as e:
        body, code = _gateway_error(e)
        return jsonify(body), code


@app.route("/api/diag/disconnects")
def api_diag_disconnects():
    cfg = _cfg()
    try:
        return jsonify(fetch_json(cfg, "/api/diag/disconnects"))
    except Exception as e:
        body, code = _gateway_error(e)
        return jsonify(body), code


@app.route("/api/meter")
def api_meter():
    """Proxy the BAPI `r_dca` realtime power-meter call through the
    gateway's /api/command endpoint. Surfaces v1 (L1 voltage) and
    p1+p2+p3 (total house power) for the Add-on dashboard's Mains /
    House stats. Best-effort: a BLE-busy gateway will return null
    fields, which the dashboard renders as `--`.
    """
    cfg = _cfg()
    try:
        return jsonify(fetch_json(
            cfg,
            "/api/command?action=bapi&met=r_dca&par=null&wait=2000",
        ))
    except Exception as e:
        body, code = _gateway_error(e)
        return jsonify(body), code


# Whitelist of control actions we allow through the proxy. Limiting
# the surface here means the Add-on never accidentally forwards a
# malformed or unsafe query string from the browser (anything else
# returns 400). The gateway's /api/command handler does its own
# validation too — this is belt-and-braces.
_ALLOWED_ACTIONS = {"start", "stop", "resume", "lock", "unlock", "current", "reboot"}


@app.route("/api/command")
def api_command():
    """Proxy charger control commands to the gateway's /api/command.

    Used by the dashboard's Controls section for Start / Stop /
    Lock / Unlock / Max current / Reboot. Action whitelist enforced;
    extra query params (like &value= for current) are forwarded.
    """
    cfg = _cfg()
    action = (request.args.get("action") or "").strip().lower()
    if action not in _ALLOWED_ACTIONS:
        return jsonify({
            "error": "bad_action",
            "detail": f"action '{action}' not allowed",
            "allowed": sorted(_ALLOWED_ACTIONS),
        }), 400
    # Forward the entire query string — preserves &value=N for
    # the current setter and &wait=ms for fine-tuning timeouts.
    qs = request.query_string.decode("utf-8")
    path = "/api/command" + (("?" + qs) if qs else "")
    try:
        return jsonify(fetch_json(cfg, path, timeout=8.0))
    except Exception as e:
        body, code = _gateway_error(e)
        return jsonify(body), code


@app.route("/api/halo")
def api_halo():
    """Read the LED halo config (g_halocfg) for the dashboard's Halo card.
    Dedicated route so the /api/command whitelist stays tight (no generic
    BAPI passthrough from the browser)."""
    cfg = _cfg()
    try:
        return jsonify(fetch_json(
            cfg, "/api/command?action=bapi&met=g_halocfg&par=null", timeout=8.0))
    except Exception as e:
        body, code = _gateway_error(e)
        return jsonify(body), code


@app.route("/api/halo", methods=["POST"])
def api_halo_set():
    """Write the LED halo config (s_halocfg). Body: {bright 0-100, mode 0/1,
    time_s}. Values are clamped here so a stray request can't send junk to the
    charger. Forwarded to the gateway as the same GET-based BAPI the web UI uses."""
    cfg = _cfg()
    data = request.get_json(silent=True) or {}
    try:
        bright = max(0, min(100, int(data.get("bright", 100))))
        mode = 1 if int(data.get("mode", 0)) else 0
        time_s = max(0, min(3600, int(data.get("time_s", 0))))
    except (TypeError, ValueError):
        return jsonify({"error": "bad_request",
                        "detail": "bright/mode/time_s must be numbers"}), 400
    par = quote(json.dumps({"bright": bright, "mode": mode, "time_s": time_s}))
    try:
        return jsonify(fetch_json(
            cfg, f"/api/command?action=bapi&met=s_halocfg&par={par}", timeout=10.0))
    except Exception as e:
        body, code = _gateway_error(e)
        return jsonify(body), code


_OWNERS = {"wallbox_schedule", "integration", "addon", "none"}


@app.route("/api/control_owner", methods=["POST"])
def api_control_owner():
    """Set the gateway's charge-control owner from the Add-on, so the user
    never has to open the gateway's own Settings page. Forwards to the
    gateway's auth-only /api/control_owner (persists to NVS, no reboot)."""
    cfg = _cfg()
    owner = (request.values.get("owner") or "").strip()
    if owner not in _OWNERS:
        return jsonify({"error": "bad_owner", "allowed": sorted(_OWNERS)}), 400
    try:
        return jsonify(post_form(cfg, "/api/control_owner", {"owner": owner}, timeout=8.0))
    except Exception as e:
        body, code = _gateway_error(e)
        return jsonify(body), code


# Schedule BAPI methods the dashboard's schedule editor may call. Reads
# (r_schs/r_sch) + writes (s_sch insert/update, clr_sch delete, w_sch for the
# original Pulsar). Whitelisted so the proxy never forwards an arbitrary met.
_ALLOWED_SCHED_METS = {"r_schs", "r_sch", "s_sch", "clr_sch", "w_sch"}


@app.route("/api/sched")
def api_sched():
    """Proxy schedule reads/writes to the gateway's BAPI passthrough.

    The browser builds the par (UTC HHMM start/stop, Mon-Sun days bit-array,
    etc — same shape the gateway's own dashboard sends) and we forward it,
    forcing action=bapi and validating the met against the whitelist.
    """
    cfg = _cfg()
    met = (request.args.get("met") or "").strip()
    if met not in _ALLOWED_SCHED_METS:
        return jsonify({
            "error": "bad_met",
            "detail": f"met '{met}' not allowed",
            "allowed": sorted(_ALLOWED_SCHED_METS),
        }), 400
    qs = request.query_string.decode("utf-8")
    path = "/api/command?action=bapi&" + qs
    try:
        return jsonify(fetch_json(cfg, path, timeout=9.0))
    except Exception as e:
        body, code = _gateway_error(e)
        return jsonify(body), code


@app.route("/api/notifications")
def api_notifications():
    """Proxy the BAPI `r_not` call — active charger notifications/alerts.
    Best-effort: a BLE-busy gateway returns null/0, rendered as 'none'.
    """
    cfg = _cfg()
    try:
        return jsonify(fetch_json(
            cfg,
            "/api/command?action=bapi&met=r_not&par=null&wait=4000",
            timeout=7.0,
        ))
    except Exception as e:
        body, code = _gateway_error(e)
        return jsonify(body), code


@app.route("/api/addon/config")
def api_addon_config():
    """Surface non-secret Add-on options so the SPA knows whether
    a gateway IP is configured. Auth password is never returned."""
    cfg = _cfg()
    return jsonify({
        "configured": cfg.configured,
        "gateway_ip": cfg.ip,
        "auth_user": cfg.auth_user,
    })


@app.route("/api/ota/upload", methods=["POST"])
def api_ota_upload():
    """Receive firmware.bin from the browser, validate it's an
    ESP32 image, compute MD5 for end-to-end integrity, then forward
    as multipart/form-data to the gateway's /api/ota.

    The gateway responds 200 "OK" on a successful flash (and reboots
    ~1 s later — that 200 is what we forward back to the user). On
    rejection it returns 503+Retry-After (admission guard) or 500
    (truncation / bad magic / Update.end failure).
    """
    cfg = _cfg()
    if not cfg.configured:
        return jsonify({
            "error": "not_configured",
            "detail": "gateway_ip not set in Add-on options",
        }), 503

    if "firmware" not in request.files:
        return jsonify({
            "error": "no_file",
            "detail": "missing 'firmware' form field",
        }), 400
    f = request.files["firmware"]
    if not f.filename:
        return jsonify({
            "error": "no_file",
            "detail": "empty filename",
        }), 400

    tmp_path = None
    try:
        tmp_path, md5_hex, byte_count = ota.save_to_tempfile(f.stream)
        ok, msg = ota.validate_firmware_image(tmp_path)
        if not ok:
            return jsonify({
                "error": "invalid_image",
                "detail": msg,
            }), 400
        log.info(
            "OTA: %d bytes md5=%s -> forwarding to %s",
            byte_count, md5_hex, cfg.ip,
        )
        result = ota.forward_to_gateway(
            cfg, tmp_path, md5_hex,
            f.filename or "firmware.bin",
        )
        return jsonify({
            "ok": result.status == 200,
            "status": result.status,
            "body": result.body,
            "md5": result.md5,
            "bytes": result.bytes_sent,
        }), result.status
    except GatewayNotConfigured as e:
        return jsonify({"error": "not_configured", "detail": str(e)}), 503
    except GatewayUnreachable as e:
        return jsonify({"error": "unreachable", "detail": str(e)}), 504
    except Exception as e:
        log.exception("OTA upload failed")
        return jsonify({
            "error": "internal",
            "detail": repr(e),
        }), 500
    finally:
        if tmp_path:
            ota.cleanup(tmp_path)


# ── HA Core bridge (Charge Assistant config GUI) ──────────────────────
# These routes use the backend's SUPERVISOR_TOKEN to reach HA Core. The
# token is NEVER returned to the browser — only the resulting entity list
# / config object is. The frontend calls these with ingress-relative paths.


def _ha_error(exc: Exception) -> Tuple[dict, int]:
    if isinstance(exc, ha_bridge.CoreUnavailable):
        return {"error": "ha_unavailable", "detail": str(exc)}, 503
    # Subclass of CoreError — check first. Integration installed but too old.
    if isinstance(exc, ha_bridge.IntegrationOutdated):
        return {
            "error": "integration_outdated",
            "detail": str(exc),
            "min_version": ha_bridge.MIN_INTEGRATION_VERSION,
        }, 502
    if isinstance(exc, ha_bridge.CoreError):
        return {"error": "ha_error", "detail": str(exc)}, 502
    return {"error": "unknown", "detail": repr(exc)}, 500


@app.route("/api/ha/states")
def api_ha_states():
    """List picker-relevant HA entities for the Charge Assistant GUI."""
    cfg = ha_bridge.config_from_env()
    try:
        return jsonify({"entities": ha_bridge.list_states(cfg)})
    except Exception as e:
        body, code = _ha_error(e)
        return jsonify(body), code


@app.route("/api/ha/value")
def api_ha_value():
    """One numeric entity's value (the Charge Assistant's car SOC sensor, shown
    on the Energy Flow vehicle node). Best-effort: {} when unavailable."""
    eid = (request.args.get("entity_id") or "").strip()
    if not eid:
        return jsonify({})
    cfg = ha_bridge.config_from_env()
    try:
        return jsonify(ha_bridge.get_value(cfg, eid) or {})
    except Exception:
        return jsonify({})


@app.route("/api/ha/solar_forecast_entries")
def api_ha_solar_forecast_entries():
    """Installed solar forecast integrations (for the solar plan settings)."""
    cfg = ha_bridge.config_from_env()
    return jsonify({"entries": ha_bridge.list_forecast_entries(cfg)})


@app.route("/api/ha/notify_services")
def api_ha_notify_services():
    """List the user's notify.* services for the notify-target picker."""
    cfg = ha_bridge.config_from_env()
    try:
        return jsonify({"services": ha_bridge.list_notify_services(cfg)})
    except Exception as e:
        body, code = _ha_error(e)
        return jsonify(body), code


@app.route("/api/ha/pages")
def api_ha_pages():
    """List Lovelace dashboard/view paths for the 'Tap opens' field.
    Best-effort (WS API) — returns [] on any failure; the GUI falls back to
    free-text, so this never blocks the page."""
    cfg = ha_bridge.config_from_env()
    try:
        return jsonify({"pages": ha_bridge.list_pages(cfg)})
    except Exception:
        return jsonify({"pages": []})


@app.route("/api/ha/config")
def api_ha_get_config():
    """Read the integration's current options to pre-fill the GUI."""
    cfg = ha_bridge.config_from_env()
    host = (request.args.get("host") or "").strip() or None
    try:
        return jsonify(ha_bridge.get_config(cfg, host=host))
    except Exception as e:
        body, code = _ha_error(e)
        return jsonify(body), code


@app.route("/api/ha/balance", methods=["POST"])
def api_ha_balance():
    """One-off battery balance: {"mode": "tonight" | "now" | "cancel"}. The
    integration sends the plan as a notification."""
    mode = ((request.get_json(silent=True) or {}).get("mode") or "").strip()
    if mode not in ("tonight", "now", "cancel"):
        return jsonify({"error": "bad_mode"}), 400
    cfg = ha_bridge.config_from_env()
    try:
        ha_bridge.call_balance(cfg, mode)
        return jsonify({"ok": True})
    except Exception as e:
        body, code = _ha_error(e)
        return jsonify(body), code


@app.route("/api/ha/car_use", methods=["GET", "POST"])
def api_ha_car_use():
    """Car use (Normal / Home more / Away). GET: the current mode, or
    {"found": false} on an integration without it. POST {"mode", "until"?}."""
    cfg = ha_bridge.config_from_env()
    if request.method == "GET":
        try:
            st = ha_bridge.get_car_use(cfg)
        except Exception:
            return jsonify({"found": False})
        return jsonify({"found": True, **st} if st else {"found": False})
    data = request.get_json(silent=True) or {}
    mode = str(data.get("mode") or "").strip()
    until = str(data.get("until") or "").strip() or None
    if mode not in ha_bridge.CAR_USE_MODES:
        return jsonify({"error": "bad_mode"}), 400
    if until is not None and not re.fullmatch(r"\d{4}-\d{2}-\d{2}", until):
        return jsonify({"error": "bad_until"}), 400
    try:
        ha_bridge.call_car_use(cfg, mode, until if mode != "normal" else None)
        return jsonify({"ok": True})
    except Exception as e:
        body, code = _ha_error(e)
        return jsonify(body), code


@app.route("/api/ha/test_reminder", methods=["POST"])
def api_ha_test_reminder():
    """Fire the integration's test_reminder so the user sees the notification."""
    cfg = ha_bridge.config_from_env()
    try:
        ha_bridge.call_test_reminder(cfg)
        return jsonify({"ok": True})
    except Exception as e:
        body, code = _ha_error(e)
        return jsonify(body), code


@app.route("/api/ha/config", methods=["POST"])
def api_ha_set_config():
    """Write a partial options object back to the integration (+ reload)."""
    cfg = ha_bridge.config_from_env()
    payload = request.get_json(silent=True) or {}
    options = payload.get("options")
    if not isinstance(options, dict):
        return jsonify({
            "error": "bad_request",
            "detail": "body must be {\"options\": {...}, \"host\"?: \"...\"}",
        }), 400
    host = (payload.get("host") or "").strip() or None
    try:
        ha_bridge.set_config(cfg, options, host=host)
        return jsonify({"ok": True})
    except Exception as e:
        body, code = _ha_error(e)
        return jsonify(body), code


if __name__ == "__main__":
    # HA's ingress proxy hits us on 0.0.0.0:8099.
    app.run(host="0.0.0.0", port=8099, debug=False)
