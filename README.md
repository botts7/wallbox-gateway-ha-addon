<p align="center">
  <img src="branding/logo.png" alt="Wallbox Gateway" width="600">
</p>

# Wallbox BLE Gateway HA Add-on

Home Assistant Add-on for managing the
[ESP32 Wallbox BLE Gateway](https://github.com/botts7/esp32-wallbox).

## What it does

Adds a sidebar panel to Home Assistant for the gateway: live
charging state, controls (Start / Stop / Lock / Unlock / Max
current), connection health for BLE / WiFi / MQTT, and a
drag-and-drop OTA firmware upload. The panel **matches your active
Home Assistant theme** (accent, background, cards, text) so it
feels native — with a header **Themed / Plain** toggle to fall back
to its own dark look. A **guided Charge Assistant** config page
(mode picker + jump-nav) rounds out the experience.

It also surfaces the gateway's **schedule editor** + weekly
**schedule timeline**, an HA-style **Solar / Grid → Vehicle
energy-flow card**, and a **Sessions** page with a day×hour energy
heatmap and **schedule-aware electricity cost**: a time-of-use
**tariff editor** (named rate bands, NEM seasonal rates, and
effective-dates) bills each charge at the rate *and the time of day*
it actually happened — solar is free, only grid is billed, and a
night-shifted (off-peak) charge is no longer billed at the evening
peak. Cost stays accurate as your rates change over time.

The Add-on is a **sidebar panel only — it creates no HA entities**,
so it never duplicates anything, even alongside MQTT discovery or the
Wallbox Gateway integration. It uses Home Assistant's API only to read and save the
integration's Charge Assistant settings and to list the solar forecast
integrations you have installed. Your
existing entities keep working as before. This is for HAOS / HA
Supervised users who want a panel for the gateway without leaving
Home Assistant. (Entities still come from MQTT discovery *or* the
Wallbox Gateway integration, installed from the Marketplace or HACS. Pick
one of those, not both.)

## Release history

- **v0.1.0** — read-only dashboard (status + health + diagnostics)
- **v0.2.0** — OTA firmware upload from inside HA
- **v0.3.0** — Supervisor ingress URL fix · redesigned dashboard
  (dark theme · hero card · stats grid) · controls (Start / Stop /
  Lock / Unlock / Max current) · power-meter values (mains V,
  house W)
- **v0.4.0** — recent-events sparkline + boot history surface
- **v0.5.0–v0.11.0** — schedule editor + weekly timeline · charger
  notifications · Power-Flow card · Sessions page (energy heatmap +
  CSV) · time-of-use tariff editor + NEM seasonal rates · control-owner
  banner
- **v0.21.0** — schedule-aware cost: each charge is billed in
  the *real* charge window (via the gateway's `/api/charge_log`
  charge-interval capture), not at plug-in time · grid-only billing
  (solar free) + dollar savings · HA-style Solar/Grid energy-flow card ·
  week/month cost tiles · tariff **effective-dates** (past costs don't
  change when rates do) · next-charge in the nav bar · last-charge-burst
  readout
- **v0.22.0–v0.57.x** — guided **Charge Assistant** (Off /
  Reminder / Smart / Solar modes · cheapest-window planner · dynamic current ·
  commute target · **hand-back-to-solar** overnight grid floor then native
  Eco-Smart solar by day · periodic **LFP balance** charge) · cost engine reads
  the gateway charge-log directly (green vs grid split · per-session energy) ·
  solar-by-day + native-schedule-by-night coexistence · masonry dashboard layout ·
  **Mon/Sun week-start toggle** · firmware **Update** entity · schedules &
  reminders in the charger's local timezone · matched-pair version guardrails
  with the integration (needs integration **v0.37.0** for hand-back + balance) ·
  skip the overnight grid charge above a level on chosen nights · Sessions page
  reads the charger's own history (back years on an original Pulsar)
- **v0.58.0** *(current)* — **plan the night around tomorrow's solar**
  (Off / Preview / On; any forecast integration or an hourly outlook sensor;
  learned or manual **home schedule**; optional **inverter size**, three-phase
  as the total) · **stop solar charging at a level** with hand back to solar ·
  Sessions CSV with charging end and unplug time (needs integration
  **v0.38.0**)

## Roadmap

- **Composable Charge Assistant**: combine modes instead of picking one, with
  reminders as a layer on top of Smart or Solar.
- **Car energy use from the car** as an optional input to the solar plan (kWh
  per 1 % of battery, e.g. from a car integration), instead of only the
  battery size.
- **v1.0.0**: listing in the community add-on store.

## Installation

Home Assistant calls add-ons **apps** since 2026.2. The steps are the same;
only the names differ on older versions.

1. In Home Assistant, go to **Settings → Apps → App store** (on HA 2026.1
   and older: **Settings → Add-ons → Add-on Store**).
2. Open the three-dot menu (⋮) and choose **Repositories**.
3. Paste this repo's URL:
   ```
   https://github.com/botts7/wallbox-gateway-ha-addon
   ```
4. Reload the store and install **Wallbox BLE Gateway Manager**.
5. Open the Add-on's **Configuration** tab, set:
   - `gateway_ip` — local IP of the gateway (e.g. `192.168.1.42`)
   - `gateway_auth_user` / `gateway_auth_pass` — gateway web auth,
     if you enabled it. Leave blank if the gateway is open.
6. Start the Add-on. A "Wallbox Gateway" entry appears in the
   sidebar.

## Compatibility

- Home Assistant OS or HA Supervised. Apps (add-ons) don't run on the
  HA Container or Core installs.
- Gateway firmware **v3.0.0 or newer** (`/api/health` and the
  diagnostic endpoints landed in 3.0). The schedule-aware cost /
  energy-flow features need **v3.2.0+** (the `/api/charge_log`
  charge-interval capture); without it they fall back to schedule-
  inferred billing.

### Add-on ↔ Integration

The Add-on is the config GUI for the [Wallbox Gateway
integration](https://github.com/botts7/hass-wallbox-gateway). Keep them on a
matched pair — the Charge Assistant page talks to the integration over
services that were added in specific versions:

| Add-on | Needs integration | Notes |
|-------:|:------------------|:------|
| **≥ 0.58.0** | **≥ 0.38.0** | Solar plan, home schedule, inverter size and solar cap fields. Older integrations ignore them. |
| **≥ 0.40.0** | **≥ 0.18.0** | Charge Assistant config bridge (`get_config`/`set_config`) is in stable integration releases from 0.18.0. Multiple gateways from one Add-on. |
| 0.23.0 – 0.39.x | 0.17.0b4 (beta) | Bridge was **beta-only** (needed beta versions turned on in HACS). |

The integration installs from **Settings → Marketplace** on Home Assistant
2026.11 and newer, or from HACS on older versions. For a beta integration
release, turn on its **Pre-release** switch (Settings → Devices & Services →
Marketplace → the integration's device), or in HACS use **Redownload** with
**Show beta versions**.

If the Add-on finds an integration older than its required floor, the Charge
Assistant page tells you which version to update to (rather than a generic
error).

### The three moving parts (firmware ⇄ integration ⇄ add-on)

There are **three** components and each expects a minimum of the others. Keeping
them on a matched set avoids blank fields / "unavailable" surprises:

| Component | Minimum | Depends on |
|-----------|-----------|------------|
| **Gateway firmware** | v3.2.0-beta.8+ | — (talks to the charger over BLE) |
| **Integration** (Marketplace or HACS) | 0.18.0+ | firmware ≥ 3.0.0 for its entities |
| **Add-on** | 0.41.0+ | integration ≥ 0.18.0 · firmware ≥ 3.0.0 |

Tested together: **firmware v3.2.24 · integration 0.38.0 · add-on 0.58.0**.

The Add-on reads the gateway's firmware version (`gw_fw` in `/api/status`, added
in firmware v3.2.0-beta.8) and warns on the dashboard when it's too old — rather
than silently showing `--` for status fields.

## Layout

```
wallbox-gateway-ha-addon/
├── repository.yaml          ← tells HA this is an Add-on repo
├── README.md
└── wallbox-gateway/         ← the Add-on
    ├── config.yaml          ← name, version, options, ingress
    ├── build.yaml           ← multi-arch base images
    ├── Dockerfile
    ├── rootfs/              ← copied into the image
    │   └── etc/services.d/wallbox/run
    └── app/                 ← Flask service
        ├── server.py
        ├── proxy.py
        ├── templates/
        └── static/
```

## Why Flask, not FastAPI

See the planning doc upstream — short version: 2026 Starlette
CVEs made FastAPI's dependency tree higher-churn than Flask's,
and our workload is small request/response with no async benefit.
