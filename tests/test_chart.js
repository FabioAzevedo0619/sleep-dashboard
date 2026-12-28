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
    append(...children) { this.children.push(...children); }
    replaceChildren() { this.children = []; }
    addEventListener(name, callback) { this.listeners[name] = callback; }
    getBoundingClientRect() { return {left: 0, top: 100, width: 640}; }
  }
  const elements = Object.fromEntries(["chart", "chart-tooltip", "chart-unit", "chart-empty", "chart-metric", "stages"].map(id => [id, new Element(id)]));
  const rangeLabels = {".period-range-a": [new Element("a"), new Element("a")], ".period-range-b": [new Element("b"), new Element("b")]};
  elements.chart.parentElement = new Element("wrap");
  elements["chart-metric"].value = "sleep_seconds";
  elements["chart-metric"].selectedOptions = [{textContent: "Sleep duration"}];
  const document = {
    querySelector: selector => elements[selector.slice(1)],
    querySelectorAll: selector => rangeLabels[selector],
    createElement: name => new Element(name),
    createElementNS: (_namespace, name) => new Element(name),
  };
  const context = vm.createContext({document});
  const source = fs.readFileSync(path.join(__dirname, "../static/app.js"), "utf8");
  vm.runInContext(source.split("async function refresh()")[0], context);
  return {elements, rangeLabels, run: code => vm.runInContext(code, context)};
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
  const comparisonPoint = elements.chart.children.find(child => child.name === "rect");
  assert.match(comparisonPoint.attributes["aria-label"], /^Period B/);
  point.listeners.focus();
  assert.equal(elements["chart-tooltip"].hidden, false);
  assert.equal(elements["chart-tooltip"].textContent, "Period A · Day 1 · 2026-01-01: 8h 00m 59s\nPeriod B · Day 1 · 2025-12-01: 8h 00m 59s");
});

test("legends show displayed ranges and stages label each period", () => {
  const {elements, rangeLabels, run} = chart();
  run(`data = [
    [{sleep_seconds:28800, deep_seconds:3600}],
    [{sleep_seconds:25200, deep_seconds:1800}]
  ]; renderStages();`);
  const rows = elements.stages.children[0].children[1].children;
  assert.equal(rows[0].children[0].textContent, "Period A");
  assert.equal(rows[0].children[2].textContent, "1h 00m");
  assert.equal(rows[1].children[0].textContent, "Period B");
  assert.equal(rows[1].children[2].textContent, "0h 30m");
  run(`renderMetrics = () => {}; renderStages = () => {}; renderChart = () => {}; renderTable = () => {};
    render([{start:"2026-01-01", end:"2026-01-07"}, {start:"2025-12-01", end:"2025-12-07"}]);`);
  assert.equal(rangeLabels[".period-range-a"][0].textContent, "(2026-01-01 – 2026-01-07)");
  assert.equal(rangeLabels[".period-range-b"][1].textContent, "(2025-12-01 – 2025-12-07)");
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

test("period ranges use whole fixed-length steps across years and leap days", () => {
  const {run} = chart();
  run(`localToday.setTime(Date.parse("2024-03-01T00:00:00Z"));`);
  for (const [days, expected] of [
    [30, [{start:"2024-02-01", end:"2024-03-01"}, {start:"2024-01-02", end:"2024-01-31"}]],
    [90, [{start:"2023-12-03", end:"2024-03-01"}, {start:"2023-09-04", end:"2023-12-02"}]],
    [365, [{start:"2023-03-03", end:"2024-03-01"}, {start:"2022-03-03", end:"2023-03-02"}]],
  ]) {
    assert.deepEqual(JSON.parse(run(`periodDays = ${days}; periodOffsets = [0, 1]; JSON.stringify(ranges())`)), expected);
    const stepped = JSON.parse(run(`movePeriod(0, 1); JSON.stringify(ranges())`));
    assert.deepEqual(stepped[0], expected[1]);
    assert.ok(stepped[1].end < stepped[0].start);
  }
});

test("period B stays before A when either period moves", () => {
  const {run} = chart();
  const offsets = () => JSON.parse(run("JSON.stringify(periodOffsets)"));
  run("movePeriod(0, 1)");
  assert.deepEqual(offsets(), [1, 2]);
  run("movePeriod(1, 1); movePeriod(1, 1); movePeriod(0, 1)");
  assert.deepEqual(offsets(), [2, 4]);
  run("movePeriod(1, -1); movePeriod(1, -1)");
  assert.deepEqual(offsets(), [2, 3]);
  run("movePeriod(0, -1)");
  assert.deepEqual(offsets(), [1, 3]);
});
