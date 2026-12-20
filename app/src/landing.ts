// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Orebit (Ghozian Islam Karami)
// Landing page: Indonesian text lives in the HTML, English in data-en; the toggle swaps them.
const KEY = "geoatlas.lang";
const nodes = [...document.querySelectorAll<HTMLElement>("[data-en]")];
nodes.forEach((n) => (n.dataset.id = n.textContent?.trim() ?? ""));
const btn = document.getElementById("langBtn") as HTMLButtonElement | null;
const themeBtn = document.getElementById("themeBtn") as HTMLButtonElement | null;

type Lang = "id" | "en";
type Theme = "light" | "dark";

function readStore(k: string): string | null {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
}

function writeStore(k: string, v: string): void {
  try {
    localStorage.setItem(k, v);
  } catch {
    /* storage blocked */
  }
}

function detectLang(): Lang {
  try {
    const qp = new URLSearchParams(location.search).get("lang");
    if (qp === "en" || qp === "id") {
      writeStore(KEY, qp);
      writeStore("orebit-lang", qp);
      writeStore("orebit-language-choice", qp);
      return qp;
    }
  } catch {
    /* ignore */
  }
  const saved = readStore("orebit-language-choice") || readStore("orebit-lang") || readStore(KEY);
  if (saved === "en" || saved === "id") return saved;
  try {
    const ref = document.referrer ? new URL(document.referrer).hostname : "";
    const utm = new URLSearchParams(location.search).get("utm_source") || "";
    if (/(^|\.)instagram\.com$/i.test(ref) || /Instagram/i.test(navigator.userAgent || "") || /^(instagram|ig)$/i.test(utm)) {
      return "id";
    }
    if (/^id(-|$)/i.test(navigator.language || "")) return "id";
    if (/(^|\.)orebit\.id$/i.test(location.hostname || "")) {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "";
      if (/^Asia\/(Jakarta|Pontianak|Makassar|Jayapura)$/.test(tz)) return "id";
    }
  } catch {
    /* ignore */
  }
  return (navigator.language || "id").toLowerCase().startsWith("en") ? "en" : "id";
}

let lang: Lang = detectLang();

function apply(nextLang: Lang, manual = false): void {
  document.documentElement.lang = nextLang;
  nodes.forEach((n) => (n.textContent = (nextLang === "en" ? n.dataset.en : n.dataset.id) ?? ""));
  if (btn) btn.textContent = nextLang === "en" ? "ID" : "EN";
  if (manual) {
    writeStore(KEY, nextLang);
    writeStore("orebit-lang", nextLang);
    writeStore("orebit-language-choice", nextLang);
  }
}

function applyTheme(nextTheme: Theme, manual = false): void {
  document.documentElement.setAttribute("data-theme", nextTheme);
  if (themeBtn) themeBtn.setAttribute("aria-pressed", String(nextTheme === "dark"));
  if (manual) writeStore("orebit-theme", nextTheme);
}

const storedTheme = readStore("orebit-theme");
const initialTheme: Theme =
  storedTheme === "dark" || storedTheme === "light"
    ? storedTheme
    : window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches
      ? "dark"
      : "light";

applyTheme(initialTheme, false);
apply(lang, false);

btn?.addEventListener("click", () => {
  lang = lang === "en" ? "id" : "en";
  apply(lang, true);
});

themeBtn?.addEventListener("click", () => {
  const cur = document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
  applyTheme(cur === "dark" ? "light" : "dark", true);
});

// Both layers use the same Sulawesi unit polygons, coloured by color_hex or LITH_CLASSES.
const compare = document.querySelector<HTMLElement>(".sulawesi")!;
const slider = compare.querySelector("input")!;
const play = document.querySelector<HTMLButtonElement>(".map-play")!;
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
let visible = false;
let playing = !reduced.matches;
let frame = 0, phase = Math.asin((Number(slider.value) - 50) / 50), last = 0;
function sweep(now: number) {
  phase += Math.min(now - last, 64) * .00056;
  last = now;
  const split = 50 + 50 * Math.sin(phase);
  compare.style.setProperty("--split", split + "%");
  slider.value = String(Math.round(split));
  frame = requestAnimationFrame(sweep);
}
function animate(on: boolean) {
  playing = on;
  play.setAttribute("aria-pressed", String(on));
  cancelAnimationFrame(frame);
  if (on && visible) frame = requestAnimationFrame(sweep);
}
new IntersectionObserver(([entry]) => {
  visible = entry.isIntersecting;
  animate(playing);
}).observe(compare);
play.addEventListener("click", () => animate(!playing));
reduced.addEventListener("change", () => animate(!reduced.matches));
slider.addEventListener("pointerdown", () => animate(false));
slider.addEventListener("input", () => {
  animate(false);
  phase = Math.asin((Number(slider.value) - 50) / 50);
  compare.style.setProperty("--split", slider.value + "%");
});

if (!reduced.matches && !(navigator as Navigator & { connection?: { saveData: boolean } }).connection?.saveData) {
  const tour = new IntersectionObserver(entries => {
    for (const entry of entries) {
      const video = entry.target as HTMLVideoElement;
      if (!entry.isIntersecting) video.pause();
      else if (!video.played.length) void video.play().catch(() => {});
    }
  }, { threshold: .35 });
  document.querySelectorAll("video").forEach(v => tour.observe(v));
}
