(() => {
  const POWER = { W: 1, kW: 1000 };
  const PERCENT = { "%": 1 };
  const IDLE_WATTS = 5;

  const BASE_STYLE = `
    :host { display:block; container-type:inline-size; font-family:var(--paper-font-body1_-_font-family, Roboto, sans-serif);
      --solar:var(--energy-solar-color, #ff9800); --grid:var(--energy-grid-consumption-color, #488fc2);
      --export:var(--energy-grid-return-color, #8353d1); --charge:var(--energy-battery-in-color, #f06292);
      --discharge:var(--energy-battery-out-color, #4db6ac); --muted:var(--secondary-text-color, #666);
      --line:var(--divider-color, #ddd); }
    * { box-sizing:border-box; }
    ha-card { display:block; overflow:hidden; color:var(--primary-text-color, #212121);
      background:var(--ha-card-background, var(--card-background-color, #fff));
      border:var(--ha-card-border-width, 1px) solid var(--ha-card-border-color, var(--divider-color, #ddd));
      border-radius:var(--ha-card-border-radius, 12px); box-shadow:var(--ha-card-box-shadow, none); }
    .header { padding:18px 16px 0; }
    h2 { font-size:20px; font-weight:500; margin:0; }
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
      requireEntities(config, ["solar_entity", "grid_import_entity", "grid_export_entity",
        "load_entity", "battery_power_entity", "battery_soc_entity"]);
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
          .overview { display:grid; grid-template-columns:minmax(0, 1fr) minmax(0, 1.08fr); gap:16px; padding:18px 16px 14px; align-items:stretch; }
          .summary { min-width:0; display:flex; flex-direction:column; justify-content:center; }
          .summary-label, .split-title { font-size:12px; color:var(--muted); }
          .load-value { font-size:34px; font-weight:400; line-height:1.2; margin:7px 0 10px; white-space:nowrap; }
          .load-value small { font-size:16px; color:var(--muted); }
          .status { font-size:12px; min-height:30px; }
          .bar { display:flex; height:6px; border-radius:4px; overflow:hidden; background:var(--line); margin-top:10px; }
          .bar span { width:0; transition:width .4s ease; }
          .legend { display:flex; flex-wrap:wrap; gap:5px 10px; margin-top:9px; font-size:10px; color:var(--muted); }
          .legend b { color:var(--primary-text-color, #212121); font-weight:500; }
          .legend i { display:inline-block; width:6px; height:6px; border-radius:50%; margin-right:4px; }
          .diagram { border-radius:8px; background:var(--secondary-background-color, var(--card-background-color, #f3f3f3)); padding:8px; min-width:0; }
          .diagram-label { font-size:10px; color:var(--muted); }
          .diagram svg { display:block; width:100%; height:auto; }
          .diagram text { fill:var(--primary-text-color, #212121); font-size:9px; font-weight:500; }
          .node { fill:var(--ha-card-background, var(--card-background-color, #fff)); stroke-width:1; }
          .cable { fill:none; stroke:var(--line); stroke-width:1.2; }
          .glow { fill:none; stroke-width:4; opacity:0; }
          .flow { fill:none; stroke-linecap:round; stroke-dasharray:2 8; opacity:0; animation:flow 1s linear infinite; }
          .flow.on { opacity:1; }
          .glow.on { opacity:.14; }
          .flow.reverse { animation-direction:reverse; }
          @keyframes flow { from { stroke-dashoffset:10; } to { stroke-dashoffset:0; } }
          @media (prefers-reduced-motion:reduce) { .flow { animation:none; } }
          .readings { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:14px 16px; padding:14px 16px; border-top:1px solid var(--line); }
          .reading { display:flex; justify-content:space-between; align-items:baseline; gap:8px; min-width:0; font-size:12px; }
          .reading-label { color:var(--muted); }
          .reading b { font-weight:500; white-space:nowrap; }
          .extra { border-top:1px solid var(--line); padding:12px 16px; }
          .history { padding:14px 16px; border-top:1px solid var(--line); }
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
          .note { border-top:1px solid var(--line); padding:12px 16px; color:var(--muted); font-size:11px; }
          [hidden] { display:none; }
          @container (max-width:380px) { .overview { grid-template-columns:1fr; } }
          @container (max-width:300px) { .readings { grid-template-columns:1fr; } }
        </style>
        <ha-card>
          <div class="header"><h2></h2></div>
          <div class="overview">
            <div class="summary">
              <div class="summary-label">Current load</div>
              <div class="load-value"><span id="load"></span><small> W</small></div>
              <div class="status"></div>
              <div class="split-title">Estimated sources</div>
              <div class="bar"><span style="background:var(--solar)"></span><span style="background:var(--discharge)"></span><span style="background:var(--grid)"></span></div>
              <div class="legend">
                <div><i style="background:var(--solar)"></i>Solar <b id="share-solar"></b></div>
                <div><i style="background:var(--discharge)"></i>Battery <b id="share-battery"></b></div>
                <div><i style="background:var(--grid)"></i>Grid <b id="share-grid"></b></div>
              </div>
            </div>
            <div class="diagram">
              <div class="diagram-label">Power flow · live</div>
              <svg viewBox="0 0 240 155" role="img">
                <path class="cable" d="M120 32V65"/>
                <path class="cable" d="M70 116L98 91"/>
                <path class="cable" d="M170 116L142 91"/>
                <path class="glow" id="glow-solar" d="M120 32V65"/>
                <path class="glow" id="glow-grid" d="M70 116L98 91"/>
                <path class="glow" id="glow-battery" d="M170 116L142 91"/>
                <path class="flow" id="flow-solar" d="M120 32V65"/>
                <path class="flow" id="flow-grid" d="M70 116L98 91"/>
                <path class="flow" id="flow-battery" d="M170 116L142 91"/>
                <rect class="node" x="88" y="10" width="64" height="24" rx="5" style="stroke:var(--solar)"/>
                <circle cx="97" cy="22" r="2.5" style="fill:var(--solar)"/>
                <text x="104" y="25">Solar</text>
                <rect class="node" x="12" y="112" width="60" height="24" rx="5" style="stroke:var(--grid)"/>
                <circle cx="21" cy="124" r="2.5" style="fill:var(--grid)"/>
                <text x="28" y="127">Grid</text>
                <rect class="node" x="168" y="112" width="60" height="24" rx="5" style="stroke:var(--discharge)"/>
                <circle cx="177" cy="124" r="2.5" style="fill:var(--discharge)"/>
                <text x="184" y="127">Battery</text>
                <rect x="90" y="65" width="60" height="28" rx="5" style="fill:var(--primary-color, #03a9f4)"/>
                <text x="120" y="82" text-anchor="middle" style="fill:var(--text-primary-color, #fff)">Home</text>
              </svg>
            </div>
          </div>
          <div class="readings">
            <div class="reading"><span class="reading-label">Solar</span><b id="solar"></b></div>
            <div class="reading"><span class="reading-label">Grid · <span id="grid-state"></span></span><b id="grid"></b></div>
            <div class="reading"><span class="reading-label">Battery · <span id="battery-state"></span></span><b id="battery"></b></div>
            <div class="reading"><span class="reading-label">Battery level</span><b id="soc"></b></div>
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
          <div class="extra reading"><span class="reading-label" id="extra-name"></span><b id="extra"></b></div>
          <div class="note">Load sources are estimated from current readings. Battery history is estimated from recorded power.</div>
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
      flow.style.strokeWidth = String(1.5 + Math.min(1, Math.abs(power) / 3000));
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
      const gridExport = positive(power("grid_export_entity"));
      const load = positive(power("load_entity"));
      const battery = power("battery_power_entity");
      const soc = readNumber(this._hass, config.battery_soc_entity, PERCENT);
      const grid = gridImport === null || gridExport === null ? null : gridImport - gridExport;
      const discharge = battery === null ? null : Math.max(0, -battery);

      let shares = null;
      if (![solar, gridImport, discharge, load].includes(null) && load >= IDLE_WATTS) {
        const fromSolar = Math.min(solar, load);
        const fromBattery = Math.min(discharge, load - fromSolar);
        const fromGrid = Math.min(gridImport, load - fromSolar - fromBattery);
        shares = [fromSolar / load, fromBattery / load, fromGrid / load];
      }

      let status = "Mixed sources";
      if ([solar, grid, load, battery].includes(null)) status = "Some readings unavailable";
      else if (!shares) status = "Idle";
      else if (shares[0] >= 0.5) status = "Running mostly on solar";
      else if (shares[1] >= 0.5) status = "Running mostly on battery";
      else if (shares[2] >= 0.5) status = "Running mostly on grid";

      text("h2", config.title);
      text(".status", status);
      text("#solar", formatWatts(solar));
      text("#load", load === null ? "—" : Math.round(load).toLocaleString());
      root.querySelector(".load-value small").hidden = load === null;
      text("#grid", formatWatts(grid === null ? null : Math.abs(grid)));
      text("#grid-state", grid === null ? "Unavailable" : grid >= IDLE_WATTS ? "Importing" : grid <= -IDLE_WATTS ? "Exporting" : "Idle");
      text("#battery", formatWatts(battery === null ? null : Math.abs(battery)));
      text("#battery-state", battery === null ? "Unavailable" : battery >= IDLE_WATTS ? "Charging" : battery <= -IDLE_WATTS ? "Discharging" : "Idle");
      text("#soc", soc === null ? "—" : `${Number(soc.toFixed(1))}%`);

      this._flow("solar", solar, "var(--solar)");
      this._flow("grid", grid, grid < 0 ? "var(--export)" : "var(--grid)");
      this._flow("battery", battery === null ? null : -battery, battery > 0 ? "var(--charge)" : "var(--discharge)");

      root.querySelector("#soc").style.color = soc !== null && soc <= 10 ? "var(--error-color, #db4437)" : "";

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
        `Solar ${formatWatts(solar)}, load ${formatWatts(load)}, ${root.querySelector("#grid-state").textContent} grid, battery ${root.querySelector("#battery-state").textContent}`);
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
