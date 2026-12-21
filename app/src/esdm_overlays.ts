// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Orebit (Ghozian Islam Karami)
import type maplibregl from "maplibre-gl";
import { esc } from "./detail";
import { getLang, t } from "./i18n";
import { styleReady } from "./layers";

export type EsdmOverlayId =
  | "wiup"
  | "wiup_hutan"
  | "wiup_ippkh"
  | "hutan"
  | "mineral"
  | "batubara"
  | "patahan"
  | "gunungapi";

export interface EsdmLegendEntry {
  color: string;
  outline?: string;
  labelId: string;
  labelEn: string;
}

export interface EsdmOverlayDef {
  id: EsdmOverlayId;
  serviceUrl: string;
  dot: string;
  nameId: string;
  nameEn: string;
  tagId: string;
  tagEn: string;
  sourceNameId: string;
  sourceNameEn: string;
  verifyUrl: string;
  verifyLabelId: string;
  verifyLabelEn: string;
  dynamicLayers?: unknown[];
  legend: EsdmLegendEntry[];
}

const FOREST_LEGEND: EsdmLegendEntry[] = [
  { color: "#c500ff", labelId: "Kawasan Konservasi", labelEn: "Conservation Forest" },
  { color: "#38a800", labelId: "Hutan Lindung", labelEn: "Protection Forest" },
  { color: "#ffff00", outline: "#b45309", labelId: "Hutan Produksi Tetap (HP)", labelEn: "Permanent Production Forest" },
  { color: "#aaff00", outline: "#4d7c0f", labelId: "Hutan Produksi Terbatas (HPT)", labelEn: "Limited Production Forest" },
  { color: "#ff73df", labelId: "Hutan Produksi Konversi (HPK)", labelEn: "Convertible Production Forest" },
  { color: "#ffffff", outline: "#64748b", labelId: "Areal Penggunaan Lain (APL)", labelEn: "Non-Forest Area (APL)" },
  { color: "#00c5ff", labelId: "Tubuh Air", labelEn: "Water Body" },
];

const WIUP_CLEAN_DYNAMIC = [
  {
    id: 0,
    source: { type: "mapLayer", mapLayerId: 0 },
    drawingInfo: {
      renderer: {
        type: "simple",
        symbol: {
          type: "esriSFS",
          style: "esriSFSSolid",
          color: [217, 119, 6, 90],
          outline: { type: "esriSLS", style: "esriSLSSolid", color: [146, 64, 14, 240], width: 1.6 },
        },
      },
      showLabels: true,
      labelingInfo: [
        {
          labelPlacement: "esriServerPolygonPlacementAlwaysHorizontal",
          labelExpression: '[badan_usah] CONCAT " " CONCAT [nama_usaha]',
          symbol: {
            type: "esriTS",
            color: [110, 38, 4, 255],
            haloColor: [255, 255, 255, 240],
            haloSize: 2,
            font: { family: "Arial", size: 9, weight: "bold" },
          },
          minScale: 450000,
          maxScale: 0,
        },
      ],
    },
  },
];

const WIUP_IPPKH_ONLY_DYNAMIC = [
  {
    id: 0,
    source: { type: "mapLayer", mapLayerId: 0 },
    definitionExpression: "join_count > 0",
    drawingInfo: {
      renderer: {
        type: "simple",
        symbol: {
          type: "esriSFS",
          style: "esriSFSSolid",
          color: [124, 58, 237, 92],
          outline: { type: "esriSLS", style: "esriSLSSolid", color: [91, 33, 182, 245], width: 1.7 },
        },
      },
      showLabels: true,
      labelingInfo: [
        {
          labelPlacement: "esriServerPolygonPlacementAlwaysHorizontal",
          labelExpression: '[badan_usah] CONCAT " " CONCAT [nama_usaha]',
          symbol: {
            type: "esriTS",
            color: [76, 29, 149, 255],
            haloColor: [255, 255, 255, 240],
            haloSize: 2,
            font: { family: "Arial", size: 9, weight: "bold" },
          },
          minScale: 450000,
          maxScale: 0,
        },
      ],
    },
  },
];

export const ESDM_OVERLAYS: EsdmOverlayDef[] = [
  {
    id: "wiup",
    serviceUrl: "https://geoportal.esdm.go.id/gis1/rest/services/Join_WIUP_vs_IPPKH/MapServer",
    dot: "#d97706",
    nameId: "WIUP Pertambangan",
    nameEn: "Mining Permits (WIUP)",
    tagId: "ESDM · 4.797 izin · label PT",
    tagEn: "ESDM · 4,797 permits · PT labels",
    sourceNameId: "Geoportal ESDM One Map (Ditjen Minerba)",
    sourceNameEn: "ESDM One Map Geoportal (Minerba)",
    verifyUrl: "https://modi.esdm.go.id/",
    verifyLabelId: "Verifikasi resmi di MODI ESDM ↗",
    verifyLabelEn: "Verify officially on MODI ESDM ↗",
    dynamicLayers: WIUP_CLEAN_DYNAMIC,
    legend: [
      { color: "rgba(217,119,6,0.45)", outline: "#92400e", labelId: "Batas WIUP / IUP (perbesar untuk label PT)", labelEn: "WIUP / IUP boundary (zoom in for company labels)" },
    ],
  },
  {
    id: "wiup_hutan",
    serviceUrl: "https://geoportal.esdm.go.id/gis1/rest/services/Overlay_WIUP_vs_Kawasan_Hutan/MapServer",
    dot: "#16a34a",
    nameId: "WIUP × Kawasan Hutan",
    nameEn: "WIUP × Forest Status",
    tagId: "ESDM · Mar 2026 · warna hutan",
    tagEn: "ESDM · Mar 2026 · forest colors",
    sourceNameId: "Geoportal ESDM (Overlay WIUP vs Kawasan Hutan, Mar 2026)",
    sourceNameEn: "ESDM Geoportal (WIUP × Forest Zones, Mar 2026)",
    verifyUrl: "https://modi.esdm.go.id/",
    verifyLabelId: "Verifikasi resmi di MODI ESDM ↗",
    verifyLabelEn: "Verify officially on MODI ESDM ↗",
    legend: FOREST_LEGEND,
  },
  {
    id: "wiup_ippkh",
    serviceUrl: "https://geoportal.esdm.go.id/gis1/rest/services/Join_WIUP_vs_IPPKH/MapServer",
    dot: "#7c3aed",
    nameId: "WIUP ber-IPPKH / PPKH",
    nameEn: "WIUP with Forest Permit (PPKH)",
    tagId: "ESDM/KLHK · 1.122 WIUP ber-PPKH",
    tagEn: "ESDM/KLHK · 1,122 with PPKH",
    sourceNameId: "Geoportal ESDM (Join WIUP vs IPPKH/PPKH, khusus ber-PPKH)",
    sourceNameEn: "ESDM Geoportal (WIUP intersecting PPKH/IPPKH only)",
    verifyUrl: "https://modi.esdm.go.id/",
    verifyLabelId: "Verifikasi di MODI & SIGAP KLHK ↗",
    verifyLabelEn: "Verify on MODI & KLHK SIGAP ↗",
    dynamicLayers: WIUP_IPPKH_ONLY_DYNAMIC,
    legend: [
      { color: "rgba(124,58,237,0.45)", outline: "#5b21b6", labelId: "WIUP yang beririsan SK IPPKH / PPKH (1.122 izin)", labelEn: "WIUP overlapping an active/recorded PPKH permit (1,122)" },
    ],
  },
  {
    id: "hutan",
    serviceUrl: "https://geoportal.esdm.go.id/gis1/rest/services/Kawasan_Hutan/MapServer",
    dot: "#15803d",
    nameId: "Kawasan Hutan",
    nameEn: "Forest Zones (KLHK)",
    tagId: "KLHK via Geoportal ESDM",
    tagEn: "KLHK via ESDM Geoportal",
    sourceNameId: "Kementerian LHK melalui Geoportal ESDM",
    sourceNameEn: "Ministry of Environment & Forestry via ESDM Geoportal",
    verifyUrl: "https://sigap.menlhk.go.id/",
    verifyLabelId: "Verifikasi resmi di SIGAP KLHK ↗",
    verifyLabelEn: "Verify officially on KLHK SIGAP ↗",
    legend: FOREST_LEGEND,
  },
  {
    id: "mineral",
    serviceUrl: "https://geoportal.esdm.go.id/gis4/rest/services/BGD_TU/Potensi_Sumber_Daya_dan_Cadangan_Mineral_Logam/MapServer",
    dot: "#dc2626",
    nameId: "Potensi Mineral Logam",
    nameEn: "Metal Mineral Resources",
    tagId: "PSDMBP Badan Geologi",
    tagEn: "PSDMBP Geological Agency",
    sourceNameId: "PSDMBP, Badan Geologi (tampilan referensi Geoportal ESDM)",
    sourceNameEn: "PSDMBP, Geological Agency (live view via ESDM Geoportal)",
    verifyUrl: "https://geoportal.esdm.go.id/",
    verifyLabelId: "Lihat resmi di Geoportal ESDM ↗",
    verifyLabelEn: "View officially on ESDM Geoportal ↗",
    legend: [
      { color: "#dc2626", labelId: "Titik keterdapatan mineral logam (klik titik untuk komoditas & tonase)", labelEn: "Metal mineral occurrence point (click point for commodity & tonnage)" },
    ],
  },
  {
    id: "batubara",
    serviceUrl: "https://geoportal.esdm.go.id/gis4/rest/services/BGD_TU/Potensi_Batubara/MapServer",
    dot: "#334155",
    nameId: "Potensi Batubara",
    nameEn: "Coal Resources",
    tagId: "Badan Geologi / ESDM",
    tagEn: "Geological Agency / ESDM",
    sourceNameId: "Badan Geologi / Kementerian ESDM",
    sourceNameEn: "Geological Agency / Ministry of ESDM",
    verifyUrl: "https://geoportal.esdm.go.id/",
    verifyLabelId: "Lihat resmi di Geoportal ESDM ↗",
    verifyLabelEn: "View officially on ESDM Geoportal ↗",
    legend: [
      { color: "#334155", labelId: "Titik sumber daya & cadangan batubara (klik titik untuk kalori & tonase)", labelEn: "Coal resource & reserve point (click point for calorie class & tonnage)" },
    ],
  },
  {
    id: "patahan",
    serviceUrl: "https://geoportal.esdm.go.id/gis4/rest/services/BGS_PM/Patahan_Aktif_Skala_Besar/MapServer",
    dot: "#be123c",
    nameId: "Patahan Aktif",
    nameEn: "Active Faults",
    tagId: "PSG Badan Geologi · 1:1M",
    tagEn: "PSG Geological Agency · 1:1M",
    sourceNameId: "Pusat Survei Geologi (PSG), Badan Geologi",
    sourceNameEn: "Center for Geological Survey (PSG), Geological Agency",
    verifyUrl: "https://geoportal.esdm.go.id/",
    verifyLabelId: "Lihat resmi di Geoportal ESDM ↗",
    verifyLabelEn: "View officially on ESDM Geoportal ↗",
    legend: [
      { color: "#ff0000", labelId: "Patahan Aktif", labelEn: "Active Fault" },
      { color: "#a87000", labelId: "Potensial Aktif", labelEn: "Potentially Active" },
      { color: "#111827", labelId: "Belum Teridentifikasi", labelEn: "Not Identified" },
    ],
  },
  {
    id: "gunungapi",
    serviceUrl: "https://geoportal.esdm.go.id/gis4/rest/services/BGV_GA/KRB_Gunung_Api_Area/MapServer",
    dot: "#ea580c",
    nameId: "KRB Gunung Api",
    nameEn: "Volcano Hazard Zones",
    tagId: "PVMBG Badan Geologi",
    tagEn: "PVMBG Geological Agency",
    sourceNameId: "PVMBG, Badan Geologi, Kementerian ESDM",
    sourceNameEn: "PVMBG, Geological Agency, Ministry of ESDM",
    verifyUrl: "https://magma.esdm.go.id/",
    verifyLabelId: "Pantau resmi di MAGMA PVMBG ↗",
    verifyLabelEn: "Official monitoring on MAGMA PVMBG ↗",
    legend: [
      { color: "#e23352", labelId: "KRB III (Sangat Rawan)", labelEn: "KRB III (High Hazard)" },
      { color: "#ff9cbe", outline: "#be185d", labelId: "KRB II (Rawan)", labelEn: "KRB II (Moderate Hazard)" },
      { color: "#ffff00", outline: "#b45309", labelId: "KRB I (Berpotensi)", labelEn: "KRB I (Low / Potential)" },
    ],
  },
];

export interface EsdmDetailRow {
  label: string;
  value: string;
  code?: boolean;
}

export interface EsdmOverlayHitItem {
  title: string;
  subtitle?: string;
  badge?: string;
  swatch?: string;
  rows: EsdmDetailRow[];
  note?: string;
}

export interface EsdmOverlayHitGroup {
  overlayId: EsdmOverlayId;
  overlayName: string;
  dot: string;
  sourceName: string;
  verifyUrl: string;
  verifyLabel: string;
  items: EsdmOverlayHitItem[];
  error?: boolean;
}

export interface MapViewContext {
  west: number;
  south: number;
  east: number;
  north: number;
  width: number;
  height: number;
}

const SRC_PREFIX = "esdm-src-";
const LYR_PREFIX = "esdm-lyr-";

export function buildOverlayTileUrl(def: EsdmOverlayDef): string {
  let url =
    `${def.serviceUrl}/export?bbox={bbox-epsg-3857}&bboxSR=3857&imageSR=3857` +
    `&size=512,512&transparent=true&format=png32&f=image`;
  if (def.dynamicLayers) {
    url += `&dynamicLayers=${encodeURIComponent(JSON.stringify(def.dynamicLayers))}`;
  }
  return url;
}

function firstOverlayAnchor(map: maplibregl.Map): string | undefined {
  for (const id of ["sat-labels", "wp-points", "transect-line"]) {
    if (map.getLayer(id)) return id;
  }
  return map.getStyle().layers?.find((l) => l.type === "symbol")?.id;
}

function cleanStr(raw: unknown): string {
  const s = String(raw ?? "").trim();
  if (!s || s === "Null" || s === "null" || s === "-" || s === "<Null>") return "";
  return s;
}

function formatEpochDate(raw: unknown): string {
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
    try {
      return new Date(raw).toISOString().slice(0, 10);
    } catch {
      return "";
    }
  }
  const s = cleanStr(raw);
  if (!s) return "";
  if (/^\d{10,13}$/.test(s)) {
    const n = Number(s);
    if (Number.isFinite(n) && n > 0) {
      try {
        return new Date(n).toISOString().slice(0, 10);
      } catch {
        return s;
      }
    }
  }
  return s;
}

function formatNum(raw: unknown, unit: string, maxFrac = 2): string {
  const n = typeof raw === "number" ? raw : Number(cleanStr(raw));
  if (!Number.isFinite(n) || n <= 0) return "";
  return `${n.toLocaleString(getLang(), { maximumFractionDigits: maxFrac })} ${unit}`.trim();
}

function forestSwatch(label: string): string {
  const low = label.toLowerCase();
  if (low.includes("konservasi")) return "#c500ff";
  if (low.includes("lindung")) return "#38a800";
  if (low.includes("terbatas")) return "#aaff00";
  if (low.includes("dikonversi") || low.includes("konversi")) return "#ff73df";
  if (low.includes("produksi")) return "#ffff00";
  if (low.includes("penggunaan lain") || low.includes("apl")) return "#ffffff";
  if (low.includes("air")) return "#00c5ff";
  return "#15803d";
}

function decodeKrbLevel(a: Record<string, unknown>): { label: string; swatch: string } {
  const lcode = cleanStr(a.lcode || a.LCODE);
  const indga = cleanStr(a.indga || a.INDGA);
  if (lcode === "0703" || lcode === "0603" || indga === "3") return { label: "KRB III", swatch: "#e23352" };
  if (lcode === "0702" || lcode === "0602" || indga === "2") return { label: "KRB II", swatch: "#ff9cbe" };
  if (lcode === "0701" || lcode === "0601" || indga === "1") return { label: "KRB I", swatch: "#ffff00" };
  return { label: "KRB", swatch: "#ea580c" };
}

function parseWiupAttributes(
  attrsList: Array<Record<string, unknown>>,
  opts: { isEn: boolean; requirePpkh?: boolean; showForest?: boolean },
): EsdmOverlayHitItem[] {
  const { isEn, requirePpkh = false, showForest = false } = opts;
  const seen = new Set<string>();
  const out: EsdmOverlayHitItem[] = [];
  for (const a of attrsList) {
    const badan = cleanStr(a.badan_usah);
    const usaha = cleanStr(a.nama_usaha);
    const company = [badan, usaha].filter(Boolean).join(" ").trim();
    const wiupCode = cleanStr(a.kode_wiup);
    const skNumber = cleanStr(a.sk_iup);
    const noPpkh = cleanStr(a.no_ppkh);
    const forestDesc = cleanStr(a.deskripsi);
    const joinCount = Number(a.join_count ?? 0);
    if (requirePpkh && !(joinCount > 0 || noPpkh)) continue;
    if (!company && !wiupCode) continue;
    const dedup = `${wiupCode}|${skNumber}|${noPpkh}|${showForest ? forestDesc : ""}`;
    if (seen.has(dedup)) continue;
    seen.add(dedup);

    const meta = [cleanStr(a.jenis_izin), cleanStr(a.kegiatan), cleanStr(a.komoditas)].filter(Boolean).join(" · ");
    const rows: EsdmDetailRow[] = [];
    if (skNumber) rows.push({ label: isEn ? "Permit SK" : "No. SK IUP", value: skNumber });
    if (wiupCode) rows.push({ label: isEn ? "WIUP Code" : "Kode WIUP", value: wiupCode, code: true });
    const areaHa = formatNum(a.luas_sk, "ha");
    if (areaHa) rows.push({ label: isEn ? "SK Area" : "Luas SK", value: areaHa });
    const validUntil = formatEpochDate(a.tgl_akhir);
    if (validUntil) rows.push({ label: isEn ? "Valid Until" : "Berlaku s/d", value: validUntil });
    if (showForest && forestDesc) {
      rows.push({ label: isEn ? "Forest Zone" : "Status Hutan", value: forestDesc });
    }
    const noskkws = cleanStr(a.noskkws);
    if (showForest && noskkws) {
      rows.push({ label: isEn ? "Forest SK" : "SK Kawasan Hutan", value: noskkws });
    }
    const region = [cleanStr(a.nama_kab), cleanStr(a.nama_prov)].filter(Boolean).join(", ");
    if (region) rows.push({ label: isEn ? "Location" : "Lokasi", value: region });
    const pejabat = cleanStr(a.pejabat);
    if (pejabat) rows.push({ label: isEn ? "Authority" : "Penerbit", value: pejabat });

    // IPPKH / PPKH details if present
    const hasPpkh = joinCount > 0 || Boolean(noPpkh);
    if (hasPpkh) {
      const namaPpkh = cleanStr(a.nama_ppkh);
      if (namaPpkh) rows.push({ label: isEn ? "PPKH Holder" : "Pemegang PPKH/IPPKH", value: namaPpkh });
      if (noPpkh) rows.push({ label: isEn ? "PPKH SK" : "No. SK PPKH/IPPKH", value: noPpkh });
      const luasPpkh = formatNum(a.luas_ppkh, "ha");
      if (luasPpkh) rows.push({ label: isEn ? "PPKH Area" : "Luas PPKH", value: luasPpkh });
      const ppkhStatus = [cleanStr(a.jenis_ppkh), cleanStr(a.status)].filter(Boolean).join(" · ");
      if (ppkhStatus) rows.push({ label: isEn ? "PPKH Status" : "Status PPKH", value: ppkhStatus });
      const ppkhEnd = formatEpochDate(a.tgl_berakh);
      if (ppkhEnd) rows.push({ label: isEn ? "PPKH Valid Until" : "PPKH s/d", value: ppkhEnd });
    }

    out.push({
      title: company || wiupCode,
      subtitle: meta || undefined,
      badge: hasPpkh ? "PPKH/IPPKH" : showForest && forestDesc ? forestDesc : undefined,
      swatch: showForest && forestDesc ? forestSwatch(forestDesc) : undefined,
      rows,
    });
  }
  return out;
}

async function fetchJson(url: string, signal?: AbortSignal): Promise<Record<string, unknown>> {
  const resp = await fetch(url, { signal });
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  return (await resp.json()) as Record<string, unknown>;
}

async function identifyArcGis(
  serviceUrl: string,
  lng: number,
  lat: number,
  view: MapViewContext,
  tolerance: number,
  signal?: AbortSignal,
): Promise<Array<Record<string, unknown>>> {
  const mapExtent = `${view.west},${view.south},${view.east},${view.north}`;
  const w = Math.max(256, Math.round(view.width || 800));
  const h = Math.max(256, Math.round(view.height || 600));
  const url =
    `${serviceUrl}/identify?geometry=${encodeURIComponent(`${lng},${lat}`)}` +
    `&geometryType=esriGeometryPoint&sr=4326&layers=all&tolerance=${tolerance}` +
    `&mapExtent=${encodeURIComponent(mapExtent)}` +
    `&imageDisplay=${w},${h},96&returnGeometry=false&f=json`;
  const data = await fetchJson(url, signal);
  const results = Array.isArray(data.results) ? data.results : [];
  return results
    .map((r) => (r && typeof r === "object" ? ((r as { attributes?: Record<string, unknown> }).attributes ?? {}) : {}))
    .filter((a) => Object.keys(a).length > 0);
}

async function queryPointLayer(
  serviceUrl: string,
  lng: number,
  lat: number,
  outFields: string,
  where: string | undefined,
  signal?: AbortSignal,
): Promise<Array<Record<string, unknown>>> {
  const whereParam = where ? `&where=${encodeURIComponent(where)}` : "";
  const url =
    `${serviceUrl}/0/query?geometry=${encodeURIComponent(`${lng},${lat}`)}` +
    `&geometryType=esriGeometryPoint&inSR=4326&spatialRel=esriSpatialRelIntersects` +
    `${whereParam}&outFields=${encodeURIComponent(outFields)}&returnGeometry=false&resultRecordCount=6&f=json`;
  const data = await fetchJson(url, signal);
  const feats = Array.isArray(data.features) ? data.features : [];
  return feats
    .map((f) => (f && typeof f === "object" ? ((f as { attributes?: Record<string, unknown> }).attributes ?? {}) : {}))
    .filter((a) => Object.keys(a).length > 0);
}

export async function querySingleOverlayAtPoint(
  def: EsdmOverlayDef,
  lng: number,
  lat: number,
  view: MapViewContext,
  signal?: AbortSignal,
): Promise<EsdmOverlayHitGroup> {
  const isEn = getLang() === "en";
  const base: Omit<EsdmOverlayHitGroup, "items"> = {
    overlayId: def.id,
    overlayName: isEn ? def.nameEn : def.nameId,
    dot: def.dot,
    sourceName: isEn ? def.sourceNameEn : def.sourceNameId,
    verifyUrl: def.verifyUrl,
    verifyLabel: isEn ? def.verifyLabelEn : def.verifyLabelId,
  };

  try {
    if (def.id === "wiup") {
      const fields = "nama_usaha,badan_usah,komoditas,kegiatan,jenis_izin,sk_iup,kode_wiup,luas_sk,nama_prov,nama_kab,pejabat,tgl_akhir,join_count,nama_ppkh,no_ppkh,luas_ppkh,jenis_ppkh,status,tgl_berakh";
      let attrs = await queryPointLayer(def.serviceUrl, lng, lat, fields, undefined, signal);
      let items = parseWiupAttributes(attrs, { isEn, requirePpkh: false, showForest: false });
      if (!items.length) {
        // Fallback to Mar 2026 WIUP×Hutan in case a newer permit is not yet in Join_WIUP_vs_IPPKH
        const mar2026 = ESDM_OVERLAYS.find((d) => d.id === "wiup_hutan")!;
        attrs = await queryPointLayer(
          mar2026.serviceUrl,
          lng,
          lat,
          "nama_usaha,badan_usah,komoditas,kegiatan,jenis_izin,sk_iup,kode_wiup,luas_sk,nama_prov,nama_kab,pejabat,tgl_akhir,deskripsi,noskkws",
          undefined,
          signal,
        );
        items = parseWiupAttributes(attrs, { isEn, requirePpkh: false, showForest: true });
      }
      return { ...base, items };
    }

    if (def.id === "wiup_hutan") {
      const fields = "nama_usaha,badan_usah,komoditas,kegiatan,jenis_izin,sk_iup,kode_wiup,luas_sk,nama_prov,nama_kab,pejabat,tgl_akhir,deskripsi,noskkws";
      const attrs = await queryPointLayer(def.serviceUrl, lng, lat, fields, undefined, signal);
      return { ...base, items: parseWiupAttributes(attrs, { isEn, requirePpkh: false, showForest: true }) };
    }

    if (def.id === "wiup_ippkh") {
      const fields = "nama_usaha,badan_usah,komoditas,kegiatan,jenis_izin,sk_iup,kode_wiup,luas_sk,nama_prov,nama_kab,pejabat,tgl_akhir,join_count,nama_ppkh,no_ppkh,luas_ppkh,jenis_ppkh,status,tgl_berakh";
      const attrs = await queryPointLayer(def.serviceUrl, lng, lat, fields, "join_count > 0", signal);
      return { ...base, items: parseWiupAttributes(attrs, { isEn, requirePpkh: true, showForest: false }) };
    }

    if (def.id === "hutan") {
      const attrs = await identifyArcGis(def.serviceUrl, lng, lat, view, 4, signal);
      const seen = new Set<string>();
      const items: EsdmOverlayHitItem[] = [];
      for (const a of attrs) {
        const desc = cleanStr(a.deskripsi || a.Deskripsi || a.fungsikws);
        const sk = cleanStr(a.noskkws);
        const key = `${desc}|${sk}`;
        if (!desc || seen.has(key)) continue;
        seen.add(key);
        const rows: EsdmDetailRow[] = [];
        if (sk) rows.push({ label: isEn ? "Decree SK" : "No. SK Kawasan", value: sk });
        const tgl = cleanStr(a.tglskkws);
        if (tgl) rows.push({ label: isEn ? "SK Date" : "Tanggal SK", value: tgl });
        const luas = formatNum(a.lskkws, "ha");
        if (luas) rows.push({ label: isEn ? "SK Area" : "Luas SK", value: luas });
        const remark = cleanStr(a.remark);
        if (remark) rows.push({ label: isEn ? "Note" : "Catatan", value: remark });
        items.push({ title: desc, swatch: forestSwatch(desc), rows });
      }
      return { ...base, items };
    }

    if (def.id === "mineral") {
      const attrs = await identifyArcGis(def.serviceUrl, lng, lat, view, 12, signal);
      const seen = new Set<string>();
      const items: EsdmOverlayHitItem[] = [];
      for (const a of attrs) {
        const title = cleanStr(a.namobj) || cleanStr(a.lokasilgm);
        const kom = cleanStr(a.jnskom);
        const key = `${title}|${kom}`;
        if (!title || seen.has(key)) continue;
        seen.add(key);
        const rows: EsdmDetailRow[] = [];
        const lokasi = cleanStr(a.lokasilgm);
        if (lokasi && lokasi !== title) rows.push({ label: isEn ? "Site" : "Lokasi", value: lokasi });
        const unsur = cleanStr(a.lbunsur);
        if (unsur) rows.push({ label: isEn ? "Element" : "Unsur", value: unsur });
        const kel = cleanStr(a.kellgm);
        if (kel) rows.push({ label: isEn ? "Group" : "Kelompok", value: kel });
        const stat = cleanStr(a.statdiklgm);
        if (stat) rows.push({ label: isEn ? "Exploration Stage" : "Status Penyelidikan", value: stat });
        const tonChecks: Array<[string, string, string]> = [
          ["bjhhip", "Bijih Hipotetik", "Hypothetical Ore"],
          ["bjhtrka", "Bijih Tereka", "Inferred Ore"],
          ["bjhtjuk", "Bijih Tertunjuk", "Indicated Ore"],
          ["bjhtkur", "Bijih Terukur", "Measured Ore"],
          ["bjhtkira", "Bijih Terkira", "Probable Reserve"],
          ["bjhtbkt", "Bijih Terbukti", "Proved Reserve"],
        ];
        for (const [field, idLbl, enLbl] of tonChecks) {
          const val = formatNum(a[field], "ton");
          if (val) rows.push({ label: isEn ? enLbl : idLbl, value: val });
        }
        items.push({
          title,
          subtitle: kom || undefined,
          rows,
          note: cleanStr(a.remark) || undefined,
        });
      }
      return { ...base, items };
    }

    if (def.id === "batubara") {
      const attrs = await identifyArcGis(def.serviceUrl, lng, lat, view, 12, signal);
      const seen = new Set<string>();
      const items: EsdmOverlayHitItem[] = [];
      for (const a of attrs) {
        const title = cleanStr(a.namobj);
        if (!title || seen.has(title)) continue;
        seen.add(title);
        const rows: EsdmDetailRow[] = [];
        const kelas = cleanStr(a.klsbb);
        if (kelas) rows.push({ label: isEn ? "Calorie Class" : "Kelas Kalori", value: kelas });
        const stat = cleanStr(a.statdikbb);
        if (stat) rows.push({ label: isEn ? "Stage" : "Status", value: stat });
        const inst = cleanStr(a.idinstansi);
        if (inst) rows.push({ label: isEn ? "Entity" : "Instansi", value: inst });
        const sd = formatNum(a.totsdbb, isEn ? "Mt" : "jt ton");
        if (sd) rows.push({ label: isEn ? "Total Resources" : "Total Sumber Daya", value: sd });
        const cad = formatNum(a.totcadbb, isEn ? "Mt" : "jt ton");
        if (cad) rows.push({ label: isEn ? "Total Reserves" : "Total Cadangan", value: cad });
        items.push({
          title,
          subtitle: [kelas, stat].filter(Boolean).join(" · ") || undefined,
          rows,
          note: cleanStr(a.remark) || undefined,
        });
      }
      return { ...base, items };
    }

    if (def.id === "patahan") {
      const attrs = await identifyArcGis(def.serviceUrl, lng, lat, view, 12, signal);
      const seen = new Set<string>();
      const items: EsdmOverlayHitItem[] = [];
      for (const a of attrs) {
        const title = cleanStr(a.namobj) || cleanStr(a.nama_patah);
        if (!title || seen.has(title)) continue;
        seen.add(title);
        const kls = cleanStr(a.klspthn);
        const rows: EsdmDetailRow[] = [];
        if (kls) rows.push({ label: isEn ? "Classification" : "Kelas Patahan", value: kls });
        const pjg = formatNum(a.pjgpthn, "km");
        if (pjg) rows.push({ label: isEn ? "Length" : "Panjang", value: pjg });
        const lok = cleanStr(a.lokasi);
        if (lok) rows.push({ label: isEn ? "Location" : "Lokasi", value: lok });
        const geo = cleanStr(a.geologi);
        if (geo) rows.push({ label: isEn ? "Geology" : "Geologi", value: geo });
        const eq = cleanStr(a.sjrhgempa);
        if (eq) rows.push({ label: isEn ? "Earthquake History" : "Sejarah Gempa", value: eq });
        items.push({
          title,
          subtitle: kls || undefined,
          swatch: kls.toLowerCase().includes("potensial") ? "#a87000" : kls.toLowerCase().includes("aktif") ? "#ff0000" : "#111827",
          rows,
        });
      }
      return { ...base, items };
    }

    if (def.id === "gunungapi") {
      const attrs = await identifyArcGis(def.serviceUrl, lng, lat, view, 6, signal);
      const seen = new Set<string>();
      const items: EsdmOverlayHitItem[] = [];
      for (const a of attrs) {
        const name = cleanStr(a.namobj);
        const krb = decodeKrbLevel(a);
        const key = `${name}|${krb.label}`;
        if (!name || seen.has(key)) continue;
        seen.add(key);
        const rows: EsdmDetailRow[] = [];
        rows.push({ label: isEn ? "Hazard Zone" : "Tingkat KRB", value: krb.label });
        const th = cleanStr(a.thterbit);
        if (th && th !== "0") rows.push({ label: isEn ? "Published" : "Tahun Terbit", value: th });
        items.push({
          title: isEn ? `Mt. ${name}` : `G. ${name}`,
          subtitle: krb.label,
          swatch: krb.swatch,
          rows,
          note: cleanStr(a.remark) || undefined,
        });
      }
      return { ...base, items };
    }

    return { ...base, items: [] };
  } catch (err) {
    if (signal?.aborted) throw err;
    return { ...base, items: [], error: true };
  }
}

export async function queryActiveEsdmOverlays(
  lng: number,
  lat: number,
  activeIds: EsdmOverlayId[],
  view: MapViewContext,
  signal?: AbortSignal,
): Promise<EsdmOverlayHitGroup[]> {
  const defs = activeIds
    .map((id) => ESDM_OVERLAYS.find((d) => d.id === id))
    .filter((d): d is EsdmOverlayDef => Boolean(d));
  return Promise.all(defs.map((def) => querySingleOverlayAtPoint(def, lng, lat, view, signal)));
}

export function renderEsdmResultsHtml(groups: EsdmOverlayHitGroup[]): string {
  const hitGroups = groups.filter((g) => g.items.length > 0);
  const errGroups = groups.filter((g) => g.error);
  const parts: string[] = [];

  for (const g of hitGroups) {
    const cards = g.items
      .map((item) => {
        const swatch = item.swatch
          ? `<span class="esdm-swatch" style="background:${esc(item.swatch)}" aria-hidden="true"></span>`
          : "";
        const badge = item.badge ? `<span class="esdm-pill">${esc(item.badge)}</span>` : "";
        const rows = item.rows
          .map(
            (r) =>
              `<div><span>${esc(r.label)}</span><strong>${r.code ? `<code>${esc(r.value)}</code>` : esc(r.value)}</strong></div>`,
          )
          .join("");
        const note = item.note ? `<p class="esdm-item-note">${esc(item.note)}</p>` : "";
        return `<div class="wiup-item">
          <div class="wiup-head">
            <div class="wiup-title-row">${swatch}<strong>${esc(item.title)}</strong>${badge}</div>
            ${item.subtitle ? `<span>${esc(item.subtitle)}</span>` : ""}
          </div>
          ${rows ? `<div class="wiup-grid">${rows}</div>` : ""}
          ${note}
        </div>`;
      })
      .join("");

    parts.push(
      `<section class="wiup-card" data-overlay="${esc(g.overlayId)}">
        <div class="wiup-card-top">
          <h3><span class="esdm-dot" style="background:${esc(g.dot)}" aria-hidden="true"></span>${esc(g.overlayName)}</h3>
        </div>
        ${cards}
        <p class="wiup-foot">
          <span>${esc(g.sourceName)}</span> ·
          <a href="${esc(g.verifyUrl)}" target="_blank" rel="noopener">${esc(g.verifyLabel)}</a>
        </p>
      </section>`,
    );
  }

  if (!hitGroups.length) {
    if (errGroups.length) {
      parts.push(
        `<section class="wiup-card wiup-card-muted">
          <h3>${esc(t("esdmInspectTitle"))}</h3>
          <p class="muted">${esc(t("esdmWiupErr"))}</p>
          <p class="wiup-foot"><a href="https://geoportal.esdm.go.id/" target="_blank" rel="noopener">${esc(t("esdmGeoportalLink"))}</a></p>
        </section>`,
      );
    } else {
      const names = groups.map((g) => g.overlayName).join(", ");
      parts.push(
        `<section class="wiup-card wiup-card-muted">
          <h3>${esc(t("esdmInspectTitle"))}</h3>
          <p class="muted">${esc(t("esdmOverlayNone"))} (${esc(names)}).</p>
        </section>`,
      );
    }
  } else if (errGroups.length) {
    const failed = errGroups.map((g) => g.overlayName).join(", ");
    parts.push(`<p class="esdm-partial-err">${esc(t("esdmPartialErr"))}: ${esc(failed)}</p>`);
  }

  return parts.join("");
}

export function renderActiveLegendHtml(activeIds: EsdmOverlayId[]): string {
  const isEn = getLang() === "en";
  const defs = activeIds
    .map((id) => ESDM_OVERLAYS.find((d) => d.id === id))
    .filter((d): d is EsdmOverlayDef => Boolean(d));
  if (!defs.length) return "";

  return defs
    .map((def) => {
      const items = def.legend
        .map((entry) => {
          const border = entry.outline ? `border-color:${entry.outline}` : "";
          return `<span class="esdm-leg-item"><i style="background:${entry.color};${border}" aria-hidden="true"></i>${esc(isEn ? entry.labelEn : entry.labelId)}</span>`;
        })
        .join("");
      return `<div class="esdm-leg-group">
        <div class="esdm-leg-title">${esc(isEn ? def.nameEn : def.nameId)}</div>
        <div class="esdm-leg-items">${items}</div>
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
          tiles: [buildOverlayTileUrl(def)],
          tileSize: 512,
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

  function renderLegends(containers: HTMLElement[]) {
    const html = renderActiveLegendHtml([...active]);
    for (const el of containers) {
      el.innerHTML = html;
      el.hidden = !html;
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
    isAnyActive: () => active.size > 0,
    renderCheckboxes,
    renderLegends,
  };
}
