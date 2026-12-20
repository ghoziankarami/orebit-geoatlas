// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Orebit (Ghozian Islam Karami)
import type maplibregl from "maplibre-gl";
import { esc } from "./detail";
import { getLang, t } from "./i18n";
import { styleReady } from "./layers";

export type EsdmOverlayId =
  | "wiup"
  | "wiup_ippkh"
  | "hutan"
  | "mineral"
  | "batubara"
  | "patahan"
  | "gunungapi";

export interface EsdmOverlayDef {
  id: EsdmOverlayId;
  serviceUrl: string;
  dot: string;
  nameId: string;
  nameEn: string;
  tagId: string;
  tagEn: string;
  queryable?: boolean;
}

export const ESDM_OVERLAYS: EsdmOverlayDef[] = [
  {
    id: "wiup",
    serviceUrl: "https://geoportal.esdm.go.id/gis1/rest/services/Overlay_WIUP_vs_Kawasan_Hutan/MapServer",
    dot: "#d97706",
    nameId: "WIUP Pertambangan",
    nameEn: "Mining Permits (WIUP)",
    tagId: "ESDM · Mar 2026",
    tagEn: "ESDM · Mar 2026",
    queryable: true,
  },
  {
    id: "wiup_ippkh",
    serviceUrl: "https://geoportal.esdm.go.id/gis1/rest/services/Join_WIUP_vs_IPPKH/MapServer",
    dot: "#b45309",
    nameId: "WIUP × IPPKH",
    nameEn: "WIUP × Forest Permit (IPPKH)",
    tagId: "ESDM · 4.797 izin",
    tagEn: "ESDM · 4,797 permits",
    queryable: true,
  },
  {
    id: "hutan",
    serviceUrl: "https://geoportal.esdm.go.id/gis1/rest/services/Kawasan_Hutan/MapServer",
    dot: "#15803d",
    nameId: "Kawasan Hutan",
    nameEn: "Forest Zones (KLHK)",
    tagId: "ESDM/KLHK",
    tagEn: "ESDM/KLHK",
  },
  {
    id: "mineral",
    serviceUrl: "https://geoportal.esdm.go.id/gis4/rest/services/BGD_TU/Potensi_Sumber_Daya_dan_Cadangan_Mineral_Logam/MapServer",
    dot: "#dc2626",
    nameId: "Potensi Mineral Logam",
    nameEn: "Metal Mineral Resources",
    tagId: "Badan Geologi",
    tagEn: "Geological Agency",
  },
  {
    id: "batubara",
    serviceUrl: "https://geoportal.esdm.go.id/gis4/rest/services/BGD_TU/Potensi_Batubara/MapServer",
    dot: "#334155",
    nameId: "Potensi Batubara",
    nameEn: "Coal Resources",
    tagId: "Badan Geologi",
    tagEn: "Geological Agency",
  },
  {
    id: "patahan",
    serviceUrl: "https://geoportal.esdm.go.id/gis4/rest/services/BGS_PM/Patahan_Aktif_Skala_Kecil/MapServer",
    dot: "#be123c",
    nameId: "Patahan Aktif",
    nameEn: "Active Faults",
    tagId: "Badan Geologi",
    tagEn: "Geological Agency",
  },
  {
    id: "gunungapi",
    serviceUrl: "https://geoportal.esdm.go.id/gis4/rest/services/BGV_GA/KRB_Gunung_Api_Area/MapServer",
    dot: "#ea580c",
    nameId: "KRB Gunung Api",
    nameEn: "Volcano Hazard Zones",
    tagId: "PVMBG",
    tagEn: "PVMBG",
  },
];

export interface WiupFeature {
  company: string;
  commodity: string;
  stage: string;
  permitType: string;
  skNumber: string;
  wiupCode: string;
  areaHa: string;
  region: string;
  forestStatus: string;
  validUntil: string;
}

const SRC_PREFIX = "esdm-src-";
const LYR_PREFIX = "esdm-lyr-";

function tileTemplate(serviceUrl: string): string {
  return `${serviceUrl}/export?bbox={bbox-epsg-3857}&bboxSR=3857&imageSR=3857&size=256,256&transparent=true&format=png32&f=image`;
}

function firstOverlayAnchor(map: maplibregl.Map): string | undefined {
  for (const id of ["sat-labels", "wp-points", "transect-line"]) {
    if (map.getLayer(id)) return id;
  }
  return map.getStyle().layers?.find((l) => l.type === "symbol")?.id;
}

function formatEpochDate(raw: unknown): string {
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw <= 0) return "";
  try {
    return new Date(raw).toISOString().slice(0, 10);
  } catch {
    return "";
  }
}

export async function queryWiupAtPoint(lng: number, lat: number, signal?: AbortSignal): Promise<WiupFeature[]> {
  const url =
    `https://geoportal.esdm.go.id/gis1/rest/services/Overlay_WIUP_vs_Kawasan_Hutan/MapServer/0/query` +
    `?geometry=${encodeURIComponent(`${lng},${lat}`)}` +
    `&geometryType=esriGeometryPoint&inSR=4326&spatialRel=esriSpatialRelIntersects` +
    `&outFields=nama_usaha,badan_usah,komoditas,kegiatan,jenis_izin,sk_iup,kode_wiup,luas_sk,nama_prov,nama_kab,fungsikws,deskripsi,tgl_akhir` +
    `&returnGeometry=false&resultRecordCount=5&f=json`;
  const resp = await fetch(url, { signal });
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  const data = (await resp.json()) as { features?: Array<{ attributes?: Record<string, unknown> }> };
  const seen = new Set<string>();
  const out: WiupFeature[] = [];
  for (const feat of data.features ?? []) {
    const a = feat.attributes ?? {};
    const badan = String(a.badan_usah ?? "").trim();
    const usaha = String(a.nama_usaha ?? "").trim();
    const company = [badan, usaha].filter(Boolean).join(" ").trim();
    const wiupCode = String(a.kode_wiup ?? "").trim();
    const skNumber = String(a.sk_iup ?? "").trim();
    const dedup = `${wiupCode}|${skNumber}|${company}`;
    if (!company && !wiupCode) continue;
    if (seen.has(dedup)) continue;
    seen.add(dedup);
    const luasNum = typeof a.luas_sk === "number" && Number.isFinite(a.luas_sk) ? a.luas_sk : Number(a.luas_sk);
    const areaHa = Number.isFinite(luasNum) && luasNum > 0
      ? `${luasNum.toLocaleString(getLang(), { maximumFractionDigits: 2 })} ha`
      : "";
    out.push({
      company: company || "—",
      commodity: String(a.komoditas ?? "").trim(),
      stage: String(a.kegiatan ?? "").trim(),
      permitType: String(a.jenis_izin ?? "").trim(),
      skNumber,
      wiupCode,
      areaHa,
      region: [a.nama_kab, a.nama_prov].map((v) => String(v ?? "").trim()).filter(Boolean).join(", "),
      forestStatus: String(a.deskripsi || a.fungsikws || "").trim(),
      validUntil: formatEpochDate(a.tgl_akhir),
    });
  }
  return out;
}

export function renderWiupCardsHtml(items: WiupFeature[]): string {
  if (!items.length) {
    return `<p class="muted">${esc(t("esdmWiupNone"))}</p>`;
  }
  const isEn = getLang() === "en";
  return items
    .map((w) => {
      const meta = [w.permitType, w.stage, w.commodity].filter(Boolean).join(" · ");
      const rows = [
        w.skNumber ? `<div><span>${esc(isEn ? "Permit SK" : "No. SK IUP")}</span><strong>${esc(w.skNumber)}</strong></div>` : "",
        w.wiupCode ? `<div><span>${esc(isEn ? "WIUP Code" : "Kode WIUP")}</span><strong><code>${esc(w.wiupCode)}</code></strong></div>` : "",
        w.areaHa ? `<div><span>${esc(isEn ? "SK Area" : "Luas SK")}</span><strong>${esc(w.areaHa)}</strong></div>` : "",
        w.forestStatus ? `<div><span>${esc(isEn ? "Forest Zone" : "Status Hutan")}</span><strong>${esc(w.forestStatus)}</strong></div>` : "",
        w.validUntil ? `<div><span>${esc(isEn ? "Valid Until" : "Berlaku s/d")}</span><strong>${esc(w.validUntil)}</strong></div>` : "",
        w.region ? `<div><span>${esc(isEn ? "Location" : "Lokasi")}</span><strong>${esc(w.region)}</strong></div>` : "",
      ].filter(Boolean).join("");
      return `<div class="wiup-item">
        <div class="wiup-head"><strong>${esc(w.company)}</strong>${meta ? `<span>${esc(meta)}</span>` : ""}</div>
        <div class="wiup-grid">${rows}</div>
      </div>`;
    })
    .join("");
}

export function createEsdmOverlays(map: maplibregl.Map, onChange: () => void) {
  const active = new Set<EsdmOverlayId>();
  let opacity = 0.78;

  function applyLayer(def: EsdmOverlayDef) {
    if (!styleReady(map)) return;
    const srcId = SRC_PREFIX + def.id;
    const lyrId = LYR_PREFIX + def.id;
    const on = active.has(def.id);
    if (on) {
      if (!map.getSource(srcId)) {
        map.addSource(srcId, {
          type: "raster",
          tiles: [tileTemplate(def.serviceUrl)],
          tileSize: 256,
          attribution: '© <a href="https://geoportal.esdm.go.id/" target="_blank" rel="noopener">Geoportal ESDM</a>',
        });
      }
      if (!map.getLayer(lyrId)) {
        map.addLayer(
          {
            id: lyrId,
            type: "raster",
            source: srcId,
            paint: { "raster-opacity": opacity, "raster-fade-duration": 150 },
          },
          firstOverlayAnchor(map),
        );
      } else {
        map.setLayoutProperty(lyrId, "visibility", "visible");
        map.setPaintProperty(lyrId, "raster-opacity", opacity);
      }
    } else if (map.getLayer(lyrId)) {
      map.setLayoutProperty(lyrId, "visibility", "none");
    }
  }

  function refresh() {
    for (const def of ESDM_OVERLAYS) applyLayer(def);
  }

  function toggle(id: EsdmOverlayId, force?: boolean): boolean {
    const next = force !== undefined ? force : !active.has(id);
    if (next) active.add(id);
    else active.delete(id);
    const def = ESDM_OVERLAYS.find((d) => d.id === id);
    if (def) applyLayer(def);
    onChange();
    return next;
  }

  function setOpacity(pct: number) {
    opacity = Math.max(0.1, Math.min(1, pct / 100));
    if (!styleReady(map)) return;
    for (const id of active) {
      const lyrId = LYR_PREFIX + id;
      if (map.getLayer(lyrId)) map.setPaintProperty(lyrId, "raster-opacity", opacity);
    }
  }

  function clearAll() {
    for (const id of [...active]) {
      active.delete(id);
      const def = ESDM_OVERLAYS.find((d) => d.id === id);
      if (def) applyLayer(def);
    }
    onChange();
  }

  function isWiupActive(): boolean {
    return active.has("wiup") || active.has("wiup_ippkh");
  }

  function renderCheckboxes(containers: HTMLElement[]) {
    const isEn = getLang() === "en";
    for (const el of containers) {
      el.innerHTML = ESDM_OVERLAYS.map((d) => {
        const checked = active.has(d.id);
        const name = isEn ? d.nameEn : d.nameId;
        const tag = isEn ? d.tagEn : d.tagId;
        return `<label class="esdm-item${checked ? " is-on" : ""}">
          <input type="checkbox" data-esdm="${d.id}" ${checked ? "checked" : ""} />
          <span class="esdm-dot" style="background:${d.dot}" aria-hidden="true"></span>
          <span class="esdm-meta"><b>${esc(name)}</b><small>${esc(tag)}</small></span>
        </label>`;
      }).join("");
      el.querySelectorAll<HTMLInputElement>("input[data-esdm]").forEach((cb) => {
        cb.addEventListener("change", () => {
          toggle(cb.dataset.esdm as EsdmOverlayId, cb.checked);
        });
      });
    }
  }

  return {
    toggle,
    clearAll,
    refresh,
    setOpacity,
    getOpacity: () => Math.round(opacity * 100),
    activeIds: () => [...active],
    count: () => active.size,
    isActive: (id: EsdmOverlayId) => active.has(id),
    isWiupActive,
    renderCheckboxes,
  };
}
