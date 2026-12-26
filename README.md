# Energy flow cards

One Home Assistant card in a dependency-free file:

- `energy-flow-card`: animated solar, grid, battery and load diagram with battery charge level, plus 24-hour battery charge/discharge history, energy totals and peaks.

Open `preview.html` in a browser to see them with sample data.

## Install

1. Copy `energy-flow-card.js` to `/config/www/` in Home Assistant.
2. Go to **Settings → Dashboards → Resources** and add `/local/energy-flow-card.js` as a **JavaScript module**.
3. Add each card as a **Manual** card. Replace the entity IDs with yours, from **Developer Tools → States**.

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

## How readings are interpreted

- Power sensors must use `W` or `kW`; battery level must use `%`. Anything else shows as unavailable, not zero.
- Positive battery power means charging and negative means discharging.
- "Where the load is coming from" is an estimate: it assigns solar first, then battery, then grid.
- `extra_entity` is shown on its own and is not part of that calculation.
- History comes from the Home Assistant recorder. Energy totals are estimated from power readings.
