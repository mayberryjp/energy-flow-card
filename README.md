# Energy flow cards

One Home Assistant card in a dependency-free file:

- `energy-flow-card`: animated solar, grid, battery and load diagram with battery charge level, plus 24-hour battery charge/discharge history, energy totals and peaks.

Open `preview.html` in a browser to see them with sample data.

## Install

### Marketplace

1. In **Settings → Marketplace**, select **Add from link**.
2. Add `https://github.com/mayberryjp/energy-flow-card` and install the card.
3. If you manage dashboard resources in YAML, add the resource shown in the install dialog.
4. Reload your dashboard, then add a **Manual** card with the configuration below.

### Manual installation

1. Copy `energy-flow-card.js` to `/config/www/` in Home Assistant.
2. Go to **Settings → Dashboards → Resources** and add `/local/energy-flow-card.js` as a **JavaScript module**.
3. Reload your dashboard, then add a **Manual** card with the configuration below.

Replace the entity IDs with yours, from **Developer Tools → States**.

```yaml
type: custom:energy-flow-card
solar_entity: sensor.YOUR_PV_OUTPUT
grid_import_entity: sensor.YOUR_GRID_IMPORT
grid_export_entity: sensor.YOUR_GRID_EXPORT
load_entity: sensor.YOUR_LOAD_POWER
battery_power_entity: sensor.YOUR_BATTERY_POWER
battery_soc_entity: sensor.YOUR_BATTERY_PERCENT
extra_entity: sensor.YOUR_OFFICE_METER   # optional
extra_name: Office meter                 # optional
```

## Office dashboard example

For a dashboard like the one shown in the preview, replace the entity IDs below
with the matching Office sensors from **Developer Tools → States**:

```yaml
type: custom:energy-flow-card
title: Office Power
solar_entity: sensor.pv_output_power_w
grid_import_entity: sensor.grid_import_power
grid_export_entity: sensor.grid_export_power
load_entity: sensor.load_power_w
battery_power_entity: sensor.battery_power_w
battery_soc_entity: sensor.YOUR_BATTERY_PERCENT
extra_entity: sensor.office_vue_3_power_minute_average
extra_name: Office meter
```

For a site with no grid export and no load sensor, opt in to an estimated load:

```yaml
type: custom:energy-flow-card
solar_entity: sensor.YOUR_PV_OUTPUT
grid_import_entity: sensor.YOUR_GRID_IMPORT
assume_no_grid_export: true
estimate_load: true
battery_power_entity: sensor.YOUR_BATTERY_POWER
battery_soc_entity: sensor.YOUR_BATTERY_PERCENT
```

Use `assume_no_grid_export` only when there is no export. Otherwise, provide
`grid_export_entity`. Likewise, use either `estimate_load` or `load_entity`,
not both.

## How readings are interpreted

- Power sensors must use `W` or `kW`; battery level must use `%`. Anything else shows as unavailable, not zero.
- Positive battery power means charging and negative means discharging.
- Estimated load is solar + grid import − grid export − battery power. It requires
  readings from the same electrical system; conversion losses and measurement
  differences can affect accuracy. Missing readings or an inconsistent negative
  estimate are shown as unavailable.
- "Where the load is coming from" is an estimate: it assigns solar first, then battery, then grid.
- `extra_entity` is shown on its own and is not part of that calculation.
- History comes from the Home Assistant recorder. Energy totals are estimated from power readings.
