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

function createCard() {
  const nodes = new Map();
  const node = () => ({
    style: {},
    classList: { toggle() {} },
    setAttribute(name, value) { this[name] = String(value); },
    removeAttribute(name) { delete this[name]; },
  });
  const bars = [node(), node(), node()];
  const card = new (elements.get("energy-flow-card"))();
  card.shadowRoot = {
    querySelector(selector) {
      if (!nodes.has(selector)) nodes.set(selector, node());
      return nodes.get(selector);
    },
    querySelectorAll: () => bars,
  };
  card.setConfig({
    solar_entity: "solar", grid_import_entity: "grid", assume_no_grid_export: true,
    estimate_load: true, battery_power_entity: "battery", battery_soc_entity: "soc",
  });
  return card;
}

function update(card, soc) {
  const state = (value, unit = "W") => ({ state: String(value), attributes: { unit_of_measurement: unit } });
  card.hass = { states: { solar: state(500), grid: state(100), battery: state(0), soc: state(soc, "%") } };
}

test("shows and updates the battery percentage and level bar", () => {
  const card = createCard();
  update(card, 72.5);
  const root = card.shadowRoot;
  assert.equal(root.querySelector("#battery-level-value").textContent, "72.5%");
  assert.equal(root.querySelector("#soc").textContent, "72.5%");
  assert.equal(root.querySelector(".battery-level-fill").style.width, "72.5%");
  assert.equal(root.querySelector(".battery-level-track")["aria-valuenow"], "72.5");

  update(card, 0);
  assert.equal(root.querySelector("#battery-level-value").textContent, "0%");
  assert.equal(root.querySelector(".battery-level-fill").style.width, "0%");
  assert.equal(root.querySelector(".battery-level-track")["aria-valuenow"], "0");
});

test("clears the level and accessible value when the sensor is unavailable", () => {
  const card = createCard();
  update(card, 50);
  update(card, "unavailable");
  const root = card.shadowRoot;
  assert.equal(root.querySelector("#battery-level-value").textContent, "—");
  assert.equal(root.querySelector(".battery-level-fill").style.width, "0%");
  assert.equal(root.querySelector(".battery-level-track")["aria-valuenow"], undefined);
  assert.equal(root.querySelector(".battery-level-track")["aria-valuetext"], "Unavailable");
});
