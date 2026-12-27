// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Orebit (Ghozian Islam Karami)
import type maplibregl from "maplibre-gl";
import { CONFIG, REGIONS } from "./config";
import { getLang, t } from "./i18n";
import { LITH_CLASSES } from "./lithology";
import type { NationalUnit } from "./search";
import type { LineKind } from "./section_model";
import { intervalName, periodName } from "./timescale";

export const esc = (v: unknown) =>
  String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export const safeColor = (v: unknown, fallback = "#D9DEE1") => {
  const s = String(v ?? "").trim();
  return /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(s) ? s : fallback;
};

const safeHttpUrl = (v: unknown): string | undefined =>
  typeof v === "string" && /^https?:\/\//i.test(v.trim()) ? v.trim() : undefined;

const fmtMa = (top?: number, base?: number) => {
  if (top === undefined && base === undefined) return "";
  const f = (n?: number) => (n === undefined || Number.isNaN(n) ? "?" : n.toLocaleString(getLang(), { maximumFractionDigits: 4 }));
  return `${f(top)}–${f(base)} ${t("ma")}`;
};

const num = (v: unknown) => (v === null || v === undefined || v === "" ? undefined : Number(v));

function row(label: string, value: string) {
  return value ? `<div class="row"><dt>${esc(label)}</dt><dd>${value}</dd></div>` : "";
}

function swatch(color: unknown) {
  return `<span class="swatch" style="background:${safeColor(color)}"></span>`;
}

function formatSheetSource(sheetRaw: unknown, regionRaw: unknown): string {
  const s = String(sheetRaw ?? "").trim();
  const reg = String(regionRaw ?? "").toLowerCase();
  const isEn = getLang() === "en";
  const regMapId: Record<string, string> = {
    babel: "Kompilasi Peta Geologi Lembar Bangka & Belitung (Skala 1:250.000)",
    sumatra: "Kompilasi Peta Geologi Bersistem Sumatra (Skala 1:250.000)",
    jawa: "Kompilasi Peta Geologi Bersistem Jawa & Madura (Skala 1:100.000–1:250.000)",
    balinusra: "Kompilasi Peta Geologi Bersistem Bali & Nusa Tenggara (Skala 1:250.000)",
    kalimantan: "Kompilasi Peta Geologi Bersistem Kalimantan (Skala 1:250.000)",
    sulawesi: "Kompilasi Peta Geologi Bersistem Sulawesi (Skala 1:250.000)",
    maluku: "Kompilasi Peta Geologi Bersistem Kepulauan Maluku (Skala 1:250.000)",
    papua: "Kompilasi Peta Geologi Bersistem Papua (Skala 1:250.000)",
  };
  const regMapEn: Record<string, string> = {
    babel: "Geological Map Compilation of Bangka & Belitung Sheets (1:250,000)",
    sumatra: "Systematic Geological Map Compilation of Sumatra (1:250,000)",
    jawa: "Systematic Geological Map Compilation of Java & Madura (1:100,000–1:250,000)",
    balinusra: "Systematic Geological Map Compilation of Bali & Nusa Tenggara (1:250,000)",
    kalimantan: "Systematic Geological Map Compilation of Kalimantan (1:250,000)",
    sulawesi: "Systematic Geological Map Compilation of Sulawesi (1:250,000)",
    maluku: "Systematic Geological Map Compilation of Maluku Islands (1:250,000)",
    papua: "Systematic Geological Map Compilation of Papua (1:250,000)",
  };
  if (!s || /Geology-|litoirian|layanan Geologi Litologi ESDM/i.test(s)) {
    return (isEn ? regMapEn[reg] : regMapId[reg]) || (isEn ? "Systematic Geological Map of Indonesia (1:250,000)" : "Peta Geologi Bersistem Indonesia (Skala 1:250.000)");
  }
  return s;
}

function unitScaleBadge(conf: string | undefined) {
  if (conf === "flagged") {
    return `<span class="conf-badge is-flagged">${esc(t("confBadgeFlagged"))}</span>`;
  }
  if (conf === "auto") return `<span class="conf-badge is-auto">${esc(t("confBadgeAuto"))}</span>`;
  return `<span class="conf-badge is-curated">${esc(t("confBadgeCurated"))}</span>`;
}

function stratPositionBar(top?: number, base?: number, color?: string) {
  if (top === undefined || base === undefined || Number.isNaN(top) || Number.isNaN(base)) return "";
  const maxMa = 600;
  const leftPct = Math.max(0, Math.min(100, (top / maxMa) * 100));
  const rightPct = Math.max(leftPct + 2, Math.min(100, (base / maxMa) * 100));
  const widthPct = Math.max(2, rightPct - leftPct);
  return `<div class="strat-bar" aria-hidden="true" title="0–600 Ma">
    <div class="strat-bar-fill" style="left:${leftPct.toFixed(1)}%;width:${widthPct.toFixed(1)}%;background:${safeColor(color, "#2E6A86")}"></div>
  </div>`;
}

function references(name: unknown) {
  const title = String(name || t("unnamed"));
  const q = encodeURIComponent(`${title} geology Indonesia`);
  const officialQ = encodeURIComponent(`"${title}" site:geologi.esdm.go.id OR site:psg.geologi.esdm.go.id`);
  return `<details class="detail-more">
    <summary data-reference-name="${esc(title)}">${esc(t("moreReferences"))}</summary>
    <p class="reference-caveat">${esc(t("referenceSearchNote"))}</p>
    <div class="reference-results" aria-live="polite"><p class="muted">${esc(t("referencesLoading"))}</p></div>
    <div class="reference-links">
      <a href="https://scholar.google.com/scholar?q=${q}" target="_blank" rel="noopener">${esc(t("searchScholar"))}<span aria-hidden="true">↗</span></a>
      <a href="https://www.google.com/search?q=${officialQ}" target="_blank" rel="noopener">${esc(t("searchOfficial"))}<span aria-hidden="true">↗</span></a>
    </div>
  </details>`;
}

const referenceCache = new Map<string, Promise<string>>();
function loadReferences(name: string): Promise<string> {
  const nameKey = name.trim().toLowerCase();
  const cacheKey = `${getLang()}:${nameKey}`;
  if (!referenceCache.has(cacheKey)) {
    const request = fetch(
      `https://api.crossref.org/works?query.title=${encodeURIComponent(name)}&query.bibliographic=${encodeURIComponent(`${name} geology Indonesia`)}&rows=12&select=title,author,published-print,published-online,DOI,URL`,
    )
      .then(async (response) => {
        if (!response.ok) throw new Error(`Crossref ${response.status}`);
        const works = (await response.json())?.message?.items ?? [];
        const nameWords = nameKey
          .split(/[^\p{L}\p{N}]+/u)
          .filter((word) => word.length > 2 && !["formation", "group", "member", "complex", "granite", "volcanics"].includes(word));
        const entries = works
          .map((work: Record<string, unknown>) => {
            const titles = Array.isArray(work.title) ? work.title : [];
            const title = String(titles[0] ?? "").trim();
            const normalizedTitle = title.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
            const titleWords = normalizedTitle.split(/[^\p{L}\p{N}]+/u);
            const hasUnitName = nameWords.length > 0 && nameWords.every((word) => titleWords.includes(word));
            const hasGeologyContext = /\b(geolog|formation|stratigraph|litholog|tecton|volcan|sediment|basin)\w*/i.test(title);
            if (!title || !hasUnitName || !hasGeologyContext) return "";
            const authors = Array.isArray(work.author) ? work.author : [];
            const firstAuthor = authors[0] as Record<string, unknown> | undefined;
            const authorName = firstAuthor ? [firstAuthor.given, firstAuthor.family].filter(Boolean).join(" ") : "";
            const date = (work["published-print"] ?? work["published-online"]) as Record<string, unknown> | undefined;
            const dateParts = date?.["date-parts"] as unknown[][] | undefined;
            const year = dateParts?.[0]?.[0] ? String(dateParts[0][0]) : "";
            const doi = typeof work.DOI === "string" ? work.DOI : "";
            const href = doi ? `https://doi.org/${encodeURIComponent(doi)}` : typeof work.URL === "string" ? work.URL : "";
            if (!href || !/^https:\/\//.test(href)) return "";
            return `<li><a href="${esc(href)}" target="_blank" rel="noopener">${esc(title)} <span aria-hidden="true">↗</span></a><span class="reference-meta">${esc([authorName, year].filter(Boolean).join(" · ") || "Crossref")}</span></li>`;
          })
          .filter(Boolean)
          .slice(0, 2);
        return entries.length
          ? `<ul>${entries.join("")}</ul><p class="reference-source">${esc(t("referencesCaveat"))} · <a href="https://www.crossref.org/" target="_blank" rel="noopener">Crossref</a></p>`
          : `<p class="muted">${esc(t("referencesEmpty"))}</p>`;
      })
      .catch(() => `<p class="muted">${esc(t("referencesError"))}</p>`);
    referenceCache.set(cacheKey, request);
  }
  return referenceCache.get(cacheKey)!;
}

function wireReferences() {
  document.querySelectorAll<HTMLDetailsElement>(".detail-more").forEach((details) => {
    details.addEventListener("toggle", () => {
      if (!details.open || details.dataset.loaded === "true") return;
      details.dataset.loaded = "true";
      const name = details.querySelector<HTMLElement>("summary")?.dataset.referenceName || "";
      const results = details.querySelector<HTMLElement>(".reference-results");
      if (results) void loadReferences(name).then((html) => { results.innerHTML = html; });
    });
  });
}

function nameKind(name: unknown) {
  return /\b(formasi|formation)\b/i.test(String(name ?? "")) ? t("formation") : t("geologicUnit");
}

type NearbyStructure = { type?: unknown; kind?: LineKind | null; certainty?: unknown; source?: string };
function structures(lines?: NearbyStructure[]) {
  const unique = new Map<string, NearbyStructure>();
  (lines ?? []).forEach((line) => {
    const key = [line.type, line.certainty, line.source].map(String).join("|");
    unique.set(key, line);
  });
  const content = [...unique.values()].slice(0, 4);
  const entries =
    lines === undefined
      ? `<p class="muted">${esc(t("structureTapHint"))}</p>`
      : content.length
        ? `<ul>${content
            .map(
              (line) =>
                `<li><strong>${esc(line.kind ? t(`lineKind_${line.kind}`) : line.type || t("mappedLine"))}</strong>${line.kind && line.type && getLang() === "id" && String(line.type).toLowerCase() !== t(`lineKind_${line.kind}`).toLowerCase() ? ` · ${esc(line.type)}` : ""}${line.certainty ? ` · ${esc(line.certainty)}` : ""}<span>${esc(line.source === "orebit" ? t("sourceOrebit") : t("sourceMacrostrat"))}</span></li>`,
            )
            .join("")}</ul>`
        : `<p class="muted">${esc(t("noNearbyStructure"))}</p>`;
  return `<section class="detail-structure"><h3>${esc(t("nearbyStructure"))}</h3>${entries}<p class="detail-caveat">${esc(t("structureCaveat"))}</p></section>`;
}

function renderOrebit(p: Record<string, unknown>, lines?: NearbyStructure[]) {
  const top = num(p.age_top_ma);
  const base = num(p.age_base_ma);
  const area = num(p.area_km2);
  const lith = LITH_CLASSES.find((c) => c.id === p.lith_class);
  const lithLabel = lith ? (getLang() === "id" ? lith.id_label : lith.en) : "";
  const ageText =
    [p.interval_base, p.interval_top].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).map((v) => intervalName(v, getLang())).join(" – ") ||
    periodName(base, getLang());
  const name = p.formation || p.name_orig || t("unnamed");
  const rawDescription = String(p.description ?? "");
  const description = rawDescription
    .replace(/^\[AUTO\](\[KONFLIK\])?\s*/i, "")
    .replace(/\s*—\s*umur sumber:.*$/i, "")
    .trim();
  const conf = typeof p.confidence === "string" ? p.confidence : "curated";
  const qualityWarning = /klabat/i.test(String(name))
    ? t("klabatWarning")
    : /kluet/i.test(String(name))
      ? t("kluetWarning")
      : "";
  const region = REGIONS.find((r) => r.id === String(p.region ?? "").toLowerCase());
  const formattedSheet = formatSheetSource(p.sheet_name, p.region);
  const srcUrl = safeHttpUrl(p.source_url) && !/MapServer/i.test(String(p.source_url))
    ? safeHttpUrl(p.source_url)
    : "https://geologi.esdm.go.id/geomap";
  return `
    <p class="detail-kicker">${esc(nameKind(name))}</p>
    <h2>${swatch(p.color_hex)}${esc(name)}</h2>
    ${p.symbol ? `<p class="symbol">${esc(t("unitSymbol"))}: <code>${esc(p.symbol)}</code></p>` : ""}
    <div class="detail-badges">${unitScaleBadge(conf)}</div>
    ${qualityWarning ? `<p class="detail-quality">${esc(qualityWarning)}</p>` : ""}
    <dl>
      ${row(t("age"), `${esc(ageText)}<br><span class="muted">${esc(fmtMa(top, base))}</span>${stratPositionBar(top, base, String(p.color_hex || ""))}`)}
      ${row(t("lith"), `${esc([lithLabel, p.lith_detail].filter(Boolean).join(" — ") || t("notInSource"))}${conf === "curated" ? "" : `<br><span class="muted">${esc(t("lithEstimate"))}</span>`}`)}
      ${area !== undefined && area > 0 ? row(t("areaLabel"), `${area.toLocaleString(getLang(), { maximumFractionDigits: 1 })} km²`) : ""}
      ${row(t("regionLabel"), esc(region ? (getLang() === "id" ? region.labelId : region.labelEn) : p.region))}
      ${p.unit_id !== p.symbol ? row(t("unitCode"), esc(p.unit_id)) : ""}
      ${description && description !== name ? row(t("description"), esc(description)) : ""}
      ${row(t("source"), `${esc(formattedSheet)}<br><span class="muted">Puslitbang Geologi (P3G) / Pusat Survei Geologi · Badan Geologi</span>${srcUrl ? `<br><a class="inline-src" href="${esc(srcUrl)}" target="_blank" rel="noopener">${esc(t("openSourceService"))}</a>` : ""}`)}
    </dl>
    ${structures(lines)}
    ${references(name)}`;
}

function renderMacrostrat(p: Record<string, unknown>, lines?: NearbyStructure[]) {
  const top = num(p.best_age_top);
  const base = num(p.best_age_bottom);
  const ageText = [p.b_int, p.t_int].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(" – ") || String(p.age ?? "");
  const name = p.strat_name || p.name || t("unnamed");
  return `
    <p class="detail-kicker">${esc(t("stratigraphicUnit"))} · ${esc(t("sourceMacrostrat"))}</p>
    <h2>${swatch(p.color)}${esc(name)}</h2>
    ${CONFIG.orebitTiles ? `<p class="detail-note">${esc(t("globalMapNote"))}</p>` : ""}
    <dl>
      ${row(t("age"), `${esc(ageText)}<br><span class="muted">${esc(fmtMa(top, base))}</span>${stratPositionBar(top, base, String(p.color || ""))}`)}
      ${row(t("lith"), esc(p.lith || t("notInSource")))}
      ${row(t("description"), esc(p.descrip))}
      <div class="row"><dt>${esc(t("source"))}</dt><dd id="msSource" class="muted">${esc(t("loadingSource"))}</dd></div>
    </dl>
    ${structures(lines)}
    ${references(name)}`;
}

interface SourceRef {
  html: string;
  url?: string;
}
const sourceCache = new Map<number, SourceRef>();
let currentToken = 0;

function setSourceButton(url?: string, label = t("openSource")) {
  const a = document.getElementById("detailSource") as HTMLAnchorElement;
  a.textContent = label;
  if (url && /^https?:\/\//.test(url)) {
    a.href = url;
    a.hidden = false;
  } else {
    a.removeAttribute("href");
    a.hidden = true;
  }
}

function setReportButton(unitName: string, unitId: string, symbol: string) {
  const reportLink = document.getElementById("detailReport") as HTMLAnchorElement | null;
  if (!reportLink) return;
  reportLink.textContent = t("reportIssue");
  const title = encodeURIComponent(`[Koreksi Unit] ${unitName} (${symbol || unitId})`);
  const body = encodeURIComponent(
    `Unit ID: ${unitId || "-"}\nSimbol: ${symbol || "-"}\nFormasi: ${unitName}\nURL Peta: ${location.href}\n\nCatatan koreksi geologi/umur/litologi:\n`,
  );
  reportLink.href = `${CONFIG.githubRepo}/issues/new?title=${title}&body=${body}`;
}

async function loadMacrostratSource(id: number, token: number) {
  if (!sourceCache.has(id)) {
    try {
      const res = await fetch(CONFIG.macrostratSourcesApi + id);
      const d = (await res.json())?.success?.data?.[0] ?? {};
      const ref = [d.authors, d.ref_year && `(${d.ref_year})`, d.ref_title].filter(Boolean).join(" ");
      const url = typeof d.url === "string" && /^https?:\/\//.test(d.url) ? d.url : "https://macrostrat.org/map/sources";
      const link = url ? `<br><a class="inline-src" href="${esc(url)}" target="_blank" rel="noopener">${esc(t("openSource"))}</a>` : "";
      sourceCache.set(id, { html: `${esc(ref || d.name || `Macrostrat source ${id}`)}<br><span class="muted">via Macrostrat</span>${link}`, url });
    } catch {
      sourceCache.set(id, { html: `Macrostrat source ${id}`, url: "https://macrostrat.org/map/sources" });
    }
  }
  if (token !== currentToken) return;
  const ref = sourceCache.get(id)!;
  const target = document.getElementById("msSource");
  if (target) {
    target.innerHTML = ref.html;
    target.classList.remove("muted");
  }
  setSourceButton(ref.url);
}

export function showDetail(f: maplibregl.MapGeoJSONFeature, nearbyLines?: NearbyStructure[]) {
  const token = ++currentToken;
  const panel = document.getElementById("detail")!;
  const body = document.getElementById("detailBody")!;
  const p = f.properties as Record<string, unknown>;
  const isOrebit = f.source === "orebit";
  body.innerHTML = isOrebit ? renderOrebit(p, nearbyLines) : renderMacrostrat(p, nearbyLines);
  wireReferences();
  panel.scrollTop = 0;
  setSourceButton(
    isOrebit && typeof p.source_url === "string" ? p.source_url : !isOrebit ? "https://macrostrat.org/map/sources" : undefined,
    isOrebit ? t("openSourceService") : t("openSource"),
  );
  const unitName = String(p.formation || p.strat_name || p.name_orig || p.name || t("unnamed"));
  setReportButton(unitName, String(p.unit_id || p.map_id || ""), String(p.symbol || ""));
  panel.hidden = false;
  if (!isOrebit && p.source_id !== undefined) void loadMacrostratSource(Number(p.source_id), token);
}

export function showIndexUnitDetail(u: NationalUnit) {
  ++currentToken;
  const panel = document.getElementById("detail")!;
  const body = document.getElementById("detailBody")!;
  const p: Record<string, unknown> = {
    unit_id: u.unit_id,
    symbol: u.symbol,
    formation: u.formation,
    region: u.region,
    lith_class: u.lith_class,
    lith_detail: u.lith_detail,
    age_top_ma: u.age_top_ma,
    age_base_ma: u.age_base_ma,
    interval_top: u.interval_top,
    interval_base: u.interval_base,
    color_hex: u.color_hex,
    confidence: u.confidence,
    area_km2: u.area_km2,
    sheet_name: u.sheet_name || `Katalog Nasional (${u.region.toUpperCase()})`,
    source_url: u.source_url || "https://geoportal.esdm.go.id/gis4/rest/services/BGS_PM/Geologi_Litologi/MapServer",
    description: u.description || "",
  };
  body.innerHTML = renderOrebit(p, undefined);
  wireReferences();
  panel.scrollTop = 0;
  setSourceButton(String(p.source_url), t("openSourceService"));
  setReportButton(u.formation, u.unit_id, u.symbol);
  panel.hidden = false;
}

export function hideDetail() {
  document.getElementById("detail")!.hidden = true;
}
