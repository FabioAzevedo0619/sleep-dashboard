"use strict";

const $ = (selector) => document.querySelector(selector);
const MS_DAY = 86400000;
const today = new Date();
const localToday = new Date(Date.UTC(today.getFullYear(), today.getMonth(), today.getDate()));
const iso = (day) => day.toISOString().slice(0, 10);
const shift = (day, offset) => new Date(day.getTime() + offset * MS_DAY);
const dateInput = (id) => document.getElementById(id);
let data = [[], []];
let displayedRanges;

function setPreset(days) {
  const end = localToday;
  const aStart = shift(end, 1 - days);
  const bEnd = shift(aStart, -1);
  dateInput("a-start").value = iso(aStart);
  dateInput("a-end").value = iso(end);
  dateInput("b-start").value = iso(shift(bEnd, 1 - days));
  dateInput("b-end").value = iso(bEnd);
  document.querySelectorAll(".preset").forEach((button) => button.classList.toggle("active", Number(button.dataset.days) === days));
}

function ranges() {
  return ["a", "b"].map((id) => ({start: dateInput(`${id}-start`).value, end: dateInput(`${id}-end`).value}));
}

function message(text, error = false) {
  const element = $("#message");
  element.textContent = text;
  element.classList.toggle("error", error);
}

async function request(url, options) {
  const response = await fetch(url, options);
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || "Request failed.");
  return body;
}

async function load() {
  const selected = ranges();
  const results = await Promise.all(selected.map((range) => request(`/api/nights?${new URLSearchParams(range)}`)));
  data = results;
  displayedRanges = selected;
  render(selected);
}

function average(rows, key) {
  const values = rows.map((row) => row[key]).filter((value) => typeof value === "number" && Number.isFinite(value));
  return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
}

function duration(value) {
  if (value === null || value === undefined) return "—";
  const minutes = Math.round(value / 60);
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`;
}

function format(value, key) {
  if (value === null || value === undefined) return "—";
  if (key.endsWith("_seconds")) return duration(value);
  return Number(value).toFixed(key === "respiration" || key === "spo2" ? 1 : 0);
}

const metrics = [
  {key:"sleep_seconds", label:"Avg. sleep duration", unit:"", icon:"☾"},
  {key:"score", label:"Avg. sleep score", unit:"/ 100", icon:"✧"},
  {key:"hrv", label:"Avg. overnight HRV", unit:"ms", icon:"♡"},
  {key:"heart_rate", label:"Avg. sleeping heart rate", unit:"bpm", icon:"⌁"},
];

function renderMetrics() {
  const container = $("#metrics");
  container.replaceChildren();
  for (const metric of metrics) {
    const card = document.createElement("article");
    card.className = "metric";
    const title = document.createElement("div");
    title.className = "metric-title";
    title.textContent = metric.label;
    const icon = document.createElement("span");
    icon.className = "metric-icon";
    icon.textContent = metric.icon;
    title.append(icon);
    const currentAverage = average(data[0], metric.key);
    const comparisonAverage = average(data[1], metric.key);
    const main = document.createElement("div");
    main.className = "metric-main";
    main.textContent = format(currentAverage, metric.key);
    const unit = document.createElement("small");
    unit.textContent = metric.unit;
    main.append(unit);
    if (currentAverage !== null && comparisonAverage !== null) {
      const direction = currentAverage > comparisonAverage ? "up" : currentAverage < comparisonAverage ? "down" : "steady";
      const trend = document.createElement("span");
      trend.className = `metric-trend trend-${direction}`;
      trend.textContent = direction === "up" ? "↑" : direction === "down" ? "↓" : "→";
      const trendLabel = direction === "steady" ? "Same as Period B" : `${direction === "up" ? "Higher" : "Lower"} than Period B`;
      trend.setAttribute("role", "img");
      trend.setAttribute("aria-label", trendLabel);
      trend.title = trendLabel;
      main.append(trend);
    }
    const comparison = document.createElement("div");
    comparison.className = "metric-compare";
    comparison.append("Period B  ");
    const value = document.createElement("strong");
    value.textContent = format(average(data[1], metric.key), metric.key) + (metric.unit ? ` ${metric.unit}` : "");
    comparison.append(value);
    card.append(title, main, comparison);
    container.append(card);
  }
}

function renderStages() {
  const container = $("#stages");
  container.replaceChildren();
  for (const [label, key] of [["Deep", "deep_seconds"], ["Light", "light_seconds"], ["REM", "rem_seconds"], ["Awake", "awake_seconds"]]) {
    const values = data.map((rows) => average(rows, key));
    const stage = document.createElement("div");
    stage.className = "stage";
    const header = document.createElement("div");
    header.className = "stage-label";
    const name = document.createElement("span");
    name.textContent = label;
    const numbers = document.createElement("span");
    numbers.textContent = `${format(values[0], key)}  /  ${format(values[1], key)}`;
    header.append(name, numbers);
    const bars = document.createElement("div");
    bars.className = "bars";
    values.forEach((value, index) => {
      const bar = document.createElement("div");
      bar.className = "bar";
      const fill = document.createElement("i");
      const total = average(data[index], "sleep_seconds");
      fill.style.width = value !== null && total ? `${Math.min(100, 100 * value / total)}%` : "0";
      fill.style.background = index === 0 ? "var(--green)" : "var(--peach)";
      bar.append(fill);
      bars.append(bar);
    });
    stage.append(header, bars);
    container.append(stage);
  }
}

function svgElement(name, attrs) {
  const el = document.createElementNS("http://www.w3.org/2000/svg", name);
  Object.entries(attrs).forEach(([key, value]) => el.setAttribute(key, value));
  return el;
}

function renderChart(selected) {
  const svg = $("#chart");
  svg.replaceChildren();
  const key = $("#chart-metric").value;
  const lengths = selected.map((range) => Math.round((Date.parse(range.end) - Date.parse(range.start)) / MS_DAY) + 1);
  const maxDays = Math.max(...lengths, 2);
  const points = data.map((rows, index) => rows.filter((row) => typeof row[key] === "number").map((row) => ({
    day: Math.round((Date.parse(row.date) - Date.parse(selected[index].start)) / MS_DAY),
    value: key === "sleep_seconds" ? row[key] / 3600 : row[key],
  })));
  const all = points.flat().map((point) => point.value);
  $("#chart-empty").hidden = all.length > 0;
  if (!all.length) return;
  let min = Math.min(...all), max = Math.max(...all);
  const padding = Math.max((max - min) * .15, key === "sleep_seconds" ? .5 : 1);
  min = Math.max(0, min - padding);
  max += padding;
  for (let i = 0; i <= 4; i++) {
    const y = 15 + i * 48;
    svg.append(svgElement("line", {x1: 38, x2: 630, y1: y, y2: y, class: "grid"}));
    const label = svgElement("text", {x: 30, y: y + 3, "text-anchor": "end"});
    label.textContent = (max - i * (max - min) / 4).toFixed(key === "sleep_seconds" ? 1 : 0);
    svg.append(label);
  }
  points.forEach((series, index) => {
    const color = index === 0 ? "#c0d9b2" : "#e5ad91";
    let segment = [];
    const draw = () => {
      if (segment.length > 1) svg.append(svgElement("polyline", {points: segment.map((p) => `${p.x},${p.y}`).join(" "), stroke: color}));
      segment.forEach((p) => svg.append(svgElement("circle", {cx:p.x, cy:p.y, r:2.8, fill:color})));
      segment = [];
    };
    series.forEach((point, i) => {
      if (i && point.day - series[i - 1].day > 1) draw();
      segment.push({x: 38 + point.day / (maxDays - 1) * 592, y: 15 + (max - point.value) / (max - min) * 192});
    });
    draw();
  });
  svg.setAttribute("aria-label", `${$("#chart-metric").selectedOptions[0].textContent} comparison, period A green and period B peach`);
}

function renderTable() {
  const tbody = $("#nights");
  tbody.replaceChildren();
  const rows = [...data[0]].reverse().slice(0, 14);
  if (!rows.length) {
    const tr = document.createElement("tr"), td = document.createElement("td");
    td.colSpan = 7; td.className = "empty"; td.textContent = "No nights yet. Sync from Garmin to get started.";
    tr.append(td); tbody.append(tr); return;
  }
  for (const row of rows) {
    const tr = document.createElement("tr");
    for (const [key, unit] of [["date", ""], ["sleep_seconds", ""], ["score", ""], ["hrv", " ms"], ["heart_rate", " bpm"], ["respiration", " /min"], ["spo2", "%"]]) {
      const td = document.createElement("td");
      const value = key === "date" ? row.date : format(row[key], key);
      td.textContent = value + (value === "—" ? "" : unit);
      tr.append(td);
    }
    tbody.append(tr);
  }
}

function render(selected) {
  renderMetrics();
  renderStages();
  renderChart(selected);
  renderTable();
}

document.querySelectorAll('input[type="date"]').forEach((input) => {
  input.max = iso(localToday);
  input.addEventListener("change", () => document.querySelectorAll(".preset").forEach((button) => button.classList.remove("active")));
});
document.querySelectorAll(".preset").forEach((button) => button.addEventListener("click", async () => {
  setPreset(Number(button.dataset.days));
  try { await load(); message(""); } catch (error) { message(error.message, true); }
}));
$("#ranges").addEventListener("submit", async (event) => {
  event.preventDefault();
  try { await load(); message(""); } catch (error) { message(error.message, true); }
});
$("#chart-metric").addEventListener("change", () => { if (displayedRanges) renderChart(displayedRanges); });
$("#sync").addEventListener("click", async () => {
  if (!$("#ranges").reportValidity()) return;
  const controls = document.querySelectorAll("#ranges input, #ranges button, .preset");
  controls.forEach((control) => { control.disabled = true; });
  message("Syncing both periods from Garmin. This may take a little while…");
  try {
    const result = await request("/api/sync", {method:"POST", headers:{"Content-Type":"application/json", "X-Sleep-Dashboard":"sync"}, body:JSON.stringify({ranges:ranges()})});
    await load();
    message(`Sync complete. ${result.count} daily records received across both periods.`);
  } catch (error) {
    message(error.message, true);
    try { await load(); } catch (loadError) { message(`${error.message} ${loadError.message}`, true); }
  } finally { controls.forEach((control) => { control.disabled = false; }); }
});
setPreset(30);
load().catch((error) => message(error.message, true));
