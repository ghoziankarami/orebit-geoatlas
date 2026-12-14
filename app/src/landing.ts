// SPDX-License-Identifier: GPL-3.0-only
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
