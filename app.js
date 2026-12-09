"use strict";

const categories = [
  { key: "mouse", label: "Mouse", color: "#18786a" },
  { key: "rat", label: "Rat", color: "#a45137" },
  { key: "inVitro", label: "In vitro", color: "#55599a" },
];
const lookup = (id) => document.getElementById(id);
const countFormat = new Intl.NumberFormat("en");
const shareFormat = new Intl.NumberFormat("en", { style: "percent", maximumFractionDigits: 1 });
const yearDuration = 690;
const animationDuration = 510;
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

const dashboard = lookup("dashboard");
const startSelect = lookup("start-year");
const endSelect = lookup("end-year");
const metricSelect = lookup("metric");
const chart = lookup("race-chart");
const playButton = lookup("play");
const scrub = lookup("scrub");
const downloadButton = lookup("download");
const status = lookup("playback-status");
const controls = [startSelect, endSelect, metricSelect, playButton, scrub];

let rows = [];
let firstIndex = 0;
let lastIndex = 0;
let currentIndex = 0;
let playing = false;
let exporting = false;
let timer;
let frame;
let currentLayout;
let countScale = 1;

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

function chooseCountScale() {
  let max = 1;
  for (const row of rows.slice(firstIndex, lastIndex + 1)) {
    max = Math.max(max, ...categories.map(({ key }) => row[key]));
  }
  const increment = 10 ** Math.floor(Math.log10(max));
  return Math.ceil(max / increment) * increment;
}

function drawFrame(canvas, width, height, year, metric, scale, layout, {
  previous = layout, progress = 1, pixelRatio = 1, showCredit = false,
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

  ctx.fillStyle = "#fffefa";
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = "#50635f";
  ctx.font = `600 ${fontSize}px system-ui, sans-serif`;
  ctx.textBaseline = "middle";
  const metricLabel = metric === "share" ? "Share of search matches" : "PubMed search matches";
  ctx.fillText(metricLabel, side, showCredit ? 62 : 37);
  if (showCredit) {
    ctx.fillStyle = "#162c2a";
    ctx.font = "500 25px Georgia, serif";
    ctx.fillText("Parkinson’s disease model use over time", side, 35);
    ctx.fillStyle = "#50635f";
    ctx.font = "13px system-ui, sans-serif";
    ctx.fillText("PubMed · Adapted from Marshall et al. (2023), Figure 1B", side, height - 12);
  }
  ctx.fillStyle = "#162c2a";
  ctx.textAlign = "right";
  ctx.font = `${compact ? 38 : 58}px Georgia, serif`;
  ctx.fillText(String(year), width - side, 38);

  const ticks = compact ? 2 : 4;
  ctx.font = `${fontSize - 1}px system-ui, sans-serif`;
  ctx.strokeStyle = "#d9dfd7";
  ctx.textAlign = "center";
  for (let tick = 0; tick <= ticks; tick += 1) {
    const x = left + plotWidth * tick / ticks;
    const value = scale * tick / ticks;
    ctx.beginPath();
    ctx.moveTo(x, top);
    ctx.lineTo(x, bottom);
    ctx.stroke();
    ctx.fillStyle = "#50635f";
    ctx.fillText(formatValue(metric === "count" ? Math.round(value) : value, metric), x, bottom + 21);
  }

  for (const bar of layout) {
    const old = previous.find(({ key }) => key === bar.key);
    const fraction = old.fraction + (bar.fraction - old.fraction) * progress;
    const y = top + slot * (old.rank + (bar.rank - old.rank) * progress + 0.5);
    const barWidth = plotWidth * fraction;

    ctx.fillStyle = bar.color;
    if (barWidth > 0) ctx.fillRect(left, y - thickness / 2, barWidth, thickness);
    ctx.fillStyle = "#162c2a";
    ctx.textAlign = "right";
    ctx.font = `650 ${fontSize}px system-ui, sans-serif`;
    ctx.fillText(bar.label, left - (compact ? 7 : 10), y);
    ctx.textAlign = "left";
    ctx.fillText(formatValue(bar.value, metric), left + barWidth + 7, y);
  }
}

function showYear(index, animate = false) {
  cancelAnimationFrame(frame);
  currentIndex = index;
  const previousLayout = currentLayout;
  const row = rows[index];
  const metric = metricSelect.value;
  const scale = metric === "share" ? 1 : countScale;
  const layout = getChartLayout(row, metric, scale);
  const startTime = performance.now();

  scrub.value = row.year;
  scrub.setAttribute("aria-valuetext", String(row.year));
  chart.setAttribute("aria-label", `${row.year}. ${layout.map(({ label, value }) => `${label}: ${formatValue(value, metric)}`).join(". ")}.`);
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
  countScale = chooseCountScale();

  const totals = { mouse: 0, rat: 0, inVitro: 0 };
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
  currentIndex = firstIndex;
  updateRange();
});

endSelect.addEventListener("change", () => {
  stopPlayback();
  lastIndex = rows.findIndex(({ year }) => year === Number(endSelect.value));
  firstIndex = Math.min(firstIndex, lastIndex);
  currentIndex = firstIndex;
  updateRange();
});

metricSelect.addEventListener("change", () => {
  lookup("metric-help").textContent = metricSelect.value === "share"
    ? "Share of the three search counts per publication year"
    : "Search matches per publication year";
  showYear(currentIndex);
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

function drawVideo(canvas, metric, scale, selectedRows) {
  const width = 1280;
  const height = 520;
  const layouts = selectedRows.map((row) => getChartLayout(row, metric, scale));
  const start = performance.now();
  drawFrame(canvas, width, height, selectedRows[0].year, metric, scale, layouts[0], { showCredit: true });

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
    const selectedRows = rows.slice(firstIndex, lastIndex + 1);
    const video = await Promise.all([
      recorded,
      drawVideo(canvas, metric, metric === "share" ? 1 : countScale, selectedRows).then(() => {
        if (recorder.state === "recording") recorder.stop();
      }),
    ]).then(([blob]) => blob);
    if (!video.size) throw new Error("Empty recording");

    const url = URL.createObjectURL(video);
    const link = document.createElement("a");
    link.href = url;
    const extension = video.type.startsWith("video/mp4") ? "mp4" : "webm";
    link.download = `pd-model-tracker-${selectedRows[0].year}-${selectedRows.at(-1).year}.${extension}`;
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

async function initialize() {
  const dataStatus = lookup("data-status");
  try {
    const response = await fetch("./data/pubmed-counts.json");
    if (!response.ok) throw new Error(`PubMed data HTTP ${response.status}`);
    const snapshot = await response.json();
    if (!Array.isArray(snapshot.years) || !snapshot.years.length) throw new Error("Missing annual data");
    rows = snapshot.years.slice().sort((a, b) => a.year - b.year);
    if (rows.some((row, index) => !Number.isInteger(row.year)
      || (index > 0 && row.year !== rows[index - 1].year + 1)
      || categories.some(({ key }) => !Number.isSafeInteger(row[key]) || row[key] < 0))) {
      throw new Error("Invalid annual data");
    }

    for (const { year } of rows) {
      startSelect.add(new Option(year, year));
      endSelect.add(new Option(year, year));
    }
    const firstModern = rows.findIndex(({ year }) => year >= 1990);
    firstIndex = Math.max(0, firstModern);
    lastIndex = rows.length - 1;
    currentIndex = firstIndex;
    const fetchedAt = snapshot.fetchedAt && new Date(snapshot.fetchedAt);
    if (fetchedAt && !Number.isNaN(fetchedAt.getTime())) {
      lookup("data-date").textContent = `PubMed snapshot ${new Intl.DateTimeFormat("en", { dateStyle: "medium", timeZone: "UTC" }).format(fetchedAt)}`;
    }
    showQueries(snapshot.queries);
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
