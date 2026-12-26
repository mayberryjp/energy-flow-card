const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const elements = new Map();
const customElements = {
  get: (name) => elements.get(name),
  define: (name, element) => elements.set(name, element),
};
vm.runInNewContext(
  fs.readFileSync(path.join(__dirname, "..", "energy-flow-card.js"), "utf8"),
  { HTMLElement: class {}, customElements, window: {}, console },
);
const EnergyFlowCard = elements.get("energy-flow-card");

const config = {
  solar_entity: "solar",
  grid_import_entity: "import",
  battery_power_entity: "battery",
  battery_soc_entity: "soc",
};
const state = (value, unit = "W") => ({
  state: String(value),
  attributes: { unit_of_measurement: unit },
});
const states = () => ({
  solar: state(500),
  import: state(300),
  battery: state(200),
  soc: state(70, "%"),
  export: state(100),
  load: state(1200),
});

function makeRoot() {
  const nodes = new Map();
  const createNode = () => ({
    textContent: "",
    style: {},
    classList: { toggle() {} },
    setAttribute(name, value) { this[name] = value; },
  });
  const bars = [createNode(), createNode(), createNode()];
  return {
    querySelector(selector) {
      if (!nodes.has(selector)) nodes.set(selector, createNode());
      return nodes.get(selector);
    },
    querySelectorAll(selector) {
      assert.equal(selector, ".bar span");
      return bars;
    },
  };
}

function render(cardConfig, readings) {
  const card = new EnergyFlowCard();
  card.shadowRoot = makeRoot();
  card.setConfig(cardConfig);
  card.hass = { states: readings };
  return card;
}

test("estimates load for a site with no grid export", () => {
  const card = render({ ...config, assume_no_grid_export: true, estimate_load: true }, states());
  const root = card.shadowRoot;
  assert.equal(root.querySelector("#load-label").textContent, "Estimated load");
  assert.equal(root.querySelector("#load").textContent, "600 W");
  assert.equal(root.querySelector("#grid").textContent, "300 W");
  assert.equal(root.querySelector("#battery-state").textContent, "Charging");

  card.hass = { states: { ...states(), battery: state(-200) } };
  assert.equal(root.querySelector("#load").textContent, "1,000 W");
  assert.equal(root.querySelector("#share-battery").textContent, "20%");
});

test("uses a measured export sensor when estimating load", () => {
  const card = render({ ...config, grid_export_entity: "export", estimate_load: true }, states());
  assert.equal(card.shadowRoot.querySelector("#load").textContent, "500 W");
  assert.equal(card.shadowRoot.querySelector("#grid").textContent, "200 W");
});

test("converts kW sensors before estimating load", () => {
  const card = render(
    { ...config, assume_no_grid_export: true, estimate_load: true },
    { ...states(), solar: state(1.5, "kW"), battery: state(-0.2, "kW") },
  );
  assert.equal(card.shadowRoot.querySelector("#load").textContent, "2,000 W");
});

test("does not invent an estimate when readings are unavailable or inconsistent", () => {
  const cardConfig = { ...config, assume_no_grid_export: true, estimate_load: true };
  const unavailable = render(cardConfig, { ...states(), battery: state("unavailable") });
  assert.equal(unavailable.shadowRoot.querySelector("#load").textContent, "—");
  assert.equal(unavailable.shadowRoot.querySelector(".status").textContent, "Some readings unavailable");

  const inconsistent = render(cardConfig, { ...states(), battery: state(900) });
  assert.equal(inconsistent.shadowRoot.querySelector("#load").textContent, "—");
  assert.equal(inconsistent.shadowRoot.querySelector(".status").textContent, "Load estimate inconsistent");
});

test("keeps measured load and export behavior for existing configurations", () => {
  const card = render({ ...config, grid_export_entity: "export", load_entity: "load" }, states());
  assert.equal(card.shadowRoot.querySelector("#load-label").textContent, "Home load");
  assert.equal(card.shadowRoot.querySelector("#load").textContent, "1,200 W");
  assert.equal(card.shadowRoot.querySelector("#grid").textContent, "200 W");
});

test("shows an optional office meter in its own row", () => {
  const card = render({
    ...config,
    grid_export_entity: "export",
    load_entity: "load",
    extra_entity: "office",
    extra_name: "Office meter",
  }, { ...states(), office: state(531.2) });
  assert.equal(card.shadowRoot.querySelector("#extra-name").textContent, "Office meter");
  assert.equal(card.shadowRoot.querySelector("#extra").textContent, "531 W");
  assert.equal(card.shadowRoot.querySelector(".extra").hidden, false);
});

test("requires explicit options and rejects conflicting configurations", () => {
  const card = new EnergyFlowCard();
  assert.throws(() => card.setConfig(config), /grid_export_entity is required/);
  assert.throws(() => card.setConfig({ ...config, assume_no_grid_export: true }), /load_entity is required/);
  assert.throws(() => card.setConfig({ ...config, assume_no_grid_export: "true" }), /must be a boolean/);
  assert.throws(() => card.setConfig({ ...config, assume_no_grid_export: true, grid_export_entity: "export" }), /not both/);
  assert.throws(() => card.setConfig({ ...config, estimate_load: true, load_entity: "load" }), /not both/);
});
