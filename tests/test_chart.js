"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

function chart() {
  class Element {
    constructor(name) {
      this.name = name;
      this.children = [];
      this.attributes = {};
      this.listeners = {};
      this.style = {};
      this.hidden = false;
      this.offsetWidth = 250;
      this.offsetHeight = 40;
    }
    setAttribute(key, value) { this.attributes[key] = String(value); }
    append(child) { this.children.push(child); }
    replaceChildren() { this.children = []; }
    addEventListener(name, callback) { this.listeners[name] = callback; }
    getBoundingClientRect() { return {left: 0, top: 100, width: 640}; }
  }
  const elements = Object.fromEntries(["chart", "chart-tooltip", "chart-unit", "chart-empty", "chart-metric"].map(id => [id, new Element(id)]));
  elements.chart.parentElement = new Element("wrap");
  elements["chart-metric"].value = "sleep_seconds";
  elements["chart-metric"].selectedOptions = [{textContent: "Sleep duration"}];
  const document = {
    querySelector: selector => elements[selector.slice(1)],
    createElementNS: (_namespace, name) => new Element(name),
  };
  const context = vm.createContext({document});
  const source = fs.readFileSync(path.join(__dirname, "../static/app.js"), "utf8");
  vm.runInContext(source.split("document.querySelectorAll('input[type=\"date\"]')")[0], context);
  return {elements, run: code => vm.runInContext(code, context)};
}

test("chart distinguishes missing nights and shows both exact values", () => {
  const {elements, run} = chart();
  run(`data = [
    [{date:"2026-01-01", sleep_seconds:28859}, {date:"2026-01-02", sleep_seconds:27000}, {date:"2026-01-04", sleep_seconds:30600}],
    [{date:"2025-12-01", sleep_seconds:28859}]
  ]; renderChart([{start:"2026-01-01", end:"2026-01-07"}, {start:"2025-12-01", end:"2025-12-07"}]);`);
  const lines = elements.chart.children.filter(child => child.name === "line" && child.attributes.class?.startsWith("chart-line"));
  assert.deepEqual(lines.map(line => line.attributes.class), ["chart-line", "chart-line gap"]);
  const point = elements.chart.children.find(child => child.name === "circle");
  point.listeners.focus();
  assert.equal(elements["chart-tooltip"].hidden, false);
  assert.equal(elements["chart-tooltip"].textContent, "Period A · Day 1 · 2026-01-01: 8h 00m 59s\nPeriod B · Day 1 · 2025-12-01: 8h 00m 59s");
});

test("single-day and empty charts render correctly", () => {
  const {elements, run} = chart();
  run(`data = [[{date:"2026-01-01", sleep_seconds:3600}], []];
    renderChart([{start:"2026-01-01", end:"2026-01-01"}, {start:"2025-12-01", end:"2025-12-01"}]);`);
  assert.equal(elements.chart.children.find(child => child.name === "circle").attributes.cx, "334");
  assert.equal(elements["chart-empty"].hidden, true);
  run(`data = [[], []]; renderChart([{start:"2026-01-01", end:"2026-01-01"}, {start:"2025-12-01", end:"2025-12-01"}]);`);
  assert.equal(elements["chart-empty"].hidden, false);
  assert.equal(elements["chart-tooltip"].hidden, true);
});
