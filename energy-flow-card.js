(() => {
  const POWER = { W: 1, kW: 1000 };
  const PERCENT = { "%": 1 };
  const IDLE_WATTS = 5;

  const BASE_STYLE = `
    :host { display:block; container-type:inline-size; font-family:Inter, var(--paper-font-body1_-_font-family, Roboto, sans-serif);
      --solar:var(--energy-solar-color, #ffc107); --grid:var(--energy-grid-consumption-color, #44739e);
      --export:var(--energy-grid-return-color, #03a9f4); --charge:var(--energy-battery-in-color, #03a9f4);
      --discharge:var(--energy-battery-out-color, #80c7a2); --muted:var(--secondary-text-color, #666);
      --line:var(--divider-color, #ddd); }
    * { box-sizing:border-box; }
    ha-card { display:block; overflow:hidden; color:var(--primary-text-color, #212121);
      background:var(--ha-card-background, var(--card-background-color, #fff));
      border:var(--ha-card-border-width, 1px) solid var(--ha-card-border-color, var(--divider-color, #ddd));
      border-radius:var(--ha-card-border-radius, 12px); box-shadow:var(--ha-card-box-shadow, none); }
    .header { display:flex; justify-content:space-between; align-items:center; gap:12px; padding:14px 16px 6px; }
    h2 { font-size:16px; font-weight:500; letter-spacing:0; margin:0; }
    .status { font-size:12px; color:var(--muted); text-align:right; }
  `;

  const readNumber = (hass, entityId, units) => {
    const entity = hass.states[entityId];
    if (!entity || typeof entity.state !== "string" || !entity.state.trim()) return null;
    const value = Number(entity.state);
    const scale = units[entity.attributes.unit_of_measurement];
    return Number.isFinite(value) && scale ? value * scale : null;
  };

  const formatWatts = (value) => value === null ? "—" : `${Math.round(value).toLocaleString()} W`;

  const requireEntities = (config, keys) => {
    for (const key of keys) {
      if (typeof config[key] !== "string" || !config[key].trim()) {
        throw new Error(`${key} is required`);
      }
    }
  };

  class EnergyFlowCard extends HTMLElement {
    setConfig(config) {
      requireEntities(config, ["solar_entity", "grid_import_entity", "battery_power_entity", "battery_soc_entity"]);
      for (const option of ["assume_no_grid_export", "estimate_load"]) {
        if (config[option] !== undefined && typeof config[option] !== "boolean") {
          throw new Error(`${option} must be a boolean`);
        }
      }
      if (config.assume_no_grid_export && config.grid_export_entity) {
        throw new Error("Specify grid_export_entity or assume_no_grid_export, not both");
      }
      if (config.estimate_load && config.load_entity) {
        throw new Error("Specify load_entity or estimate_load, not both");
      }
      if (!config.assume_no_grid_export) requireEntities(config, ["grid_export_entity"]);
      if (!config.estimate_load) requireEntities(config, ["load_entity"]);
      this._config = { title: "Power flow", extra_name: "Office meter", ...config };
      this._historySamples = null;
      this._historyError = false;
      this._historyFetchedAt = 0;
      this._historyLoading = false;
      this._historyScale = null;
      this._render();
    }

    set hass(hass) {
      this._hass = hass;
      this._render();
      if (!this._historyLoading && Date.now() - this._historyFetchedAt > 60000) this._loadHistory();
    }

    getCardSize() {
      return 12;
    }

    _build() {
      this.attachShadow({ mode: "open" });
      this.shadowRoot.innerHTML = `
        <style>
          ${BASE_STYLE}
          .diagram { display:block; width:100%; height:auto; padding:8px 8px 2px; }
          .diagram text { fill:var(--primary-text-color, #212121); font-size:12px; }
          .diagram text.sub { fill:var(--muted); font-size:11px; }
          .diagram text.big { font-size:16px; font-weight:500; }
          .node { fill:var(--ha-card-background, var(--card-background-color, #fff)); stroke:var(--line); stroke-width:1; }
          .icon { fill:none; stroke-width:1.8; stroke-linecap:round; stroke-linejoin:round; }
          .cable { fill:none; stroke:var(--line); stroke-width:2; stroke-linecap:round; stroke-linejoin:round; }
          .glow { fill:none; stroke-width:7; stroke-linecap:round; opacity:0; }
          .flow { fill:none; stroke-linecap:round; stroke-dasharray:1 12; opacity:0; animation:flow 1s linear infinite; }
          .flow.on { opacity:1; }
          .glow.on { opacity:.14; }
          .flow.reverse { animation-direction:reverse; }
          @keyframes flow { from { stroke-dashoffset:13; } to { stroke-dashoffset:0; } }
          @media (prefers-reduced-motion:reduce) { .flow { animation:none; } }
          .split { margin:0 16px 12px; padding:12px 0 10px; border-top:1px solid var(--line); }
          .split-title { font-size:11px; color:var(--muted); margin-bottom:9px; }
          .bar { display:flex; height:6px; border-radius:999px; overflow:hidden; background:var(--line); }
          .bar span { width:0; transition:width .4s ease; }
          .legend { display:flex; flex-wrap:wrap; gap:4px 14px; margin-top:9px; font-size:11px; }
          .legend i { display:inline-block; width:8px; height:8px; border-radius:50%; margin-right:6px; }
          .extra { display:flex; justify-content:space-between; border-top:1px solid var(--line); padding:12px 16px 14px; font-size:12px; }
          .extra span:first-child { color:var(--muted); }
          .battery-level { margin:0 16px 14px; padding-top:12px; border-top:1px solid var(--line); }
          .battery-level-heading { display:flex; justify-content:space-between; align-items:baseline; gap:12px; }
          .battery-level-heading span { font-size:12px; color:var(--muted); }
          .battery-level-heading strong { font-size:22px; font-weight:500; }
          .battery-level-track { height:6px; margin-top:8px; border-radius:999px; overflow:hidden; background:var(--line); }
          .battery-level-fill { display:block; height:100%; width:0; border-radius:inherit; }
          .history { margin:0 16px 14px; padding-top:12px; border-top:1px solid var(--line); }
          .history-header { display:flex; justify-content:space-between; align-items:center; margin-bottom:6px; }
          .history-title { font-size:12px; color:var(--muted); }
          .history-now { font-size:12px; }
          .history-chart { position:relative; }
          .history-chart svg { display:block; width:100%; height:112px; padding:0; }
          .history-message { position:absolute; inset:0; display:flex; align-items:center; justify-content:center; color:var(--muted); font-size:11px; }
          .history-axis { display:flex; justify-content:space-between; margin-top:2px; color:var(--muted); font-size:10px; }
          .history-stats { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:6px 16px; margin-top:10px; }
          .history-stat { display:flex; justify-content:space-between; gap:8px; font-size:11px; }
          .history-stat span { color:var(--muted); }
          .history-dot { display:inline-block; width:7px; height:7px; border-radius:50%; margin-right:5px; }
          [hidden] { display:none; }
          @container (max-width:350px) {
            .diagram text.sub { font-size:13px; }
            .diagram text.big { font-size:18px; }
            .history-stats { grid-template-columns:1fr; }
          }
        </style>
        <ha-card>
          <div class="header"><h2></h2><div class="status"></div></div>
          <svg class="diagram" viewBox="0 0 480 292" role="img">
            <path class="cable" d="M93 90V111C93 146 135 151 180 151"/>
            <path class="cable" d="M167 234H195C207 234 207 226 207 218"/>
            <path class="cable" d="M313 234H285C273 234 273 226 273 218"/>
            <path class="glow" id="glow-solar" d="M93 90V111C93 146 135 151 180 151"/>
            <path class="glow" id="glow-grid" d="M167 234H195C207 234 207 226 207 218"/>
            <path class="glow" id="glow-battery" d="M313 234H285C273 234 273 226 273 218"/>
            <path class="flow" id="flow-solar" d="M93 90V111C93 146 135 151 180 151"/>
            <path class="flow" id="flow-grid" d="M167 234H195C207 234 207 226 207 218"/>
            <path class="flow" id="flow-battery" d="M313 234H285C273 234 273 226 273 218"/>

            <rect class="node" x="17" y="20" width="150" height="70" rx="14"/>
            <circle cx="47" cy="55" r="20" style="fill:var(--solar)" opacity=".12"/>
            <circle id="sun" cx="47" cy="55" r="8" style="fill:var(--solar)"/>
            <path id="rays" class="icon" d="M47 40v-3M47 73v-3M32 55h-3M65 55h-3M36 44l-2-2M60 68l-2-2M58 44l2-2M34 68l2-2" style="stroke:var(--solar)"/>
            <text class="sub" x="76" y="49">Solar</text>
            <text class="big" id="solar" x="76" y="69"></text>

            <rect class="node" x="17" y="197" width="150" height="76" rx="14"/>
            <circle cx="47" cy="235" r="20" style="fill:var(--grid)" opacity=".14"/>
            <path class="icon" d="M42 248l5-25 5 25M44 237h6M43 243h8M39 229h16M41 225h12M43 237l8 6M51 237l-8 6M39 248h16" style="stroke:var(--grid)"/>
            <text class="sub" x="76" y="220">Grid</text>
            <text class="big" id="grid" x="76" y="240"></text>
            <text class="sub" id="grid-state" x="76" y="256"></text>

            <rect class="node" x="180" y="108" width="120" height="110" rx="16"/>
            <circle cx="240" cy="143" r="24" style="fill:var(--primary-color, #03a9f4)" opacity=".1"/>
            <path class="icon" d="M221 143l19-15 19 15M225 141v16h30v-16M237 157v-10h6v10" style="stroke:var(--primary-color, #03a9f4)"/>
            <rect id="window-left" x="229" y="144" width="4" height="4" rx="1"/>
            <rect id="window-right" x="247" y="144" width="4" height="4" rx="1"/>
            <text class="sub" id="load-label" x="240" y="182" text-anchor="middle"></text>
            <text class="big" id="load" x="240" y="203" text-anchor="middle"></text>

            <rect class="node" x="313" y="197" width="150" height="76" rx="14"/>
            <circle cx="343" cy="235" r="20" style="fill:var(--discharge)" opacity=".12"/>
            <rect x="334" y="224" width="16" height="23" rx="3" class="icon" style="stroke:var(--discharge)"/>
            <path class="icon" d="M339 221h6" style="stroke:var(--discharge)"/>
            <rect id="soc-fill" x="337" y="244" width="10" height="0" rx="1.5"/>
            <text class="sub" x="372" y="220">Battery</text>
            <text class="sub" id="soc" x="456" y="220" text-anchor="end"></text>
            <text class="big" id="battery" x="372" y="240"></text>
            <text class="sub" id="battery-state" x="372" y="256"></text>
          </svg>
          <div class="split">
            <div class="split-title">Where the load is coming from</div>
            <div class="bar"><span style="background:var(--solar)"></span><span style="background:var(--discharge)"></span><span style="background:var(--grid)"></span></div>
            <div class="legend">
              <div><i style="background:var(--solar)"></i>Solar <b id="share-solar"></b></div>
              <div><i style="background:var(--discharge)"></i>Battery <b id="share-battery"></b></div>
              <div><i style="background:var(--grid)"></i>Grid <b id="share-grid"></b></div>
            </div>
          </div>
          <div class="battery-level">
            <div class="battery-level-heading"><span>Battery level</span><strong id="battery-level-value"></strong></div>
            <div class="battery-level-track" role="progressbar" aria-label="Battery level" aria-valuemin="0" aria-valuemax="100">
              <span class="battery-level-fill"></span>
            </div>
          </div>
          <div class="history">
            <div class="history-header">
              <div class="history-title">Battery flow <span>24 h</span></div>
              <div class="history-now"></div>
            </div>
            <div class="history-chart">
              <svg viewBox="0 0 400 112" preserveAspectRatio="none" role="img" aria-label="Battery charge and discharge history"></svg>
              <div class="history-message">Loading history…</div>
            </div>
            <div class="history-axis"><span>24 h ago</span><span>12 h ago</span><span>Now</span></div>
            <div class="history-stats">
              <div class="history-stat"><span><i class="history-dot" style="background:var(--charge)"></i>Charged</span><b id="history-charged">—</b></div>
              <div class="history-stat"><span><i class="history-dot" style="background:var(--discharge)"></i>Discharged</span><b id="history-discharged">—</b></div>
              <div class="history-stat"><span>Peak charge</span><b id="history-peak-charge">—</b></div>
              <div class="history-stat"><span>Peak discharge</span><b id="history-peak-discharge">—</b></div>
            </div>
          </div>
          <div class="extra"><span id="extra-name"></span><span id="extra"></span></div>
        </ha-card>`;
    }

    async _loadHistory() {
        if (!this._config || !this._hass?.callWS) return;
        const requestEntity = this._config.battery_power_entity;
        const end = Date.now();
        const start = end - 24 * 3600000;
        this._historyLoading = true;
        this._historyFetchedAt = end;
        let samples = null;
        try {
          const result = await this._hass.callWS({
            type: "history/history_during_period",
            start_time: new Date(start).toISOString(),
            end_time: new Date(end).toISOString(),
            entity_ids: [requestEntity],
            minimal_response: true,
            no_attributes: true,
            significant_changes_only: false,
          });
          samples = result[requestEntity] || [];
        } catch (error) {
          console.error("energy-flow-card: battery history request failed", error);
        }
        this._historyLoading = false;
        this._historyError = samples === null;
        if (samples) {
          this._historySamples = samples;
          this._historyRange = [start, end];
        }
        this._render();
    }

    _renderHistory() {
        if (!this.shadowRoot || !this._hass) return;
        const root = this.shadowRoot;
        const entity = this._hass.states[this._config.battery_power_entity];
        const current = readNumber(this._hass, this._config.battery_power_entity, POWER);
        const now = root.querySelector(".history-now");
        now.textContent = current === null ? "—" : `${Math.round(Math.abs(current)).toLocaleString()} W ${current >= IDLE_WATTS ? "charging" : current <= -IDLE_WATTS ? "discharging" : "idle"}`;

        this._historyScale = POWER[entity?.attributes.unit_of_measurement] || this._historyScale;
        if (this._historySamples && this._historyScale && this._historySamples !== this._summarizedHistory) {
          this._historySummary = summarize(this._historySamples, this._historyRange[0], this._historyRange[1], 96, this._historyScale);
          this._summarizedHistory = this._historySamples;
        }
        const summary = this._historySamples && this._historyScale ? this._historySummary : null;
        const hasData = Boolean(summary && summary.covered);
        root.querySelector(".history-message").textContent = hasData
          ? (this._historyError ? "Refresh failed, showing older data" : "")
          : this._historyError || (this._historySamples && !this._historyScale) ? "History unavailable"
          : this._historySamples ? "No history for this period" : "Loading history…";

        const setText = (selector, value) => { root.querySelector(selector).textContent = value; };
        setText("#history-charged", hasData ? `${summary.charged.toFixed(2)} kWh` : "—");
        setText("#history-discharged", hasData ? `${summary.discharged.toFixed(2)} kWh` : "—");
        setText("#history-peak-charge", hasData ? formatWatts(summary.peakCharge) : "—");
        setText("#history-peak-discharge", hasData ? formatWatts(summary.peakDischarge) : "—");

        let bars = `<line x1="0" x2="400" y1="56" y2="56" style="stroke:var(--line)" vector-effect="non-scaling-stroke"/>`;
        if (hasData) {
          const max = Math.max(100, ...summary.buckets.map((value) => Math.abs(value || 0)));
          const width = 400 / summary.buckets.length;
          summary.buckets.forEach((value, i) => {
            if (value === null || Math.abs(value) < IDLE_WATTS) return;
            const height = Math.max(1, Math.abs(value) / max * 52);
            const y = value > 0 ? 56 - height : 56;
            bars += `<rect x="${i * width + 0.5}" y="${y}" width="${width - 1}" height="${height}" style="fill:var(--${value > 0 ? "charge" : "discharge"})"><title>${formatWatts(Math.abs(value))} ${value > 0 ? "charging" : "discharging"}</title></rect>`;
          });
        }
        root.querySelector(".history-chart svg").innerHTML = bars;
    }

    // Positive power runs toward the house; negative runs away from it.
    _flow(name, power, color) {
      const flow = this.shadowRoot.querySelector(`#flow-${name}`);
      const glow = this.shadowRoot.querySelector(`#glow-${name}`);
      const active = power !== null && Math.abs(power) >= IDLE_WATTS;
      flow.classList.toggle("on", active);
      glow.classList.toggle("on", active);
      if (!active) return;
      flow.classList.toggle("reverse", power < 0);
      flow.style.stroke = color;
      glow.style.stroke = color;
      flow.style.strokeWidth = String(3 + Math.min(2, Math.round(Math.abs(power) / 1500)));
      // Stepped speeds stop small sensor changes from making the animation jump.
      const seconds = Math.min(1.8, Math.max(0.4, 1.8 - Math.log10(Math.abs(power) / 50) * 0.7));
      flow.style.animationDuration = `${Math.round(seconds * 5) / 5}s`;
    }

    _render() {
      if (!this._config || !this._hass) return;
      if (!this.shadowRoot) this._build();
      const root = this.shadowRoot;
      const config = this._config;
      const text = (selector, value) => { root.querySelector(selector).textContent = value; };
      const power = (key) => readNumber(this._hass, config[key], POWER);
      const positive = (value) => value === null ? null : Math.max(0, value);

      const solar = positive(power("solar_entity"));
      const gridImport = positive(power("grid_import_entity"));
      const gridExport = config.assume_no_grid_export ? 0 : positive(power("grid_export_entity"));
      const battery = power("battery_power_entity");
      const soc = readNumber(this._hass, config.battery_soc_entity, PERCENT);
      const grid = gridImport === null || gridExport === null ? null : gridImport - gridExport;
      const estimate = [solar, grid, battery].includes(null) ? null : solar + grid - battery;
      const load = config.estimate_load
        ? (estimate !== null && estimate >= 0 ? estimate : null)
        : positive(power("load_entity"));
      const discharge = battery === null ? null : Math.max(0, -battery);

      let shares = null;
      if (![solar, gridImport, discharge, load].includes(null) && load >= IDLE_WATTS) {
        const fromSolar = Math.min(solar, load);
        const fromBattery = Math.min(discharge, load - fromSolar);
        const fromGrid = Math.min(gridImport, load - fromSolar - fromBattery);
        shares = [fromSolar / load, fromBattery / load, fromGrid / load];
      }

      let status = "Mixed sources";
      if (config.estimate_load && estimate !== null && estimate < 0) status = "Load estimate inconsistent";
      else if ([solar, grid, load, battery].includes(null)) status = "Some readings unavailable";
      else if (!shares) status = "Idle";
      else if (shares[0] >= 0.5) status = "Running mostly on solar";
      else if (shares[1] >= 0.5) status = "Running mostly on battery";
      else if (shares[2] >= 0.5) status = "Running mostly on grid";

      text("h2", config.title);
      text(".status", status);
      text("#solar", formatWatts(solar));
      text("#load-label", config.estimate_load ? "Estimated load" : "Home load");
      text("#load", formatWatts(load));
      text("#grid", formatWatts(grid === null ? null : Math.abs(grid)));
      text("#grid-state", grid === null ? "Unavailable" : grid >= IDLE_WATTS ? "Importing" : grid <= -IDLE_WATTS ? "Exporting" : "Idle");
      text("#battery", formatWatts(battery === null ? null : Math.abs(battery)));
      text("#battery-state", battery === null ? "Unavailable" : battery >= IDLE_WATTS ? "Charging" : battery <= -IDLE_WATTS ? "Discharging" : "Idle");
      const socText = soc === null ? "—" : `${Number(soc.toFixed(1))}%`;
      text("#soc", socText);
      text("#battery-level-value", socText);

      this._flow("solar", solar, "var(--solar)");
      this._flow("grid", grid, grid < 0 ? "var(--export)" : "var(--grid)");
      this._flow("battery", battery === null ? null : -battery, battery > 0 ? "var(--charge)" : "var(--discharge)");

      const level = soc === null ? 0 : Math.min(100, Math.max(0, soc));
      const height = level > 0 ? Math.max(2, level * 0.17) : 0;
      const fill = root.querySelector("#soc-fill");
      fill.setAttribute("y", 244 - height);
      fill.setAttribute("height", height);
      fill.style.fill = level <= 10 ? "var(--error-color, #db4437)" : level <= 30 ? "var(--warning-color, #ffa600)" : "var(--success-color, #43a047)";
      root.querySelector("#soc").style.fill = soc !== null && level <= 10 ? "var(--error-color, #db4437)" : "";
      const levelBar = root.querySelector(".battery-level-track");
      const levelFill = root.querySelector(".battery-level-fill");
      levelFill.style.width = `${level}%`;
      levelFill.style.background = fill.style.fill;
      if (soc === null) levelBar.removeAttribute("aria-valuenow");
      else levelBar.setAttribute("aria-valuenow", level);
      levelBar.setAttribute("aria-valuetext", soc === null ? "Unavailable" : socText);

      const sunny = solar !== null && solar >= IDLE_WATTS;
      root.querySelector("#sun").style.opacity = sunny ? 1 : 0.2;
      root.querySelector("#rays").style.opacity = sunny ? 1 : 0.1;
      for (const id of ["#window-left", "#window-right"]) {
        const windowRect = root.querySelector(id);
        windowRect.style.fill = load >= IDLE_WATTS ? "var(--solar)" : "var(--line)";
      }

      ["solar", "battery", "grid"].forEach((name, index) => {
        root.querySelectorAll(".bar span")[index].style.width = shares ? `${shares[index] * 100}%` : "0";
        text(`#share-${name}`, shares ? `${Math.round(shares[index] * 100)}%` : "—");
      });

      root.querySelector(".extra").hidden = !config.extra_entity;
      if (config.extra_entity) {
        text("#extra-name", config.extra_name);
        text("#extra", formatWatts(readNumber(this._hass, config.extra_entity, POWER)));
      }
      this._renderHistory();
      root.querySelector("svg").setAttribute("aria-label",
        `Solar ${formatWatts(solar)}, ${config.estimate_load ? "estimated load" : "load"} ${formatWatts(load)}, ${root.querySelector("#grid-state").textContent} grid, battery ${root.querySelector("#battery-state").textContent}`);
    }
  }

  const summarize = (samples, start, end, count, scale) => {
    const width = (end - start) / count;
    const sums = new Array(count).fill(0);
    const durations = new Array(count).fill(0);
    let charged = 0;
    let discharged = 0;
    let peakCharge = 0;
    let peakDischarge = 0;
    let covered = 0;
    samples.forEach((sample, index) => {
      const value = typeof sample.s === "string" && sample.s.trim() ? Number(sample.s) * scale : NaN;
      const from = Math.max(start, sample.lu * 1000);
      const to = Math.min(end, index + 1 < samples.length ? samples[index + 1].lu * 1000 : end);
      if (!Number.isFinite(value) || to <= from) return;
      covered += to - from;
      peakCharge = Math.max(peakCharge, value);
      peakDischarge = Math.max(peakDischarge, -value);
      const energy = value * (to - from) / 3600000 / 1000;
      if (energy > 0) charged += energy;
      else discharged -= energy;
      for (let i = Math.floor((from - start) / width); i < count && start + i * width < to; i++) {
        const overlap = Math.min(to, start + (i + 1) * width) - Math.max(from, start + i * width);
        if (overlap <= 0) continue;
        sums[i] += value * overlap;
        durations[i] += overlap;
      }
    });
    const buckets = sums.map((sum, i) => durations[i] ? sum / durations[i] : null);
    return { buckets, charged, discharged, peakCharge, peakDischarge, covered };
  };

  window.customCards = window.customCards || [];
  if (!customElements.get("energy-flow-card")) {
    customElements.define("energy-flow-card", EnergyFlowCard);
    window.customCards.push({ type: "energy-flow-card", name: "Energy flow card" });
  }
})();
