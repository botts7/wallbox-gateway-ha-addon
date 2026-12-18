"""Home Assistant Core API bridge for the Add-on backend.

The Add-on *frontend* (browser, behind ingress) cannot reach
`http://supervisor/core/api` — only the backend can, using the
`SUPERVISOR_TOKEN` the Supervisor injects when `homeassistant_api: true`
is granted. This module isolates that Core-API I/O so the Flask routes
stay thin and the behaviour is testable in isolation (mirrors how
`proxy.py` isolates the gateway I/O).

It exposes exactly what the Charge Assistant config GUI needs:
  * list_states()  — entities for the pickers + live preview
  * get_config()   — read the integration's current options (pre-fill)
  * set_config()   — write a partial options object back (+ reload)

The SUPERVISOR_TOKEN is held here only and is NEVER returned to the
browser. The Core base URL is overridable for local dev / tests.
"""

from __future__ import annotations

import json
import os
from dataclasses import dataclass
from typing import Any

import requests

# Domains the Charge Assistant pickers care about. Keeps the /states
# payload small and the picker lists relevant (SOC, presence, price,
# surplus power, helpers) instead of dumping every entity in HA.
_PICKER_DOMAINS = (
    "sensor",
    "binary_sensor",
    "device_tracker",
    "person",
    "input_number",
    "input_boolean",
    "input_select",
    "number",
    "switch",
    "input_datetime",
    "calendar",
    "zone",
)

_INTEGRATION_DOMAIN = "wallbox_gateway"

# Attribute names that signal a price entity carries a usable forecast (mirrors
# the integration's price_planner; cheapest-window needs one of these).
_FORECAST_ATTRS = (
    "raw_today", "raw_tomorrow", "forecast", "forecasts",
    "prices", "today", "tomorrow",
)


@dataclass(frozen=True)
class CoreConfig:
    base_url: str
    token: str

    @property
    def available(self) -> bool:
        return bool(self.token)


class CoreUnavailable(Exception):
    """Raised when the Supervisor token / Core API isn't available."""


class CoreError(Exception):
    """Raised when the Core API returns an error response."""


class IntegrationOutdated(CoreError):
    """The Wallbox Gateway integration is installed but too old — it doesn't
    expose the get_config/set_config services the Charge Assistant needs.
    Subclasses CoreError so existing `except CoreError` handlers still catch it,
    but the frontend can show an actionable "update the integration" message."""


# Minimum integration version that exposes the config bridge services.
MIN_INTEGRATION_VERSION = "0.18.0"


def _looks_like_missing_service(status: int, text: str) -> bool:
    """HA returns 400 with 'Service/Action <domain>.<name> not found' when the
    service isn't registered — i.e. the integration is missing or too old."""
    if status != 400:
        return False
    t = (text or "").lower()
    return ("not found" in t) and (_INTEGRATION_DOMAIN in t)


def config_from_env() -> CoreConfig:
    # SUPERVISOR_TOKEN is injected by the Supervisor for add-ons granted
    # homeassistant_api. WB_HA_BASE_URL lets local dev point at a real
    # HA (e.g. http://homeassistant.local:8123/api) with a long-lived
    # token in WB_HA_TOKEN.
    base = os.environ.get("WB_HA_BASE_URL", "").strip()
    token = os.environ.get("WB_HA_TOKEN", "").strip()
    if not base:
        base = "http://supervisor/core/api"
    if not token:
        token = os.environ.get("SUPERVISOR_TOKEN", "").strip()
    return CoreConfig(base_url=base.rstrip("/"), token=token)


def _headers(cfg: CoreConfig) -> dict[str, str]:
    return {
        "Authorization": f"Bearer {cfg.token}",
        "Content-Type": "application/json",
    }


def _ensure(cfg: CoreConfig) -> None:
    if not cfg.available:
        raise CoreUnavailable(
            "SUPERVISOR_TOKEN not set — is homeassistant_api granted?"
        )


def list_states(cfg: CoreConfig, timeout: float = 8.0) -> list[dict[str, Any]]:
    """Return entities in the picker-relevant domains.

    Each item is trimmed to what the GUI needs: entity_id, state,
    friendly_name, unit, device_class — not the full attribute blob.
    """
    _ensure(cfg)
    try:
        r = requests.get(
            f"{cfg.base_url}/states",
            headers=_headers(cfg),
            timeout=timeout,
        )
    except requests.RequestException as e:
        raise CoreUnavailable(str(e)) from e
    r.raise_for_status()
    out: list[dict[str, Any]] = []
    for s in r.json():
        eid = s.get("entity_id", "")
        domain = eid.split(".", 1)[0] if "." in eid else ""
        if domain not in _PICKER_DOMAINS:
            continue
        attrs = s.get("attributes") or {}
        has_forecast = any(
            isinstance(attrs.get(k), list) and attrs.get(k) for k in _FORECAST_ATTRS
        )
        out.append({
            "entity_id": eid,
            "state": s.get("state"),
            "name": attrs.get("friendly_name", eid),
            "unit": attrs.get("unit_of_measurement"),
            "device_class": attrs.get("device_class"),
            "domain": domain,
            "has_forecast": has_forecast,
        })
    out.sort(key=lambda e: (e["domain"], e["name"].lower()))
    return out


# Domains the dashboard may read one value from (car SOC on the hero).
_VALUE_DOMAINS = ("sensor", "number", "input_number")


def get_value(cfg: CoreConfig, entity_id: str, timeout: float = 6.0) -> dict[str, Any] | None:
    """One entity's state + unit, for a user-picked value sensor (car SOC).

    Only numeric-value domains are readable, so this can't be used to pull
    arbitrary entities. None when the entity is missing.
    """
    _ensure(cfg)
    domain = entity_id.split(".", 1)[0] if "." in entity_id else ""
    if domain not in _VALUE_DOMAINS:
        raise CoreError(f"not a value entity: {entity_id}")
    try:
        r = requests.get(f"{cfg.base_url}/states/{entity_id}",
                         headers=_headers(cfg), timeout=timeout)
    except requests.RequestException as e:
        raise CoreUnavailable(str(e)) from e
    if r.status_code == 404:
        return None
    r.raise_for_status()
    s = r.json()
    attrs = s.get("attributes") or {}
    return {"state": s.get("state"), "unit": attrs.get("unit_of_measurement")}


def list_notify_services(cfg: CoreConfig, timeout: float = 8.0) -> list[str]:
    """Return the user's `notify.*` services for the notify-target picker."""
    _ensure(cfg)
    try:
        r = requests.get(f"{cfg.base_url}/services", headers=_headers(cfg), timeout=timeout)
    except requests.RequestException as e:
        raise CoreUnavailable(str(e)) from e
    r.raise_for_status()
    out: list[str] = []
    for d in r.json():
        if d.get("domain") == "notify":
            for name in (d.get("services") or {}):
                out.append(f"notify.{name}")
    out.sort()
    return out


def _ws_url(cfg: CoreConfig) -> str:
    """Derive the Core WebSocket URL from the REST base_url.
    http://supervisor/core/api -> ws://supervisor/core/websocket
    http://host:8123/api       -> ws://host:8123/api/websocket"""
    u = cfg.base_url
    scheme = "wss" if u.startswith("https") else "ws"
    host_path = u.split("://", 1)[-1]
    if host_path.endswith("/core/api"):
        host_path = host_path[: -len("/core/api")] + "/core/websocket"
    elif host_path.endswith("/api"):
        host_path = host_path[: -len("/api")] + "/api/websocket"
    else:
        host_path = host_path.rstrip("/") + "/api/websocket"
    return f"{scheme}://{host_path}"


def _lovelace_paths(dashboards: list[dict], configs: dict) -> list[str]:
    """Pure: build dashboard/view paths from the dashboards list + each
    dashboard's lovelace config. ``configs`` is keyed by url_path (None = the
    default 'Overview' dashboard). Returns de-duplicated, order-preserving."""
    urls = [None] + [d.get("url_path") for d in (dashboards or []) if d.get("url_path")]
    out: list[str] = []
    for url in urls:
        root = "/lovelace" if not url else f"/{url}"
        out.append(root)
        for idx, v in enumerate(((configs.get(url) or {}).get("views")) or []):
            vp = v.get("path") or idx
            out.append(f"{root}/{vp}")
    seen, res = set(), []
    for p in out:
        if p not in seen:
            seen.add(p)
            res.append(p)
    return res


def list_pages(cfg: CoreConfig, timeout: float = 6.0) -> list[str]:
    """Lovelace dashboard + view paths via the WS API (there's no REST
    equivalent). Best-effort: any failure (missing websocket-client, auth, a
    YAML/auto dashboard that won't serve its config) returns [] / partial, and
    the GUI just falls back to free-text."""
    if not cfg.available:
        return []
    try:
        import websocket  # websocket-client; lazy so a missing dep degrades gracefully
    except Exception:
        return []

    def _recv() -> dict:
        return json.loads(ws.recv())

    try:
        ws = websocket.create_connection(_ws_url(cfg), timeout=timeout)
    except Exception:
        return []
    try:
        if _recv().get("type") != "auth_required":
            return []
        ws.send(json.dumps({"type": "auth", "access_token": cfg.token}))
        if _recv().get("type") != "auth_ok":
            return []
        ws.send(json.dumps({"id": 1, "type": "lovelace/dashboards/list"}))
        msg = _recv()
        dashboards = msg.get("result") or [] if msg.get("success") else []
        configs: dict = {}
        i = 2
        for url in [None] + [d.get("url_path") for d in dashboards if d.get("url_path")]:
            ws.send(json.dumps({"id": i, "type": "lovelace/config", "url_path": url}))
            r = _recv()
            if r.get("success"):
                configs[url] = r.get("result") or {}
            i += 1
        return _lovelace_paths(dashboards, configs)
    except Exception:
        return []
    finally:
        try:
            ws.close()
        except Exception:
            pass


# Forecast integrations that provide HA's hourly solar forecast (the energy
# forecast hook the integration's solar planner reads). Known domains, plus
# anything that looks like a solar forecast, so a new one still shows up.
_FORECAST_DOMAINS = {"forecast_solar", "solcast_solar", "open_meteo_solar_forecast"}


def _is_forecast_domain(domain: str) -> bool:
    d = (domain or "").lower()
    return d in _FORECAST_DOMAINS or ("solar" in d and "forecast" in d)


def list_forecast_entries(cfg: CoreConfig, timeout: float = 6.0) -> list[dict]:
    """Installed solar forecast config entries, for the "Plan around tomorrow's
    solar" checkboxes: [{entry_id, title, domain}]. Best-effort via the WS API;
    any failure returns [] and the GUI says "all forecast integrations"."""
    if not cfg.available:
        return []
    try:
        import websocket  # websocket-client; lazy so a missing dep degrades gracefully
    except Exception:
        return []
    try:
        ws = websocket.create_connection(_ws_url(cfg), timeout=timeout)
    except Exception:
        return []
    try:
        if json.loads(ws.recv()).get("type") != "auth_required":
            return []
        ws.send(json.dumps({"type": "auth", "access_token": cfg.token}))
        if json.loads(ws.recv()).get("type") != "auth_ok":
            return []
        ws.send(json.dumps({"id": 1, "type": "config_entries/get"}))
        msg = json.loads(ws.recv())
        if not msg.get("success"):
            return []
        out = []
        for e in msg.get("result") or []:
            if not _is_forecast_domain(e.get("domain", "")):
                continue
            if e.get("disabled_by"):
                continue
            out.append({"entry_id": e.get("entry_id"), "domain": e.get("domain"),
                        "title": e.get("title") or e.get("domain")})
        return out
    except Exception:
        return []
    finally:
        try:
            ws.close()
        except Exception:
            pass


def get_config(
    cfg: CoreConfig, host: str | None = None, timeout: float = 8.0
) -> dict[str, Any]:
    """Call wallbox_gateway.get_config and return its response data."""
    _ensure(cfg)
    body: dict[str, Any] = {}
    if host:
        body["host"] = host
    try:
        r = requests.post(
            # Explicit `=1` (not a bare flag): HA versions differ on whether they
            # read return_response by key-presence or by truthy value, and a
            # SupportsResponse.ONLY service 400s if HA thinks it wasn't requested.
            f"{cfg.base_url}/services/{_INTEGRATION_DOMAIN}/get_config"
            "?return_response=1",
            headers=_headers(cfg),
            json=body,
            timeout=timeout,
        )
    except requests.RequestException as e:
        raise CoreUnavailable(str(e)) from e
    if r.status_code >= 400:
        if _looks_like_missing_service(r.status_code, r.text):
            raise IntegrationOutdated(
                "Wallbox Gateway integration is missing or older than "
                f"{MIN_INTEGRATION_VERSION} (no get_config service)."
            )
        raise CoreError(f"get_config HTTP {r.status_code}: {r.text[:200]}")
    data = r.json()
    # HA wraps service-response data as {"service_response": {...}} (or
    # {"changed_states": [], "service_response": {...}}). Unwrap it.
    if isinstance(data, dict) and "service_response" in data:
        return data["service_response"] or {}
    return data if isinstance(data, dict) else {}


def set_config(
    cfg: CoreConfig,
    options: dict[str, Any],
    host: str | None = None,
    timeout: float = 10.0,
) -> None:
    """Call wallbox_gateway.set_config to merge options + reload."""
    _ensure(cfg)
    body: dict[str, Any] = {"options": options}
    if host:
        body["host"] = host
    try:
        r = requests.post(
            f"{cfg.base_url}/services/{_INTEGRATION_DOMAIN}/set_config",
            headers=_headers(cfg),
            json=body,
            timeout=timeout,
        )
    except requests.RequestException as e:
        raise CoreUnavailable(str(e)) from e
    if r.status_code >= 400:
        if _looks_like_missing_service(r.status_code, r.text):
            raise IntegrationOutdated(
                "Wallbox Gateway integration is missing or older than "
                f"{MIN_INTEGRATION_VERSION} (no set_config service)."
            )
        raise CoreError(f"set_config HTTP {r.status_code}: {r.text[:200]}")


def call_balance(cfg: CoreConfig, mode: str, timeout: float = 10.0) -> None:
    """Fire wallbox_gateway.balance_charge (mode tonight | now | cancel): a
    one-off battery balance through the Charge Assistant (integration 0.40+)."""
    _ensure(cfg)
    try:
        r = requests.post(
            f"{cfg.base_url}/services/{_INTEGRATION_DOMAIN}/balance_charge",
            headers=_headers(cfg),
            json={"mode": mode},
            timeout=timeout,
        )
    except requests.RequestException as e:
        raise CoreUnavailable(str(e)) from e
    if r.status_code >= 400:
        if _looks_like_missing_service(r.status_code, r.text):
            raise IntegrationOutdated(
                "Battery balance needs a newer Wallbox Gateway integration "
                "(no balance_charge service). Update it in Settings > Marketplace "
                "(or HACS on older Home Assistant).")
        raise CoreError(f"balance_charge HTTP {r.status_code}: {r.text[:200]}")


CAR_USE_MODES = ("normal", "home", "away")


def get_car_use(cfg: CoreConfig, timeout: float = 8.0) -> dict[str, Any] | None:
    """The integration's Car use select (select.*_car_use): mode, until and a
    label. None when the integration doesn't have it (older than 0.40)."""
    _ensure(cfg)
    try:
        r = requests.get(f"{cfg.base_url}/states", headers=_headers(cfg), timeout=timeout)
    except requests.RequestException as e:
        raise CoreUnavailable(str(e)) from e
    r.raise_for_status()
    for s in r.json():
        eid = s.get("entity_id", "")
        if (eid.startswith("select.") and eid.endswith("_car_use")
                and s.get("state") in CAR_USE_MODES):
            attrs = s.get("attributes") or {}
            return {"entity_id": eid, "mode": s.get("state"),
                    "until": attrs.get("until"), "label": attrs.get("label")}
    return None


def call_car_use(cfg: CoreConfig, mode: str, until: str | None = None,
                 timeout: float = 10.0) -> None:
    """Fire wallbox_gateway.set_car_use (normal | home | away, optional until
    date). The integration sends what changes as a notification."""
    _ensure(cfg)
    body: dict[str, Any] = {"mode": mode}
    if until:
        body["until"] = until
    try:
        r = requests.post(
            f"{cfg.base_url}/services/{_INTEGRATION_DOMAIN}/set_car_use",
            headers=_headers(cfg), json=body, timeout=timeout)
    except requests.RequestException as e:
        raise CoreUnavailable(str(e)) from e
    if r.status_code >= 400:
        if _looks_like_missing_service(r.status_code, r.text):
            raise IntegrationOutdated(
                "Car use needs a newer Wallbox Gateway integration "
                "(no set_car_use service). Update it in Settings > Marketplace "
                "(or HACS on older Home Assistant).")
        raise CoreError(f"set_car_use HTTP {r.status_code}: {r.text[:200]}")


def call_test_reminder(cfg: CoreConfig, timeout: float = 10.0) -> None:
    """Fire wallbox_gateway.test_reminder (sends the reminder notification now,
    using the saved config) so the user can verify their notify + message."""
    _ensure(cfg)
    try:
        r = requests.post(
            f"{cfg.base_url}/services/{_INTEGRATION_DOMAIN}/test_reminder",
            headers=_headers(cfg),
            json={},
            timeout=timeout,
        )
    except requests.RequestException as e:
        raise CoreUnavailable(str(e)) from e
    if r.status_code >= 400:
        raise CoreError(f"test_reminder HTTP {r.status_code}: {r.text[:200]}")
