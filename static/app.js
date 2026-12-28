"use strict";

const $ = (selector) => document.querySelector(selector);
const MS_DAY = 86400000;
const today = new Date();
const localToday = new Date(Date.UTC(today.getFullYear(), today.getMonth(), today.getDate()));
const iso = (day) => day.toISOString().slice(0, 10);
const shift = (day, offset) => new Date(day.getTime() + offset * MS_DAY);
let data = [[], []];
let displayedRanges;
let periodDays = 30;
let periodOffsets = [0, 1];

function setPreset(days) {
  periodDays = days;
  periodOffsets = [0, 1];
  updatePeriodControls();
}

function ranges() {
  return periodOffsets.map((offset) => {
    const end = shift(localToday, -offset * periodDays);
    return {start: iso(shift(end, 1 - periodDays)), end: iso(end)};
  });
}

function movePeriod(index, direction) {
  const earliestOffset = index === 0 ? 0 : periodOffsets[0] + 1;
  periodOffsets[index] = Math.max(earliestOffset, periodOffsets[index] + direction);
  if (index === 0) periodOffsets[1] = Math.max(periodOffsets[1], periodOffsets[0] + 1);
}

function updatePeriodControls(busy = false) {
  const dateFormat = new Intl.DateTimeFormat(undefined, {month:"short", day:"numeric", year:"numeric", timeZone:"UTC"});
  ranges().forEach((range, index) => {
    const id = index === 0 ? "a" : "b";
    $(`#${id}-position`).textContent = periodOffsets[index] === 0 ? "Latest period" : `${periodOffsets[index]} ${periodOffsets[index] === 1 ? "period" : "periods"} earlier`;
    $(`#${id}-dates`).textContent = `${dateFormat.format(new Date(`${range.start}T00:00:00Z`))} – ${dateFormat.format(new Date(`${range.end}T00:00:00Z`))}`;
  });
  document.querySelectorAll(".preset").forEach((button) => {
    const active = Number(button.dataset.days) === periodDays;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
    button.disabled = busy;
  });
  document.querySelectorAll(".period-step").forEach((button) => {
    const index = Number(button.dataset.period);
    const earliestOffset = index === 0 ? 0 : periodOffsets[0] + 1;
    button.disabled = busy || (Number(button.dataset.direction) === -1 && periodOffsets[index] === earliestOffset);
  });
  $("#sync").disabled = busy;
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
    const currentLabel = document.createElement("div");
    currentLabel.className = "metric-period";
    currentLabel.textContent = "Period A";
    card.append(title, currentLabel, main, comparison);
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
    header.append(name);
    const bars = document.createElement("div");
    bars.className = "bars";
    values.forEach((value, index) => {
      const row = document.createElement("div");
      row.className = "stage-row";
      const period = document.createElement("span");
      period.className = `stage-period period-${index === 0 ? "a" : "b"}`;
      period.textContent = `Period ${index === 0 ? "A" : "B"}`;
      const bar = document.createElement("div");
      bar.className = "bar";
      const fill = document.createElement("i");
      const total = average(data[index], "sleep_seconds");
      fill.style.width = value !== null && total ? `${Math.min(100, 100 * value / total)}%` : "0";
      fill.style.background = index === 0 ? "var(--green)" : "var(--peach)";
      bar.append(fill);
      const valueLabel = document.createElement("span");
      valueLabel.className = "stage-value";
      valueLabel.textContent = format(value, key);
      row.append(period, bar, valueLabel);
      bars.append(row);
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
  const tooltip = $("#chart-tooltip");
  tooltip.hidden = true;
  const key = $("#chart-metric").value;
  const units = {sleep_seconds: "hours", score: "out of 100", hrv: "ms", heart_rate: "bpm"};
  $("#chart-unit").textContent = `Values in ${units[key]}`;
  const lengths = selected.map((range) => Math.round((Date.parse(range.end) - Date.parse(range.start)) / MS_DAY) + 1);
  const maxDays = Math.max(...lengths, 1);
  const points = data.map((rows, index) => rows.filter((row) => typeof row[key] === "number" && Number.isFinite(row[key])).map((row) => ({
    day: Math.round((Date.parse(row.date) - Date.parse(selected[index].start)) / MS_DAY),
    date: row.date,
    raw: row[key],
    value: key === "sleep_seconds" ? row[key] / 3600 : row[key],
  })).sort((a, b) => a.day - b.day));
  const all = points.flat().map((point) => point.value);
  $("#chart-empty").hidden = all.length > 0;
  svg.setAttribute("aria-label", `${$("#chart-metric").selectedOptions[0].textContent} comparison, period A green circles and period B peach squares`);
  if (!all.length) return;
  let min = Math.min(...all), max = Math.max(...all);
  const padding = Math.max((max - min) * .15, key === "sleep_seconds" ? .5 : 1);
  min = Math.max(0, min - padding);
  max += padding;
  const x = (day) => maxDays === 1 ? 334 : 48 + day / (maxDays - 1) * 572;
  const y = (value) => 15 + (max - value) / (max - min) * 192;
  for (let i = 0; i <= 4; i++) {
    const gridY = 15 + i * 48;
    svg.append(svgElement("line", {x1: 48, x2: 620, y1: gridY, y2: gridY, class: "grid"}));
    const label = svgElement("text", {x: 40, y: gridY + 3, "text-anchor": "end"});
    label.textContent = (max - i * (max - min) / 4).toFixed(key === "sleep_seconds" || max - min < 4 ? 1 : 0);
    svg.append(label);
  }
  const tickCount = Math.min(maxDays, 5);
  for (let i = 0; i < tickCount; i++) {
    const day = tickCount === 1 ? 0 : Math.round(i * (maxDays - 1) / (tickCount - 1));
    const label = svgElement("text", {x: x(day), y: 229, "text-anchor": "middle"});
    label.textContent = `Day ${day + 1}`;
    svg.append(label);
  }
  points.forEach((series, index) => {
    const color = index === 0 ? "#c0d9b2" : "#e5ad91";
    series.forEach((point, i) => {
      if (!i) return;
      const previous = series[i - 1];
      svg.append(svgElement("line", {x1:x(previous.day), y1:y(previous.value), x2:x(point.day), y2:y(point.value), stroke:color, class:point.day - previous.day > 1 ? "chart-line gap" : "chart-line"}));
    });
  });
  points.forEach((series, index) => {
    const color = index === 0 ? "#c0d9b2" : "#e5ad91";
    series.forEach((point) => {
      const describe = (item, period) => {
        const value = key === "sleep_seconds"
          ? `${Math.floor(item.raw / 3600)}h ${String(Math.floor(item.raw / 60) % 60).padStart(2, "0")}m${item.raw % 60 ? ` ${item.raw % 60}s` : ""}`
          : `${item.raw} ${units[key]}`;
        return `Period ${period === 0 ? "A" : "B"} · Day ${item.day + 1} · ${item.date}: ${value}`;
      };
      const description = describe(point, index);
      const other = points[1 - index].find((item) => item.day === point.day);
      const marker = index === 0
        ? svgElement("circle", {cx:x(point.day), cy:y(point.value), r:5})
        : svgElement("rect", {x:x(point.day) - 5, y:y(point.value) - 5, width:10, height:10});
      Object.entries({fill:color, class:"chart-marker", tabindex:0, role:"button", "aria-label":description, "aria-describedby":"chart-tooltip"}).forEach(([key, value]) => marker.setAttribute(key, value));
      const show = () => {
        tooltip.textContent = description + (other ? `\n${describe(other, 1 - index)}` : "");
        tooltip.hidden = false;
        const chartRect = svg.parentElement.getBoundingClientRect();
        const pointRect = marker.getBoundingClientRect();
        const left = pointRect.left + pointRect.width / 2 - chartRect.left;
        const top = pointRect.top - chartRect.top;
        tooltip.style.left = `${Math.max(0, Math.min(left - tooltip.offsetWidth / 2, chartRect.width - tooltip.offsetWidth))}px`;
        tooltip.style.top = `${Math.max(0, top - tooltip.offsetHeight - 10)}px`;
      };
      marker.addEventListener("mouseenter", show);
      marker.addEventListener("focus", show);
      marker.addEventListener("click", () => { marker.focus(); show(); });
      marker.addEventListener("mouseleave", () => { if (document.activeElement !== marker) tooltip.hidden = true; });
      marker.addEventListener("blur", () => { tooltip.hidden = true; });
      svg.append(marker);
    });
  });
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
  selected.forEach((range, index) => {
    document.querySelectorAll(`.period-range-${index === 0 ? "a" : "b"}`).forEach((element) => {
      element.textContent = `(${range.start} – ${range.end})`;
    });
  });
  renderMetrics();
  renderStages();
  renderChart(selected);
  renderTable();
}

async function refresh() {
  updatePeriodControls(true);
  message("Loading selected periods…");
  try { await load(); message(""); } catch (error) { message(`Could not load selected periods: ${error.message}`, true); }
  finally { updatePeriodControls(); }
}

document.querySelectorAll(".preset").forEach((button) => button.addEventListener("click", async () => {
  setPreset(Number(button.dataset.days));
  await refresh();
}));
document.querySelectorAll(".period-step").forEach((button) => button.addEventListener("click", async () => {
  movePeriod(Number(button.dataset.period), Number(button.dataset.direction));
  await refresh();
}));
$("#chart-metric").addEventListener("change", () => { if (displayedRanges) renderChart(displayedRanges); });
$("#sync").addEventListener("click", async () => {
  updatePeriodControls(true);
  message("Syncing both periods from Garmin. This may take a little while…");
  try {
    const result = await request("/api/sync", {method:"POST", headers:{"Content-Type":"application/json", "X-Sleep-Dashboard":"sync"}, body:JSON.stringify({ranges:ranges()})});
    await load();
    message(`Sync complete. ${result.count} daily records received across both periods.`);
  } catch (error) {
    message(error.message, true);
    try { await load(); } catch (loadError) { message(`${error.message} ${loadError.message}`, true); }
  } finally { updatePeriodControls(); }
});
setPreset(30);
refresh();
