"use strict";

const views = {
  original: {
    source: "./data/pubmed-counts.json",
    title: "Parkinson’s disease model use over time",
    credit: "PubMed · Adapted from Marshall et al. (2023), Figure 1B",
    methods: "This view adapts the three PubMed searches reported for Figure 1B of Marshall et al. (2023).",
    categories: [
      { key: "mouse", label: "Mouse", color: "--mouse" },
      { key: "rat", label: "Rat", color: "--rat" },
      { key: "inVitro", label: "In vitro", color: "--in-vitro", italic: true },
    ],
  },
  "human-rodent": {
    source: "./data/expanded-counts.json",
    title: "Parkinson’s disease research: human vs. rodent",
    description: "Compare human post-mortem, clinical trial and hiPSC publications with mouse and rat publications.",
    credit: "PubMed · Human and rodent searches can overlap",
    methods: "The human query combines human post-mortem studies, clinical trials and hiPSC research. The rodent query combines mouse and rat. PubMed counts a matching record once per group, and a record can match both groups.",
    categories: [
      { key: "human", label: "Human", color: "--mouse" },
      { key: "rodent", label: "Rodent", color: "--rat" },
    ],
  },
  "stem-cell": {
    source: "./data/expanded-counts.json",
    title: "Parkinson’s disease stem cell models over time",
    description: "Compare PubMed publication trends for hiPSCs, organoids and assembloids.",
    credit: "PubMed · hiPSC, organoid and assembloid searches can overlap",
    methods: "The hiPSC search combines explicit human iPSC terms with human-indexed iPSC records. The organoid and assembloid searches use their own terms and do not require an hiPSC match. One paper can appear in multiple series.",
    categories: [
      { key: "hipsc", label: "hiPSC", color: "--mouse" },
      { key: "organoid", label: "Organoid", color: "--rat" },
      { key: "assembloid", label: "Assembloid", color: "--in-vitro" },
    ],
  },
};
const chartFont = '"Times New Roman", "Liberation Serif", serif';
const measures = {
  count: { label: "PubMed search matches", help: "Search matches per publication year" },
  share: { label: "Share of search matches", help: "Share of the displayed search counts per publication year" },
  cumulative: { label: "Cumulative PubMed search matches", help: "Running total from the first selected year" },
};
const lookup = (id) => document.getElementById(id);
const countFormat = new Intl.NumberFormat("en");
const shareFormat = new Intl.NumberFormat("en", { style: "percent", maximumFractionDigits: 1 });
const yearDuration = 690;
const animationDuration = 510;
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

const dashboard = lookup("dashboard");
const viewSelect = lookup("model-view");
const startSelect = lookup("start-year");
const endSelect = lookup("end-year");
const metricSelect = lookup("metric");
const chart = lookup("race-chart");
const playButton = lookup("play");
const scrub = lookup("scrub");
const downloadButton = lookup("download");
const themeToggle = lookup("theme-toggle");
const status = lookup("playback-status");
const controls = [viewSelect, startSelect, endSelect, metricSelect, playButton, scrub];
const snapshotRequests = new Map();
const originalDescription = lookup("intro-description").innerHTML;

let activeView = "original";
let categories = views.original.categories;
let rows = [];
let chartRows = [];
let firstIndex = 0;
let lastIndex = 0;
let currentIndex = 0;
let playing = false;
let exporting = false;
let timer;
let frame;
let currentLayout;
let countScale = 1;
let palette;

function applyTheme(dark) {
  const root = document.documentElement;
  root.dataset.theme = dark ? "dark" : "light";
  themeToggle.setAttribute("aria-checked", String(dark));
  const style = getComputedStyle(root);
  palette = {
    background: style.getPropertyValue("--background").trim(),
    ink: style.getPropertyValue("--ink").trim(),
    line: style.getPropertyValue("--line").trim(),
    bars: Object.fromEntries(categories.map(({ key, color }) => [key, style.getPropertyValue(color).trim()])),
  };
}

let darkMode = false;
try {
  darkMode = localStorage.getItem("pd-model-tracker-theme") === "dark";
} catch {
  // The switch still works when storage is unavailable.
}
applyTheme(darkMode);
themeToggle.addEventListener("click", () => {
  darkMode = !darkMode;
  applyTheme(darkMode);
  try {
    localStorage.setItem("pd-model-tracker-theme", darkMode ? "dark" : "light");
  } catch {
    // Keep the chosen theme for this visit.
  }
  if (chartRows.length) showYear(currentIndex);
});

function total(row) {
  return categories.reduce((sum, { key }) => sum + row[key], 0);
}

function formatValue(value, metric) {
  return metric === "share" ? shareFormat.format(value) : countFormat.format(value);
}

function getChartLayout(row, metric, maximum) {
  const hits = total(row);
  return categories
    .map((category) => ({
      ...category,
      value: metric === "share" ? (hits ? row[category.key] / hits : 0) : row[category.key],
    }))
    .sort((a, b) => b.value - a.value)
    .map((category, rank) => ({ ...category, rank, fraction: category.value / maximum }));
}

function updateSeries() {
  chartRows = rows.slice(firstIndex, lastIndex + 1);
  if (metricSelect.value === "cumulative") {
    const running = Object.fromEntries(categories.map(({ key }) => [key, 0]));
    chartRows = chartRows.map((row) => {
      for (const { key } of categories) running[key] += row[key];
      return { year: row.year, ...running };
    });
  }
  let max = 1;
  for (const row of chartRows) {
    max = Math.max(max, ...categories.map(({ key }) => row[key]));
  }
  const increment = 10 ** Math.floor(Math.log10(max));
  countScale = Math.ceil(max / increment) * increment;
}

function drawFrame(canvas, width, height, year, metric, scale, layout, {
  previous = layout, progress = 1, pixelRatio = 1, showCredit = false, colors = palette, startYear = year,
} = {}) {
  const ctx = canvas.getContext("2d");
  if (canvas.width !== Math.round(width * pixelRatio) || canvas.height !== Math.round(height * pixelRatio)) {
    canvas.width = Math.round(width * pixelRatio);
    canvas.height = Math.round(height * pixelRatio);
  }
  ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);

  const compact = width < 490;
  const side = compact ? 13 : 23;
  const left = compact ? 68 : 100;
  const right = width - (compact ? 58 : 94);
  const plotWidth = Math.max(1, right - left);
  const fontSize = compact ? 12 : 15;
  const top = Math.round(height * 0.29);
  const bottom = height - 48;
  const slot = (bottom - top) / categories.length;
  const thickness = Math.min(slot * 0.56, 46);

  ctx.fillStyle = colors.background;
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = colors.ink;
  ctx.font = `bold ${fontSize}px ${chartFont}`;
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  ctx.fillText(measures[metric].label, side, showCredit ? 62 : 37);
  if (showCredit) {
    ctx.font = `bold 22px ${chartFont}`;
    ctx.fillText(views[activeView].title, side, 35);
    ctx.font = `13px ${chartFont}`;
    ctx.fillText(views[activeView].credit, side, height - 12);
  }
  ctx.textAlign = "right";
  const yearLabel = metric === "cumulative" && startYear !== year ? `${startYear}–${year}` : String(year);
  ctx.font = `${compact ? 23 : 34}px ${chartFont}`;
  ctx.fillText(yearLabel, width - side, compact ? 20 : 38);

  const ticks = compact ? 2 : 4;
  ctx.font = `${fontSize - 1}px ${chartFont}`;
  ctx.strokeStyle = colors.line;
  ctx.textAlign = "center";
  for (let tick = 0; tick <= ticks; tick += 1) {
    const x = left + plotWidth * tick / ticks;
    const value = scale * tick / ticks;
    ctx.beginPath();
    ctx.moveTo(x, top);
    ctx.lineTo(x, bottom);
    ctx.stroke();
    ctx.fillText(formatValue(metric === "share" ? value : Math.round(value), metric), x, bottom + 21);
  }

  for (const bar of layout) {
    const old = previous.find(({ key }) => key === bar.key);
    const fraction = old.fraction + (bar.fraction - old.fraction) * progress;
    const y = top + slot * (old.rank + (bar.rank - old.rank) * progress + 0.5);
    const barWidth = plotWidth * fraction;

    ctx.fillStyle = colors.bars[bar.key];
    if (barWidth > 0) ctx.fillRect(left, y - thickness / 2, barWidth, thickness);
    ctx.fillStyle = colors.ink;
    ctx.textAlign = "right";
    ctx.font = `bold ${fontSize}px ${chartFont}`;
    ctx.fillText(bar.label, left - (compact ? 7 : 10), y);
    ctx.textAlign = "left";
    ctx.fillText(formatValue(bar.value, metric), left + barWidth + 7, y);
  }
}

function showYear(index, animate = false) {
  cancelAnimationFrame(frame);
  currentIndex = index;
  const previousLayout = currentLayout;
  const row = chartRows[index - firstIndex];
  const metric = metricSelect.value;
  const scale = metric === "share" ? 1 : countScale;
  const layout = getChartLayout(row, metric, scale);
  const startTime = performance.now();

  scrub.value = row.year;
  scrub.setAttribute("aria-valuetext", String(row.year));
  const period = metric === "cumulative" ? `${chartRows[0].year} through ${row.year}` : row.year;
  chart.setAttribute("aria-label", `${period}. ${layout.map(({ label, value }) => `${label}: ${formatValue(value, metric)}`).join(". ")}.`);
  chart.setAttribute("aria-description", measures[metric].help);
  currentLayout = layout;

  function render(time) {
    const progress = animate && previousLayout && !reducedMotion.matches
      ? Math.min((time - startTime) / animationDuration, 1)
      : 1;
    const eased = 1 - (1 - progress) ** 3;
    drawFrame(chart, chart.clientWidth, chart.clientHeight, row.year, metric, scale, layout, {
      previous: previousLayout ?? layout,
      progress: eased,
      pixelRatio: window.devicePixelRatio || 1,
      startYear: chartRows[0].year,
    });
    if (progress < 1) frame = requestAnimationFrame(render);
  }
  render(startTime);
}

function stopPlayback() {
  clearInterval(timer);
  playing = false;
  playButton.textContent = "Play";
}

function updateRange() {
  const start = rows[firstIndex].year;
  const end = rows[lastIndex].year;
  startSelect.value = start;
  endSelect.value = end;
  scrub.min = start;
  scrub.max = end;
  scrub.disabled = firstIndex === lastIndex;
  playButton.disabled = firstIndex === lastIndex;
  lookup("timeline-start").textContent = start;
  lookup("timeline-end").textContent = end;
  updateSeries();

  const totals = Object.fromEntries(categories.map(({ key }) => [key, 0]));
  for (const row of rows.slice(firstIndex, lastIndex + 1)) {
    for (const { key } of categories) totals[key] += row[key];
  }
  const allHits = total(totals);
  for (const { key } of categories) {
    lookup(`${key}-count`).textContent = countFormat.format(totals[key]);
    lookup(`${key}-share`).textContent = allHits ? shareFormat.format(totals[key] / allHits) : "—";
  }

  showYear(Math.max(firstIndex, Math.min(currentIndex, lastIndex)));
}

startSelect.addEventListener("change", () => {
  stopPlayback();
  firstIndex = rows.findIndex(({ year }) => year === Number(startSelect.value));
  lastIndex = Math.max(firstIndex, lastIndex);
  currentIndex = metricSelect.value === "cumulative" ? lastIndex : firstIndex;
  updateRange();
});

endSelect.addEventListener("change", () => {
  stopPlayback();
  lastIndex = rows.findIndex(({ year }) => year === Number(endSelect.value));
  firstIndex = Math.min(firstIndex, lastIndex);
  currentIndex = metricSelect.value === "cumulative" ? lastIndex : firstIndex;
  updateRange();
});

metricSelect.addEventListener("change", () => {
  stopPlayback();
  lookup("metric-help").textContent = measures[metricSelect.value].help;
  updateSeries();
  showYear(metricSelect.value === "cumulative" ? lastIndex : currentIndex);
});

scrub.addEventListener("input", () => {
  stopPlayback();
  const index = rows.findIndex(({ year }) => year === Number(scrub.value));
  if (index >= 0) showYear(index);
});

playButton.addEventListener("click", () => {
  if (playing) {
    stopPlayback();
    return;
  }
  if (currentIndex === lastIndex) showYear(firstIndex);
  playing = true;
  playButton.textContent = "Pause";
  timer = setInterval(() => {
    showYear(currentIndex + 1, true);
    if (currentIndex === lastIndex) stopPlayback();
  }, yearDuration);
});

function supportedVideoType() {
  if (!HTMLCanvasElement.prototype.captureStream || typeof MediaRecorder === "undefined") return "";
  return ["video/webm;codecs=vp8", "video/webm", "video/mp4"]
    .find((type) => MediaRecorder.isTypeSupported(type)) ?? "";
}

function drawVideo(canvas, metric, scale, selectedRows, colors) {
  const width = 1280;
  const height = 520;
  const startYear = selectedRows[0].year;
  const layouts = selectedRows.map((row) => getChartLayout(row, metric, scale));
  const start = performance.now();
  drawFrame(canvas, width, height, selectedRows[0].year, metric, scale, layouts[0], { showCredit: true, colors });

  return new Promise((resolve, reject) => {
    function render(time) {
      try {
        const elapsed = time - start;
        const index = Math.min(Math.floor(elapsed / yearDuration), selectedRows.length - 1);
        const progress = Math.min((elapsed - index * yearDuration) / animationDuration, 1);
        drawFrame(canvas, width, height, selectedRows[index].year, metric, scale, layouts[index], {
          previous: layouts[Math.max(0, index - 1)],
          progress: 1 - (1 - progress) ** 3,
          showCredit: true,
          colors,
          startYear,
        });
        if (elapsed < selectedRows.length * yearDuration) {
          requestAnimationFrame(render);
        } else {
          resolve();
        }
      } catch (error) {
        reject(error);
      }
    }
    requestAnimationFrame(render);
  });
}

downloadButton.addEventListener("click", async () => {
  if (exporting) return;
  const mimeType = supportedVideoType();
  if (!mimeType) return;
  stopPlayback();
  exporting = true;
  [...controls, downloadButton].forEach((control) => { control.disabled = true; });
  status.textContent = "Recording video. Keep this tab visible until the download starts.";

  let stream;
  let recorder;
  try {
    const canvas = document.createElement("canvas");
    canvas.width = 1280;
    canvas.height = 520;
    stream = canvas.captureStream(30);
    recorder = new MediaRecorder(stream, { mimeType });
    const parts = [];
    const recorded = new Promise((resolve, reject) => {
      recorder.addEventListener("dataavailable", ({ data }) => {
        if (data.size) parts.push(data);
      });
      recorder.addEventListener("stop", () => resolve(new Blob(parts, { type: recorder.mimeType })));
      recorder.addEventListener("error", ({ error }) => reject(error));
    });
    recorder.start();
    const metric = metricSelect.value;
    const selectedRows = chartRows;
    const video = await Promise.all([
      recorded,
      drawVideo(canvas, metric, metric === "share" ? 1 : countScale, selectedRows, palette).then(() => {
        if (recorder.state === "recording") recorder.stop();
      }),
    ]).then(([blob]) => blob);
    if (!video.size) throw new Error("Empty recording");

    const url = URL.createObjectURL(video);
    const link = document.createElement("a");
    link.href = url;
    const extension = video.type.startsWith("video/mp4") ? "mp4" : "webm";
    const viewSuffix = activeView === "original" ? "" : `-${activeView}`;
    link.download = `pd-model-tracker${viewSuffix}-${metric}-${selectedRows[0].year}-${selectedRows.at(-1).year}.${extension}`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    status.textContent = "Video ready.";
  } catch (error) {
    console.error(error);
    status.textContent = "The browser could not save this recording.";
  } finally {
    if (recorder?.state === "recording") recorder.stop();
    stream?.getTracks().forEach((track) => track.stop());
    [...controls, downloadButton].forEach((control) => { control.disabled = false; });
    exporting = false;
    updateRange();
  }
});

function showQueries(queries) {
  const list = lookup("queries");
  list.replaceChildren();
  for (const { key, label } of categories) {
    if (!queries?.[key]) continue;
    const term = document.createElement("dt");
    const description = document.createElement("dd");
    const code = document.createElement("code");
    term.textContent = label;
    code.textContent = queries[key];
    description.append(code);
    list.append(term, description);
  }
  lookup("query-details").hidden = !list.childElementCount;
}

function loadSnapshot(source) {
  if (!snapshotRequests.has(source)) {
    snapshotRequests.set(source, fetch(source).then((response) => {
      if (!response.ok) throw new Error(`PubMed data HTTP ${response.status}`);
      return response.json();
    }).catch((error) => {
      snapshotRequests.delete(source);
      throw error;
    }));
  }
  return snapshotRequests.get(source);
}

function showSummaryCards() {
  const summary = lookup("model-summary");
  const template = lookup("summary-card-template");
  summary.style.setProperty("--series-count", categories.length);
  summary.replaceChildren(...categories.map(({ key, label, color, italic }) => {
    const card = template.content.firstElementChild.cloneNode(true);
    card.style.setProperty("--category", `var(${color})`);
    const name = card.querySelector(".category-name");
    name.textContent = label;
    if (italic) name.style.fontStyle = "italic";
    card.querySelector(".card-data strong").id = `${key}-count`;
    card.querySelector(".card-data span").id = `${key}-share`;
    return card;
  }));
}

async function showView(view, startYear = 1990, endYear = Infinity) {
  const definition = views[view];
  const snapshot = await loadSnapshot(definition.source);
  if (!Array.isArray(snapshot.years) || !snapshot.years.length) throw new Error("Missing annual data");
  const nextRows = snapshot.years.slice().sort((a, b) => a.year - b.year);
  if (nextRows.some((row, index) => !Number.isInteger(row.year)
    || (index > 0 && row.year !== nextRows[index - 1].year + 1)
    || definition.categories.some(({ key }) => !Number.isSafeInteger(row[key]) || row[key] < 0))) {
    throw new Error("Invalid annual data");
  }

  activeView = view;
  categories = definition.categories;
  applyTheme(darkMode);
  rows = nextRows;
  startSelect.replaceChildren(...rows.map(({ year }) => new Option(year, year)));
  endSelect.replaceChildren(...rows.map(({ year }) => new Option(year, year)));
  const startIndex = rows.findIndex(({ year }) => year >= startYear);
  firstIndex = startIndex < 0 ? rows.length - 1 : startIndex;
  lastIndex = Math.max(firstIndex, rows.findLastIndex(({ year }) => year <= endYear));
  currentIndex = metricSelect.value === "cumulative" ? lastIndex : firstIndex;
  currentLayout = undefined;

  const fetchedAt = snapshot.fetchedAt && new Date(snapshot.fetchedAt);
  lookup("data-date").textContent = fetchedAt && !Number.isNaN(fetchedAt.getTime())
    ? `PubMed snapshot ${new Intl.DateTimeFormat("en", { dateStyle: "medium", timeZone: "UTC" }).format(fetchedAt)}`
    : "";
  const description = lookup("intro-description");
  if (definition.description) description.textContent = definition.description;
  else description.innerHTML = originalDescription;
  lookup("view-methods").textContent = definition.methods;
  lookup("original-citation").hidden = view !== "original";
  showQueries(snapshot.queries);
  showSummaryCards();
}

viewSelect.addEventListener("change", async () => {
  stopPlayback();
  const viewStatus = lookup("view-status");
  const selected = viewSelect.value;
  const previouslyDisabled = downloadButton.disabled;
  const startYear = Number(startSelect.value);
  const endYear = Number(endSelect.value);
  [...controls, downloadButton].forEach((control) => { control.disabled = true; });
  viewStatus.textContent = "";
  try {
    await showView(selected, startYear, endYear);
  } catch (error) {
    console.error(error);
    viewSelect.value = activeView;
    viewStatus.textContent = "This view is currently unavailable.";
  } finally {
    controls.forEach((control) => { control.disabled = false; });
    downloadButton.disabled = previouslyDisabled;
    updateRange();
  }
});

async function initialize() {
  const dataStatus = lookup("data-status");
  try {
    await showView("original");
    viewSelect.value = activeView;
    const videoSupported = Boolean(supportedVideoType());
    downloadButton.disabled = !videoSupported;
    if (!videoSupported) status.textContent = "Video download is unavailable in this browser.";

    dataStatus.hidden = true;
    dashboard.hidden = false;
    updateRange();
    new ResizeObserver(() => showYear(currentIndex)).observe(chart);
  } catch (error) {
    console.error(error);
    dashboard.hidden = true;
    dataStatus.hidden = false;
    dataStatus.textContent = "PubMed counts are currently unavailable.";
  }
}

initialize();
