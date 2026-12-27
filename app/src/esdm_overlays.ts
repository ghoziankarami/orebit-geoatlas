// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Orebit (Ghozian Islam Karami)
import type maplibregl from "maplibre-gl";
import { esc } from "./detail";
import { getLang, t } from "./i18n";
import { styleReady } from "./layers";
import type { NationalUnit } from "./search";
import { loadSession, saveSession } from "./session";

export type EsdmOverlayId =
  | "wiup"
  | "wiup_hutan"
  | "wiup_ippkh"
  | "ppkh"
  | "hutan"
  | "karst"
  | "mineral"
  | "nonlogam"
  | "batubara"
  | "panasbumi"
  | "patahan"
  | "gunungapi"
  | "gempa"
  | "cekungan"
  | "wk_migas"
  | "wkp"
  | "fm_batubara"
  | "gerakan_tanah"
  | "tsunami"
  | "geologi_ga"
  | "cat"
  | "tanah_lunak"
  | "lempung";

type EsdmGroupId = "izin" | "sumberdaya" | "bahaya" | "regional" | "teknik";

/** Urutan grup di panel; urutan layer di dalam grup mengikuti ESDM_OVERLAYS. */
const ESDM_GROUPS: Array<{ id: EsdmGroupId; nameId: string; nameEn: string }> = [
  { id: "izin", nameId: "Izin & kawasan", nameEn: "Permits & zones" },
  { id: "sumberdaya", nameId: "Sumber daya", nameEn: "Resources" },
  { id: "bahaya", nameId: "Bahaya geologi", nameEn: "Geological hazards" },
  { id: "regional", nameId: "Geologi regional", nameEn: "Regional geology" },
  { id: "teknik", nameId: "Air tanah & geologi teknik", nameEn: "Groundwater & engineering geology" },
];

export interface EsdmLegendEntry {
  color: string;
  outline?: string;
  labelId: string;
  labelEn: string;
}

export interface EsdmOverlayDef {
  id: EsdmOverlayId;
  group: EsdmGroupId;
  serviceUrl: string;
  /** URL MapServer khusus tile bila sumber gambar berbeda dari layanan query/identify (mis. Planologi Kehutanan 2026). */
  tileServiceUrl?: string;
  /** False bila layanan tile hanya mendukung Map (tanpa Query/returnCountOnly). */
  supportsQuery?: boolean;
  dot: string;
  nameId: string;
  nameEn: string;
  tagId: string;
  tagEn: string;
  sourceNameId: string;
  sourceNameEn: string;
  snapshotId: string;
  snapshotEn: string;
  verifyUrl: string;
  verifyLabelId: string;
  verifyLabelEn: string;
  dynamicLayers?: unknown[];
  /** Zoom terkecil yang diminta ke server; di bawahnya ESDM butuh puluhan detik per tile. */
  minZoom?: number;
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

const ppkhLayer = (id: number, mapLayerId: number, fill: number[], line: number[], where?: string) => ({
  id,
  source: { type: "mapLayer", mapLayerId },
  ...(where ? { definitionExpression: where } : {}),
  drawingInfo: {
    renderer: {
      type: "simple",
      symbol: {
        type: "esriSFS",
        style: "esriSFSSolid",
        color: [...fill, 90],
        outline: { type: "esriSLS", style: "esriSLSSolid", color: [...line, 240], width: 1.6 },
      },
    },
  },
});

const PPKH_DYNAMIC = [
  ppkhLayer(0, 1, [37, 99, 235], [30, 64, 175], "JENIS_PPKH LIKE '%Tambang%' AND JENIS_PPKH NOT LIKE '%Non%'"),
  ppkhLayer(1, 1, [100, 116, 139], [51, 65, 85], "JENIS_PPKH LIKE '%Non%'"),
  ppkhLayer(2, 2, [6, 182, 212], [14, 116, 144]),
];

/** Satu warna untuk semua poligon, dipakai bila simbol server terlalu ramai untuk dijelaskan di legenda. */
const flatDynamic = (fill: number[], line: number[], width: number) => [
  {
    id: 0,
    source: { type: "mapLayer", mapLayerId: 0 },
    drawingInfo: {
      renderer: {
        type: "simple",
        symbol: {
          type: "esriSFS",
          style: "esriSFSSolid",
          color: fill,
          outline: { type: "esriSLS", style: "esriSLSSolid", color: line, width },
        },
      },
    },
  },
];

const GEOPORTAL_VERIFY = {
  verifyUrl: "https://geoportal.esdm.go.id/",
  verifyLabelId: "Lihat resmi di Geoportal ESDM ↗",
  verifyLabelEn: "View officially on ESDM Geoportal ↗",
};

export const ESDM_OVERLAYS: EsdmOverlayDef[] = [
  {
    id: "wiup",
    group: "izin",
    serviceUrl: "https://geoportal.esdm.go.id/gis1/rest/services/Join_WIUP_vs_IPPKH/MapServer",
    dot: "#d97706",
    nameId: "WIUP (semua izin tambang)",
    nameEn: "WIUP (all mining permits)",
    tagId: "Batas semua IUP, satu warna · ESDM, Sep 2025",
    tagEn: "Every permit boundary, one color · ESDM, Sep 2025",
    sourceNameId: "Geoportal ESDM (publik, snapshot Sep 2025 · bukan sync live MODI)",
    sourceNameEn: "ESDM Geoportal (public, Sep 2025 snapshot · not live MODI sync)",
    snapshotId: "Sep 2025",
    snapshotEn: "Sep 2025",
    verifyUrl: "https://modi.esdm.go.id/",
    verifyLabelId: "Cek status live di MODI ESDM ↗",
    verifyLabelEn: "Check live status on MODI ESDM ↗",
    dynamicLayers: WIUP_CLEAN_DYNAMIC,
    legend: [
      { color: "rgba(217,119,6,0.45)", outline: "#92400e", labelId: "Batas WIUP / IUP — snapshot Sep 2025 (perbesar untuk label PT)", labelEn: "WIUP / IUP boundary — Sep 2025 snapshot (zoom in for PT labels)" },
    ],
  },
  {
    id: "wiup_hutan",
    group: "izin",
    serviceUrl: "https://geoportal.esdm.go.id/gis1/rest/services/Overlay_WIUP_vs_Kawasan_Hutan/MapServer",
    dot: "#16a34a",
    nameId: "WIUP menurut fungsi hutan",
    nameEn: "WIUP by forest function",
    tagId: "WIUP diwarnai HL/HP/HPT/APL di dalamnya · ESDM, Mar 2026",
    tagEn: "Permits colored by the forest zone inside · ESDM, Mar 2026",
    sourceNameId: "Geoportal ESDM (publik, snapshot Mar 2026 · bukan sync live MODI)",
    sourceNameEn: "ESDM Geoportal (public, Mar 2026 snapshot · not live MODI sync)",
    snapshotId: "Mar 2026",
    snapshotEn: "Mar 2026",
    verifyUrl: "https://modi.esdm.go.id/",
    verifyLabelId: "Cek status live di MODI ESDM ↗",
    verifyLabelEn: "Check live status on MODI ESDM ↗",
    legend: FOREST_LEGEND,
  },
  {
    id: "wiup_ippkh",
    group: "izin",
    serviceUrl: "https://geoportal.esdm.go.id/gis1/rest/services/Join_WIUP_vs_IPPKH/MapServer",
    dot: "#7c3aed",
    nameId: "WIUP yang beririsan PPKH",
    nameEn: "WIUP overlapping a PPKH",
    tagId: "1.122 WIUP; yang digambar batas WIUP, bukan areal PPKH · Sep 2025",
    tagEn: "1,122 permits; shows the WIUP boundary, not the PPKH area · Sep 2025",
    sourceNameId: "Geoportal ESDM (publik, Join WIUP×IPPKH snapshot Sep 2025)",
    sourceNameEn: "ESDM Geoportal (public, WIUP×IPPKH Sep 2025 snapshot)",
    snapshotId: "Sep 2025",
    snapshotEn: "Sep 2025",
    verifyUrl: "https://modi.esdm.go.id/",
    verifyLabelId: "Cek status live di MODI & SIGAP KLHK ↗",
    verifyLabelEn: "Check live status on MODI & KLHK SIGAP ↗",
    dynamicLayers: WIUP_IPPKH_ONLY_DYNAMIC,
    legend: [
      { color: "rgba(124,58,237,0.45)", outline: "#5b21b6", labelId: "Batas WIUP yang menyentuh SK PPKH/IPPKH (1.122 izin · snapshot Sep 2025)", labelEn: "WIUP boundary touching a PPKH permit (1,122 · Sep 2025 snapshot)" },
    ],
  },
  {
    id: "ppkh",
    group: "izin",
    serviceUrl: "https://geoportal.esdm.go.id/gis1/rest/services/Izin_Pinjam_Pakai_Kawasan_Hutan/MapServer",
    tileServiceUrl: "https://geoportal.planologi.kehutanan.go.id/server/rest/services/Peta_Interaktif_2026/PPKH_AR_50K_012026/MapServer",
    supportsQuery: false,
    dot: "#2563eb",
    nameId: "Areal PPKH (izin pakai hutan)",
    nameEn: "PPKH areas (forest-use permits)",
    tagId: "Batas izin PPKH/IPPKH, tambang & non-tambang · Planologi Kehutanan, Jan 2026",
    tagEn: "PPKH/IPPKH permit boundaries, mining & non-mining · Ministry of Forestry, Jan 2026",
    sourceNameId: "Ditjen Planologi Kehutanan (Peta Interaktif Jan 2026 · atribut klik via Geoportal ESDM)",
    sourceNameEn: "DG Forestry Planning (Interactive Map Jan 2026 · click attributes via ESDM Geoportal)",
    snapshotId: "Jan 2026",
    snapshotEn: "Jan 2026",
    verifyUrl: "https://sigap.kehutanan.go.id/",
    verifyLabelId: "Verifikasi resmi di SIGAP Kehutanan ↗",
    verifyLabelEn: "Verify officially on SIGAP Forestry ↗",
    dynamicLayers: PPKH_DYNAMIC,
    legend: [
      { color: "rgba(37,99,235,0.45)", outline: "#1e40af", labelId: "PPKH operasi produksi: tambang", labelEn: "Operation permit: mining" },
      { color: "rgba(100,116,139,0.45)", outline: "#334155", labelId: "PPKH non-tambang (jalan, listrik, dll.)", labelEn: "Non-mining permit (roads, power, etc.)" },
      { color: "rgba(6,182,212,0.45)", outline: "#0e7490", labelId: "PPKH eksplorasi", labelEn: "Exploration permit" },
    ],
  },
  {
    id: "hutan",
    group: "izin",
    serviceUrl: "https://geoportal.esdm.go.id/gis1/rest/services/Kawasan_Hutan/MapServer",
    tileServiceUrl: "https://geoportal.planologi.kehutanan.go.id/server/rest/services/Peta_Interaktif_2026/KWSHUTAN_AR_250K/MapServer",
    supportsQuery: false,
    dot: "#15803d",
    nameId: "Kawasan hutan",
    nameEn: "Forest zones",
    tagId: "Fungsi hutan seluruh wilayah, tanpa batas izin · Planologi Kehutanan, Jun 2026",
    tagEn: "Forest function everywhere, no permit boundary · Ministry of Forestry, Jun 2026",
    sourceNameId: "Ditjen Planologi Kehutanan (Peta Interaktif 1:250.000, Jun 2026)",
    sourceNameEn: "DG Forestry Planning (1:250,000 Interactive Map, Jun 2026)",
    snapshotId: "Jun 2026",
    snapshotEn: "Jun 2026",
    verifyUrl: "https://sigap.kehutanan.go.id/",
    verifyLabelId: "Verifikasi resmi di SIGAP Kehutanan ↗",
    verifyLabelEn: "Verify officially on SIGAP Forestry ↗",
    legend: FOREST_LEGEND,
  },
  {
    id: "karst",
    group: "izin",
    serviceUrl: "https://geoportal.esdm.go.id/gis4/rest/services/BGE_GL/Kawasan_Bentang_Alam_Karst/MapServer",
    dot: "#0070ff",
    nameId: "Karst & batugamping (KBAK)",
    nameEn: "Karst & limestone (KBAK)",
    tagId: "KBAK ketetapan menteri = kelas 4; kelas 1 baru sebaran batugamping · PATGTL, Mei 2018",
    tagEn: "Decreed karst zones = class 4; class 1 is limestone extent only · PATGTL, May 2018",
    sourceNameId: "PATGTL, Badan Geologi (Geoportal ESDM · status Mei 2018)",
    sourceNameEn: "PATGTL, Geological Agency (ESDM Geoportal · status May 2018)",
    snapshotId: "Mei 2018",
    snapshotEn: "May 2018",
    ...GEOPORTAL_VERIFY,
    legend: [
      { color: "#004da8", labelId: "4 · KBAK ditetapkan Kepmen ESDM", labelEn: "4 · Designated by ministerial decree" },
      { color: "#005ce6", labelId: "3 · Terverifikasi", labelEn: "3 · Verified" },
      { color: "#0070ff", labelId: "2 · Sudah diselidiki", labelEn: "2 · Investigated" },
      { color: "#73b2ff", labelId: "1 · Sebaran batugamping (bukan KBAK)", labelEn: "1 · Limestone extent (not a KBAK)" },
    ],
  },
  {
    id: "mineral",
    group: "sumberdaya",
    serviceUrl: "https://geoportal.esdm.go.id/gis4/rest/services/BGD_TU/Potensi_Sumber_Daya_dan_Cadangan_Mineral_Logam/MapServer",
    dot: "#dc2626",
    nameId: "Mineral logam",
    nameEn: "Metallic minerals",
    tagId: "Titik keterdapatan & sumber daya · PSDMBP, Jun 2026",
    tagEn: "Occurrence & resource points · PSDMBP, Jun 2026",
    sourceNameId: "PSDMBP, Badan Geologi (publik Geoportal ESDM · Jun 2026)",
    sourceNameEn: "PSDMBP, Geological Agency (ESDM Geoportal · Jun 2026)",
    snapshotId: "Jun 2026",
    snapshotEn: "Jun 2026",
    verifyUrl: "https://geoportal.esdm.go.id/",
    verifyLabelId: "Lihat resmi di Geoportal ESDM ↗",
    verifyLabelEn: "View officially on ESDM Geoportal ↗",
    legend: [
      { color: "#dc2626", labelId: "Titik keterdapatan mineral logam (klik titik untuk komoditas & tonase)", labelEn: "Metal mineral occurrence point (click point for commodity & tonnage)" },
    ],
  },
  {
    id: "nonlogam",
    group: "sumberdaya",
    serviceUrl: "https://geoportal.esdm.go.id/gis4/rest/services/BGD_TU/Potensi_Mineral_Bukan_Logam_dan_Batuan/MapServer",
    dot: "#a16207",
    nameId: "Mineral bukan logam & batuan",
    nameEn: "Non-metallic minerals & rocks",
    tagId: "Batugamping, kaolin, pasir kuarsa, andesit, dll. · PSDMBP, Mei 2018",
    tagEn: "Limestone, kaolin, silica sand, andesite, etc. · PSDMBP, May 2018",
    sourceNameId: "PSDMBP, Badan Geologi (Geoportal ESDM · data PKSP Mei 2018)",
    sourceNameEn: "PSDMBP, Geological Agency (ESDM Geoportal · PKSP data May 2018)",
    snapshotId: "Mei 2018",
    snapshotEn: "May 2018",
    ...GEOPORTAL_VERIFY,
    legend: [
      { color: "#a16207", labelId: "Titik keterdapatan; simbol berbeda per komoditas (klik titik untuk jenis & tonase)", labelEn: "Occurrence point; symbol varies by commodity (click for type & tonnage)" },
    ],
  },
  {
    id: "batubara",
    group: "sumberdaya",
    serviceUrl: "https://geoportal.esdm.go.id/gis4/rest/services/BGD_TU/Potensi_Batubara/MapServer",
    dot: "#334155",
    nameId: "Batubara",
    nameEn: "Coal",
    tagId: "Titik sumber daya & cadangan · Badan Geologi, Jun 2026",
    tagEn: "Resource & reserve points · Geological Agency, Jun 2026",
    sourceNameId: "Badan Geologi / Kementerian ESDM (update Jun 2026)",
    sourceNameEn: "Geological Agency / Ministry of ESDM (updated Jun 2026)",
    snapshotId: "Jun 2026",
    snapshotEn: "Jun 2026",
    verifyUrl: "https://geoportal.esdm.go.id/",
    verifyLabelId: "Lihat resmi di Geoportal ESDM ↗",
    verifyLabelEn: "View officially on ESDM Geoportal ↗",
    legend: [
      { color: "#334155", labelId: "Titik sumber daya & cadangan batubara (klik titik untuk kalori & tonase)", labelEn: "Coal resource & reserve point (click point for calorie class & tonnage)" },
    ],
  },
  {
    id: "panasbumi",
    group: "sumberdaya",
    serviceUrl: "https://geoportal.esdm.go.id/gis4/rest/services/BGD_TU/Potensi_Sumber_Daya_dan_Cadangan_Panas_Bumi/MapServer",
    dot: "#e60000",
    nameId: "Panas bumi",
    nameEn: "Geothermal",
    tagId: "369 lokasi, suhu & potensi MWe · PSDMBP, Des 2020",
    tagEn: "369 sites, temperature & MWe potential · PSDMBP, Dec 2020",
    sourceNameId: "PSDMBP, Badan Geologi (Geoportal ESDM · status Des 2020)",
    sourceNameEn: "PSDMBP, Geological Agency (ESDM Geoportal · status Dec 2020)",
    snapshotId: "Des 2020",
    snapshotEn: "Dec 2020",
    ...GEOPORTAL_VERIFY,
    legend: [
      { color: "#e60000", labelId: "Terpasang", labelEn: "Installed" },
      { color: "#ff7f7f", labelId: "Siap dikembangkan", labelEn: "Ready to develop" },
      { color: "#ffff00", outline: "#b45309", labelId: "Survei rinci", labelEn: "Detailed survey" },
      { color: "#aaff00", outline: "#4d7c0f", labelId: "Survei pendahuluan", labelEn: "Preliminary survey" },
      { color: "#38a800", labelId: "Survei pendahuluan awal", labelEn: "Early reconnaissance" },
    ],
  },
  {
    id: "patahan",
    group: "bahaya",
    serviceUrl: "https://geoportal.esdm.go.id/gis4/rest/services/BGS_PM/Patahan_Aktif_Skala_Besar/MapServer",
    dot: "#be123c",
    nameId: "Patahan aktif",
    nameEn: "Active faults",
    tagId: "Garis sesar skala 1:1 juta · PSG, Apr 2026",
    tagEn: "Fault lines at 1:1M scale · PSG, Apr 2026",
    sourceNameId: "Pusat Survei Geologi (PSG), Badan Geologi (1:1M · Apr 2026)",
    sourceNameEn: "Center for Geological Survey (PSG), Geological Agency (1:1M · Apr 2026)",
    snapshotId: "Apr 2026",
    snapshotEn: "Apr 2026",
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
    group: "bahaya",
    serviceUrl: "https://geoportal.esdm.go.id/gis4/rest/services/BGV_GA/KRB_Gunung_Api_Area/MapServer",
    dot: "#ea580c",
    nameId: "Rawan bencana gunung api (KRB)",
    nameEn: "Volcanic hazard zones (KRB)",
    tagId: "KRB I–III per gunung api · PVMBG, Mar 2026",
    tagEn: "KRB I–III per volcano · PVMBG, Mar 2026",
    sourceNameId: "PVMBG, Badan Geologi (PKSP · update portal Mar 2026)",
    sourceNameEn: "PVMBG, Geological Agency (PKSP · portal update Mar 2026)",
    snapshotId: "Mar 2026",
    snapshotEn: "Mar 2026",
    verifyUrl: "https://magma.esdm.go.id/",
    verifyLabelId: "Pantau resmi di MAGMA PVMBG ↗",
    verifyLabelEn: "Official monitoring on MAGMA PVMBG ↗",
    legend: [
      { color: "#e23352", labelId: "KRB III (Sangat Rawan)", labelEn: "KRB III (High Hazard)" },
      { color: "#ff9cbe", outline: "#be185d", labelId: "KRB II (Rawan)", labelEn: "KRB II (Moderate Hazard)" },
      { color: "#ffff00", outline: "#b45309", labelId: "KRB I (Berpotensi)", labelEn: "KRB I (Low / Potential)" },
    ],
  },
  {
    id: "gempa",
    group: "bahaya",
    serviceUrl: "https://geoportal.esdm.go.id/gis4/rest/services/BGV_GT/KRB_Gempa_Bumi/MapServer",
    dot: "#f59e0b",
    nameId: "Rawan gempa bumi (KRB)",
    nameEn: "Earthquake hazard zones (KRB)",
    tagId: "Tingkat goncangan menurut skala MMI · PVMBG",
    tagEn: "Shaking level on the MMI scale · PVMBG",
    sourceNameId: "PVMBG, Badan Geologi (Geoportal ESDM · tanggal data tidak dicantumkan sumber)",
    sourceNameEn: "PVMBG, Geological Agency (ESDM Geoportal · data date not stated by source)",
    snapshotId: "tanggal tidak dicantumkan sumber",
    snapshotEn: "date not stated by source",
    ...GEOPORTAL_VERIFY,
    legend: [
      { color: "#febebe", outline: "#be185d", labelId: "Tinggi", labelEn: "High" },
      { color: "#ffff00", outline: "#b45309", labelId: "Menengah", labelEn: "Moderate" },
      { color: "#aaff01", outline: "#4d7c0f", labelId: "Rendah", labelEn: "Low" },
      { color: "#97dbf2", outline: "#0e7490", labelId: "Sangat rendah", labelEn: "Very low" },
    ],
  },
  {
    id: "cekungan",
    group: "regional",
    serviceUrl: "https://geoportal.esdm.go.id/gis4/rest/services/BGS_MG/Cekungan_Sedimen/MapServer",
    dot: "#267300",
    nameId: "Cekungan sedimen",
    nameEn: "Sedimentary basins",
    tagId: "128 cekungan menurut status eksplorasi migas · PSG, Agu 2020",
    tagEn: "128 basins by petroleum exploration status · PSG, Aug 2020",
    sourceNameId: "Pusat Survei Geologi (PSG), Badan Geologi (Geoportal ESDM · status Agu 2020)",
    sourceNameEn: "Center for Geological Survey (PSG), Geological Agency (ESDM Geoportal · status Aug 2020)",
    snapshotId: "Agu 2020",
    snapshotEn: "Aug 2020",
    ...GEOPORTAL_VERIFY,
    legend: [
      { color: "#ff0000", labelId: "Berproduksi", labelEn: "Producing" },
      { color: "#005ce6", labelId: "Ada penemuan", labelEn: "Discovery" },
      { color: "#267300", labelId: "Prospek: sistem migas terbukti", labelEn: "Prospect: proven petroleum system" },
      { color: "#a3ff73", outline: "#4d7c0f", labelId: "Prospek: indikasi sistem migas", labelEn: "Prospect: indicated petroleum system" },
      { color: "#ffaa00", labelId: "Belum dieksplorasi, data tersedia", labelEn: "Unexplored, data available" },
      { color: "#e6e600", outline: "#a16207", labelId: "Belum dieksplorasi, data terbatas", labelEn: "Unexplored, limited data" },
    ],
  },
  {
    id: "wk_migas",
    group: "izin",
    serviceUrl: "https://geoportal.esdm.go.id/gis3/rest/services/DMEW/Wilayah_Kerja_Migas_Konvensional/MapServer",
    dot: "#73b2ff",
    nameId: "Wilayah kerja migas",
    nameEn: "Oil & gas working areas",
    tagId: "Blok migas konvensional + operator · Ditjen Migas",
    tagEn: "Conventional blocks + operator · DG Oil & Gas",
    sourceNameId: "Ditjen Migas, Kementerian ESDM (Geoportal ESDM · tanggal data tidak dicantumkan sumber)",
    sourceNameEn: "DG Oil & Gas, Ministry of ESDM (ESDM Geoportal · data date not stated by source)",
    snapshotId: "tanggal tidak dicantumkan sumber",
    snapshotEn: "date not stated by source",
    ...GEOPORTAL_VERIFY,
    legend: [
      { color: "#ffd37f", outline: "#b45309", labelId: "Eksplorasi", labelEn: "Exploration" },
      { color: "#73b2ff", outline: "#1d4ed8", labelId: "Produksi", labelEn: "Production" },
      { color: "#ff7f7f", outline: "#b91c1c", labelId: "Pengembangan", labelEn: "Development" },
    ],
  },
  {
    id: "wkp",
    group: "izin",
    serviceUrl: "https://geoportal.esdm.go.id/gis5/rest/services/Wilayah_Kerja_Panas_Bumi/MapServer",
    dot: "#22c55e",
    nameId: "Wilayah kerja panas bumi (WKP)",
    nameEn: "Geothermal working areas (WKP)",
    tagId: "63 WKP menurut status penetapan · EBTKE, Jul 2020",
    tagEn: "63 WKP by designation status · EBTKE, Jul 2020",
    sourceNameId: "Direktorat Panas Bumi, Kementerian ESDM (Geoportal ESDM · status Jul 2020)",
    sourceNameEn: "Directorate of Geothermal, Ministry of ESDM (ESDM Geoportal · status Jul 2020)",
    snapshotId: "Jul 2020",
    snapshotEn: "Jul 2020",
    ...GEOPORTAL_VERIFY,
    legend: [
      { color: "rgba(85,255,0,0.3)", outline: "#38a800", labelId: "Ditetapkan", labelEn: "Designated" },
      { color: "rgba(0,92,230,0.3)", outline: "#005ce6", labelId: "Ditetapkan, perubahan", labelEn: "Designated, amended" },
      { color: "#ffffff", outline: "#ffaa00", labelId: "Eksisting", labelEn: "Existing" },
    ],
  },
  {
    id: "fm_batubara",
    group: "sumberdaya",
    serviceUrl: "https://geoportal.esdm.go.id/gis4/rest/services/BGD_TU/Formasi_Pembawa_Batubara/MapServer",
    dot: "#925421",
    nameId: "Formasi pembawa batubara",
    nameEn: "Coal-bearing formations",
    tagId: "Sebaran formasi + nama dan umurnya · PSDMBP",
    tagEn: "Formation extent with name and age · PSDMBP",
    sourceNameId: "PSDMBP, Badan Geologi (Geoportal ESDM · tanggal data tidak dicantumkan sumber)",
    sourceNameEn: "PSDMBP, Geological Agency (ESDM Geoportal · data date not stated by source)",
    snapshotId: "tanggal tidak dicantumkan sumber",
    snapshotEn: "date not stated by source",
    ...GEOPORTAL_VERIFY,
    dynamicLayers: flatDynamic([146, 84, 33, 150], [69, 26, 3, 200], 0.4),
    legend: [
      { color: "rgba(146,84,33,0.6)", outline: "#451a03", labelId: "Formasi pembawa batubara", labelEn: "Coal-bearing formation" },
    ],
  },
  {
    id: "gerakan_tanah",
    group: "bahaya",
    serviceUrl: "https://geoportal.esdm.go.id/gis4/rest/services/BGV_GT/Prakiraan_Gerakan_Tanah_Bulanan/MapServer",
    dot: "#d946ef",
    nameId: "Prakiraan gerakan tanah (longsor)",
    nameEn: "Landslide forecast",
    tagId: "Prakiraan bulanan · tampil mulai zoom 7 · PVMBG",
    tagEn: "Monthly forecast · shown from zoom 7 · PVMBG",
    sourceNameId: "PVMBG, Badan Geologi (prakiraan bulanan · bulan berlaku tertulis di Geoportal ESDM)",
    sourceNameEn: "PVMBG, Geological Agency (monthly forecast · valid month stated on ESDM Geoportal)",
    snapshotId: "bulanan, Sep 2026 saat diperiksa",
    snapshotEn: "monthly, Sep 2026 when checked",
    ...GEOPORTAL_VERIFY,
    minZoom: 7,
    legend: [
      { color: "#ff00ff", labelId: "Tinggi", labelEn: "High" },
      { color: "#ffff00", outline: "#b45309", labelId: "Menengah", labelEn: "Moderate" },
      { color: "#00ff00", outline: "#15803d", labelId: "Rendah", labelEn: "Low" },
      { color: "#0070ff", labelId: "Danau", labelEn: "Lake" },
    ],
  },
  {
    id: "tsunami",
    group: "bahaya",
    serviceUrl: "https://geoportal.esdm.go.id/gis4/rest/services/BGV_GT/KRB_Tsunami/MapServer",
    dot: "#0ea5e9",
    nameId: "Rawan tsunami (KRB)",
    nameEn: "Tsunami hazard zones (KRB)",
    tagId: "Hanya sebagian pesisir di 12 provinsi · PVMBG, 2018",
    tagEn: "Partial coast coverage in 12 provinces · PVMBG, 2018",
    sourceNameId: "PVMBG, Badan Geologi (PKSP 2018 · belum semua pesisir dipetakan)",
    sourceNameEn: "PVMBG, Geological Agency (PKSP 2018 · not every coast is mapped)",
    snapshotId: "2018",
    snapshotEn: "2018",
    ...GEOPORTAL_VERIFY,
    legend: [
      { color: "#ffbebe", outline: "#be185d", labelId: "Tinggi", labelEn: "High" },
      { color: "#ffff00", outline: "#b45309", labelId: "Menengah", labelEn: "Moderate" },
      { color: "#aaff00", outline: "#4d7c0f", labelId: "Rendah", labelEn: "Low" },
    ],
  },
  {
    id: "geologi_ga",
    group: "regional",
    serviceUrl: "https://geoportal.esdm.go.id/gis4/rest/services/BGV_GA/Geologi_Gunung_Api/MapServer",
    dot: "#e60000",
    nameId: "Geologi gunung api",
    nameEn: "Volcano geology",
    tagId: "15 gunung api, dengan pemerian batuan · PVMBG",
    tagEn: "15 volcanoes with rock descriptions · PVMBG",
    sourceNameId: "PVMBG, Badan Geologi (peta geologi gunung api · tahun terbit per gunung ada di rincian)",
    sourceNameEn: "PVMBG, Geological Agency (volcano geological maps · publication year shown per volcano)",
    snapshotId: "tahun berbeda per gunung api",
    snapshotEn: "year differs per volcano",
    ...GEOPORTAL_VERIFY,
    legend: [
      { color: "#e60000", labelId: "Lava", labelEn: "Lava" },
      { color: "#98e600", outline: "#4d7c0f", labelId: "Aliran piroklastik", labelEn: "Pyroclastic flow" },
      { color: "#e6e600", outline: "#a16207", labelId: "Jatuhan piroklastik", labelEn: "Pyroclastic fall" },
      { color: "#a87000", labelId: "Lahar", labelEn: "Lahar" },
      { color: "#005ce6", labelId: "Aluvial", labelEn: "Alluvial" },
      { color: "#ffaa00", labelId: "Vulkanik tua", labelEn: "Older volcanics" },
      { color: "#ffebbe", outline: "#a16207", labelId: "Produk lain", labelEn: "Other products" },
      { color: "#ffffff", outline: "#64748b", labelId: "Belum terdefinisi", labelEn: "Undefined" },
    ],
  },
  {
    id: "cat",
    group: "teknik",
    serviceUrl: "https://geoportal.esdm.go.id/gis4/rest/services/BGE_AT/Cekungan_Air_Tanah/MapServer",
    dot: "#0ea5e9",
    nameId: "Cekungan air tanah (CAT)",
    nameEn: "Groundwater basins (CAT)",
    tagId: "420 cekungan + debit Q1/Q2 · tampil mulai zoom 5 · PATGTL",
    tagEn: "420 basins with Q1/Q2 flow · shown from zoom 5 · PATGTL",
    sourceNameId: "PATGTL, Badan Geologi (skala 1:250.000 · Feb 2026)",
    sourceNameEn: "PATGTL, Geological Agency (1:250,000 scale · Feb 2026)",
    snapshotId: "Feb 2026",
    snapshotEn: "Feb 2026",
    ...GEOPORTAL_VERIFY,
    minZoom: 5,
    dynamicLayers: flatDynamic([14, 165, 233, 90], [3, 105, 161, 235], 1.1),
    legend: [
      { color: "rgba(14,165,233,0.35)", outline: "#0369a1", labelId: "Batas cekungan air tanah", labelEn: "Groundwater basin boundary" },
    ],
  },
  {
    id: "tanah_lunak",
    group: "teknik",
    serviceUrl: "https://geoportal.esdm.go.id/gis4/rest/services/BGE_GT/Sebaran_Tanah_Lunak_Indonesia/MapServer",
    dot: "#a3ff73",
    nameId: "Tanah lunak dan gambut",
    nameEn: "Soft soil and peat",
    tagId: "Lempung/lanau lunak dan gambut · PATGTL",
    tagEn: "Soft clay/silt and peat · PATGTL",
    sourceNameId: "PATGTL, Badan Geologi (Geoportal ESDM · tanggal data tidak dicantumkan sumber)",
    sourceNameEn: "PATGTL, Geological Agency (ESDM Geoportal · data date not stated by source)",
    snapshotId: "tanggal tidak dicantumkan sumber",
    snapshotEn: "date not stated by source",
    ...GEOPORTAL_VERIFY,
    legend: [
      { color: "#a3ff73", outline: "#4d7c0f", labelId: "Tanah berbutir halus (lempung dan lanau)", labelEn: "Fine-grained soil (clay and silt)" },
      { color: "#52803a", labelId: "Gambut (arsiran)", labelEn: "Peat (hatched)" },
    ],
  },
  {
    id: "lempung",
    group: "teknik",
    serviceUrl: "https://geoportal.esdm.go.id/gis4/rest/services/BGE_GT/Sebaran_Batu_Lempung_Bermasalah/MapServer",
    dot: "#fcb3f6",
    nameId: "Batulempung bermasalah",
    nameEn: "Problematic claystone",
    tagId: "Batulempung yang perlu diwaspadai untuk fondasi dan lereng · PATGTL",
    tagEn: "Claystone to watch for foundations and slopes · PATGTL",
    sourceNameId: "PATGTL, Badan Geologi (Geoportal ESDM · tanggal data tidak dicantumkan sumber)",
    sourceNameEn: "PATGTL, Geological Agency (ESDM Geoportal · data date not stated by source)",
    snapshotId: "tanggal tidak dicantumkan sumber",
    snapshotEn: "date not stated by source",
    ...GEOPORTAL_VERIFY,
    legend: [
      { color: "#fcb3f6", outline: "#86198f", labelId: "Batulempung bermasalah", labelEn: "Problematic claystone" },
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
  warnBadge?: string;
  swatch?: string;
  rows: EsdmDetailRow[];
  note?: string;
  kodeWiup?: string;
}

export type EsdmSearchKind = "wiup" | "mineral" | "batubara" | "patahan" | "gunungapi";

export interface EsdmSearchResult {
  kind: EsdmSearchKind;
  title: string;
  meta: string;
  kodeWiup?: string;
  objectId?: number;
  lng?: number;
  lat?: number;
  attrs: Record<string, unknown>;
}

export interface EsdmFocusGeoJson {
  type: "FeatureCollection";
  features: Array<{
    type: "Feature";
    properties: Record<string, unknown>;
    geometry: { type: "Polygon"; coordinates: number[][][] };
  }>;
}

export interface WiupDossier {
  wiupItem: EsdmOverlayHitItem;
  bbox?: [number, number, number, number];
  polygon?: EsdmFocusGeoJson;
  forestZones: Array<{ label: string; swatch: string; sk?: string }>;
  minerals: Array<{ name: string; commodity: string; stage: string; note?: string }>;
  coals: Array<{ name: string; calorie: string; resources?: string; reserves?: string }>;
  faults: Array<{ name: string; cls: string; lengthKm?: string }>;
  volcanoes: Array<{ name: string; level: string; swatch: string }>;
  geologyUnits: NationalUnit[];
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

export function buildOverlayTileUrl(def: EsdmOverlayDef, retryNonce = 0): string {
  const base = def.tileServiceUrl ?? def.serviceUrl;
  let url =
    `${base}/export?bbox={bbox-epsg-3857}&bboxSR=3857&imageSR=3857` +
    `&size=512,512&transparent=true&format=png32&f=image`;
  if (def.dynamicLayers) {
    url += `&dynamicLayers=${encodeURIComponent(JSON.stringify(def.dynamicLayers))}`;
  }
  if (retryNonce > 0) {
    url += `&_r=${retryNonce}`;
  }
  return url;
}

export type OverlayStatusKind = "idle" | "loading" | "error" | "zoom" | "empty";

export interface OverlayStatusSnapshot {
  kind: OverlayStatusKind;
  done: number;
  total: number;
  failed: number;
  minZoom?: number;
}

export function formatOverlayStatusHtml(id: EsdmOverlayId, st: OverlayStatusSnapshot): string {
  if (st.kind === "zoom" && st.minZoom) {
    return `<span class="esdm-st esdm-st-info">${esc(t("esdmStatusZoom").replace("{z}", String(st.minZoom)))}</span>`;
  }
  if (st.kind === "error") {
    return `<span class="esdm-st esdm-st-err">${esc(t("esdmStatusError"))}</span><button type="button" class="esdm-retry-btn" data-esdm-retry="${id}">${esc(t("esdmRetry"))}</button>`;
  }
  if (st.kind === "loading") {
    const label =
      st.total > 0
        ? t("esdmStatusLoadingCount").replace("{done}", String(st.done)).replace("{total}", String(st.total))
        : t("esdmStatusLoading");
    return `<span class="esdm-st esdm-st-load">${esc(label)}</span>`;
  }
  if (st.kind === "empty") {
    return `<span class="esdm-st esdm-st-empty">${esc(t("esdmStatusEmpty"))}</span>`;
  }
  return "";
}

/** Layer terbawah yang harus tetap di atas overlay: label peta, layer impor, lintasan, GPS, waypoint. */
function firstOverlayAnchor(map: maplibregl.Map): string | undefined {
  const above = ["sat-labels", "user-import-fill", "transect-line", "gps-acc", "wp-pts"];
  return map.getStyle().layers?.find((l) => l.type === "symbol" || above.includes(l.id))?.id;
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
    const expiredInSnapshot =
      typeof a.tgl_akhir === "number" && Number.isFinite(a.tgl_akhir) && a.tgl_akhir > 0 && a.tgl_akhir < Date.now();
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
      warnBadge: expiredInSnapshot
        ? isEn ? "SK date passed · check MODI" : "Masa SK lewat · cek MODI"
        : undefined,
      swatch: showForest && forestDesc ? forestSwatch(forestDesc) : undefined,
      rows,
      kodeWiup: wiupCode || undefined,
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

/** ArcGIS identify menulis tanggal sebagai M/D/YYYY; tampilkan ISO supaya tidak terbaca terbalik. */
function isoDate(raw: unknown): string {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(cleanStr(raw));
  return m ? `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}` : formatEpochDate(raw);
}

const swatchFor = (id: EsdmOverlayId, labelEn: string) =>
  ESDM_OVERLAYS.find((d) => d.id === id)?.legend.find((l) => l.labelEn === labelEn)?.color;

const BASIN_STATUS: Array<[RegExp, string]> = [
  [/producing/i, "Producing"],
  [/discovery/i, "Discovery"],
  [/unexplored.*(no|limited)/i, "Unexplored, limited data"],
  [/unexplored/i, "Unexplored, data available"],
  [/proven/i, "Prospect: proven petroleum system"],
  [/indicat/i, "Prospect: indicated petroleum system"],
];

/** Server ESDM menulis nama kolom dengan huruf besar/kecil yang tidak seragam. */
function attr(a: Record<string, unknown>, name: string): string {
  const key = Object.keys(a).find((k) => k.toLowerCase() === name.toLowerCase());
  return key ? cleanStr(a[key]) : "";
}

const VOLCANIC_KIND: Record<string, string> = {
  "0": "Undefined", "1": "Alluvial", "2": "Pyroclastic fall", "3": "Lava", "4": "Pyroclastic flow", "5": "Lahar", "6": "Older volcanics", "999": "Other products",
};

/** Kelas warna dari legenda layer itu sendiri, supaya kartu dan legenda tidak pernah berbeda. */
function legendClass(id: EsdmOverlayId, labelEn: string | undefined, isEn: boolean) {
  const l = ESDM_OVERLAYS.find((d) => d.id === id)?.legend.find((e) => e.labelEn === labelEn);
  return { label: l && (isEn ? l.labelEn : l.labelId), color: l?.color };
}

const hazardLevel = (raw: string) => (/tinggi/i.test(raw) ? "High" : /menengah/i.test(raw) ? "Moderate" : /rendah/i.test(raw) ? "Low" : undefined);

/** Pembaca atribut layer yang cukup satu kartu per fitur. Baris bernilai kosong dibuang oleh pemanggil. */
const PPKH_IDENTIFY_FALLBACK =
  "https://geoportal.planologi.kehutanan.go.id/server/rest/services/PPKH_OPNTEKS_AR_50K/MapServer";

const SIMPLE_INSPECTORS: Partial<
  Record<EsdmOverlayId, (a: Record<string, unknown>, isEn: boolean) => EsdmOverlayHitItem>
> = {
  ppkh: (a, isEn) => {
    const end = isoDate(a.tgl_berakh ?? a["Tanggal Berakhir"]);
    const usage = cleanStr(a["Penggunaan"] ?? a.kode_guna);
    const kind = cleanStr(a.jenis_ppkh ?? a["Jenis PPKH"]) || usage || (isEn ? "Exploration" : "Eksplorasi");
    const isMining = /tambang|batubara|nikel|emas|timah|bauksit|tembaga|mineral/i.test(kind) && !/non/i.test(kind);
    const isNonMining = /non|jalan|listrik|telekomunikasi|migas|panas bumi|bendungan/i.test(kind);
    const loc = [cleanStr(a["Kabupaten Kota"] ?? a.kabupaten_kota), cleanStr(a["Kode Provinsi"])].filter(Boolean).join(", ");
    return {
      title: cleanStr(a.nama_ppkh ?? a["Nama Pengguna"]) || cleanStr(a.no_ppkh ?? a["Nomor SK PPKH"]),
      subtitle: [kind, cleanStr(a.status ?? a["Status"])].filter(Boolean).join(" · ") || undefined,
      warnBadge: end && end < new Date().toISOString().slice(0, 10) ? (isEn ? "Decree date passed" : "Masa SK lewat") : undefined,
      swatch: isMining ? "#2563eb" : isNonMining ? "#64748b" : "#06b6d4",
      rows: [
        { label: isEn ? "Decree" : "No. SK", value: cleanStr(a.no_ppkh ?? a["Nomor SK PPKH"]) },
        { label: isEn ? "Decree date" : "Tanggal SK", value: isoDate(a.tgl_ppkh ?? a["Tanggal SK PPKH"]) },
        { label: isEn ? "Valid until" : "Berlaku s/d", value: end },
        { label: isEn ? "Area" : "Luas", value: formatNum(a.luas_ppkh ?? a["Luas PPKH (Ha)"], "ha") },
        { label: isEn ? "Location" : "Lokasi", value: loc },
      ],
    };
  },
  karst: (a, isEn) => {
    const cls = cleanStr(a.KLSKBAK ?? a.klskbak);
    const legend = ESDM_OVERLAYS.find((d) => d.id === "karst")!.legend.find((l) => l.labelId.startsWith(`${cls} `));
    return {
      title: cleanStr(a.NAMOBJ ?? a.namobj).replace(/_/g, " "),
      subtitle: legend ? (isEn ? legend.labelEn : legend.labelId) : undefined,
      swatch: legend?.color,
      rows: [{ label: isEn ? "Legal basis" : "Dasar hukum", value: cleanStr(a.SKKBAK ?? a.skkbak) }],
      note: cleanStr(a.REMARK ?? a.remark) || undefined,
    };
  },
  nonlogam: (a, isEn) => ({
    title: cleanStr(a.namobj) || cleanStr(a.lokasibl),
    subtitle: [cleanStr(a.jnskombl), cleanStr(a.kelkombl)].filter(Boolean).join(" · ") || undefined,
    rows: [
      { label: isEn ? "Site" : "Lokasi", value: cleanStr(a.lokasibl) },
      { label: isEn ? "Exploration stage" : "Status penyelidikan", value: cleanStr(a.statdikbl) },
      { label: isEn ? "Hypothetical" : "Hipotetik", value: formatNum(a.hipbl, "ton") },
      { label: isEn ? "Inferred" : "Tereka", value: formatNum(a.trekabl, "ton") },
      { label: isEn ? "Indicated" : "Tertunjuk", value: formatNum(a.tjukbl, "ton") },
      { label: isEn ? "Measured" : "Terukur", value: formatNum(a.tkurbl, "ton") },
      { label: isEn ? "Probable reserve" : "Cadangan terkira", value: formatNum(a.tkirabl, "ton") },
      { label: isEn ? "Proved reserve" : "Cadangan terbukti", value: formatNum(a.tbuktibl, "ton") },
    ],
    note: cleanStr(a.remark) || undefined,
  }),
  panasbumi: (a, isEn) => ({
    title: cleanStr(a.namobj),
    subtitle: cleanStr(a.statdikpb) || undefined,
    rows: [
      {
        label: isEn ? "Reservoir temperature" : "Suhu reservoir",
        value: [formatNum(a.temprsv, "°C"), cleanStr(a.klstmp)].filter(Boolean).join(" · "),
      },
      { label: isEn ? "Speculative" : "Spekulatif", value: formatNum(a.spekpb, "MWe") },
      { label: isEn ? "Hypothetical" : "Hipotetik", value: formatNum(a.hippb, "MWe") },
      { label: isEn ? "Possible reserve" : "Cadangan mungkin", value: formatNum(a.mgkinpb, "MWe") },
      { label: isEn ? "Probable reserve" : "Cadangan terduga", value: formatNum(a.tdugapb, "MWe") },
      { label: isEn ? "Proven reserve" : "Cadangan terbukti", value: formatNum(a.tbuktipb, "MWe") },
      { label: isEn ? "Installed" : "Terpasang", value: formatNum(a.tpaspb, "MWe") },
    ],
    note: cleanStr(a.remark) || undefined,
  }),
  gempa: (a) => {
    // identify mengembalikan alias kolom, bukan nama kolom
    const zone = cleanStr(a["Pembagian Kawasan Rawan Bencana"] ?? a.kelas);
    const level = /sangat rendah/i.test(zone) ? "Very low" : /rendah/i.test(zone) ? "Low" : /menengah/i.test(zone) ? "Moderate" : "High";
    return {
      title: zone,
      swatch: swatchFor("gempa", level),
      rows: [],
      note: cleanStr(a["Kawasan Berpotensi Terlanda Goncangan"] ?? a.namobj) || undefined,
    };
  },
  wk_migas: (a, isEn) => {
    const st = attr(a, "status");
    const cls = legendClass("wk_migas", /explor/i.test(st) ? "Exploration" : /produc/i.test(st) ? "Production" : "Development", isEn);
    return {
      title: attr(a, "namobj"),
      subtitle: cls.label,
      swatch: cls.color,
      rows: [
        { label: "Operator", value: attr(a, "oprblk") },
        { label: isEn ? "Effective" : "Berlaku sejak", value: isoDate(attr(a, "effdat")) },
        { label: isEn ? "Expires" : "Berakhir", value: isoDate(attr(a, "expdat")) },
      ],
    };
  },
  wkp: (a, isEn) => {
    const st = attr(a, "status_wil");
    const cls = legendClass("wkp", /perubahan/i.test(st) ? "Designated, amended" : /ditetapkan/i.test(st) ? "Designated" : "Existing", isEn);
    return {
      title: attr(a, "nama"),
      subtitle: [cls.label, attr(a, "tahap_wil")].filter(Boolean).join(" · "),
      swatch: cls.color,
      rows: [
        { label: isEn ? "Area" : "Luas", value: formatNum(attr(a, "luas"), "ha", 0) },
        { label: isEn ? "Location" : "Lokasi", value: [attr(a, "kab_kota"), attr(a, "provinsi")].filter(Boolean).join(", ") },
      ],
    };
  },
  fm_batubara: (a, isEn) => {
    const name = attr(a, "nama_forma");
    return {
      // "UNK" dan kosong berarti sumber sendiri tidak mencatat namanya
      title: name && name !== "UNK" ? `${isEn ? "Formation" : "Formasi"} ${name}` : isEn ? "Formation name not recorded" : "Nama formasi tidak tercatat",
      subtitle: [attr(a, "umur"), attr(a, "kala")].filter(Boolean).join(" · ") || undefined,
      rows: [
        { label: isEn ? "Map symbol" : "Simbol peta", value: attr(a, "symbols"), code: true },
        { label: isEn ? "Carrier" : "Pembawa", value: attr(a, "batuan_pem") },
        { label: isEn ? "Location" : "Lokasi", value: [attr(a, "namkab"), attr(a, "prov")].filter(Boolean).join(", ") },
      ],
    };
  },
  gerakan_tanah: (a, isEn) => {
    const zone = attr(a, "zona_perki");
    const cls = legendClass("gerakan_tanah", /danau/i.test(zone) ? "Lake" : hazardLevel(zone), isEn);
    return { title: cls.label ?? zone, swatch: cls.color, rows: [{ label: isEn ? "Region" : "Wilayah", value: attr(a, "wilayah") }], note: attr(a, "keterangan") || undefined };
  },
  tsunami: (a, isEn) => {
    const cls = legendClass("tsunami", hazardLevel(attr(a, "unsur")), isEn);
    const year = attr(a, "tahun terbit") || attr(a, "tahun_terbit");
    return {
      title: cls.label ?? attr(a, "unsur"),
      swatch: cls.color,
      rows: [
        { label: isEn ? "Province" : "Provinsi", value: attr(a, "provinsi") },
        { label: isEn ? "Published" : "Tahun terbit", value: year === "0" ? "" : year },
      ],
      note: attr(a, "keterangan") || undefined,
    };
  },
  geologi_ga: (a, isEn) => {
    const cls = legendClass("geologi_ga", VOLCANIC_KIND[attr(a, "kb")], isEn);
    return {
      title: attr(a, "nsb") || attr(a, "isb"),
      subtitle: [attr(a, "ga"), cls.label].filter(Boolean).join(" · ") || undefined,
      swatch: cls.color,
      rows: [
        { label: isEn ? "Map symbol" : "Simbol peta", value: attr(a, "isb"), code: true },
        { label: isEn ? "Age" : "Umur", value: attr(a, "rel") },
        { label: isEn ? "Rock description" : "Pemerian batuan", value: attr(a, "remark") },
        { label: isEn ? "Exposure" : "Sebaran", value: attr(a, "le") },
        { label: isEn ? "Map year" : "Tahun peta", value: attr(a, "ttp") },
      ],
    };
  },
  cat: (a, isEn) => {
    const name = attr(a, "namobj");
    return {
      title: name && (isEn ? `${name} groundwater basin` : `CAT ${name}`),
      rows: [
        { label: isEn ? "Unconfined flow Q1" : "Debit bebas Q1", value: formatNum(attr(a, "q1"), isEn ? "million m³/yr" : "juta m³/th") },
        { label: isEn ? "Confined flow Q2" : "Debit tertekan Q2", value: formatNum(attr(a, "q2"), isEn ? "million m³/yr" : "juta m³/th") },
        { label: isEn ? "Location" : "Lokasi", value: attr(a, "lokasi") },
      ],
    };
  },
  tanah_lunak: (a, isEn) => {
    const cls = legendClass("tanah_lunak", /gambut/i.test(attr(a, "jenis_tana")) ? "Peat (hatched)" : "Fine-grained soil (clay and silt)", isEn);
    return {
      title: cls.label ?? attr(a, "jenis_tana"),
      swatch: cls.color,
      rows: [
        { label: isEn ? "Consistency" : "Konsistensi", value: attr(a, "sifat_fisi") },
        { label: isEn ? "Geology" : "Geologi", value: attr(a, "geologi") },
        { label: isEn ? "Morphology" : "Morfologi", value: attr(a, "morfologi") },
      ],
    };
  },
  lempung: (a, isEn) => ({
    title: isEn ? "Problematic claystone" : "Batulempung bermasalah",
    rows: [{ label: isEn ? "Province" : "Provinsi", value: attr(a, "prov") }],
  }),
  cekungan: (a, isEn) => {
    const raw = cleanStr(a.stat2022);
    const legend = ESDM_OVERLAYS.find((d) => d.id === "cekungan")!.legend.find(
      (l) => l.labelEn === BASIN_STATUS.find(([re]) => re.test(raw))?.[1],
    );
    const name = cleanStr(a.basin_name) || cleanStr(a.name);
    return {
      title: name && (isEn ? `${name} Basin` : `Cekungan ${name}`),
      subtitle: legend ? (isEn ? legend.labelEn : legend.labelId) : raw || undefined,
      swatch: legend?.color,
      rows: [
        { label: isEn ? "Tectonic setting" : "Tatanan tektonik", value: cleanStr(a.tec_exp) },
        { label: isEn ? "Area" : "Luas", value: formatNum(a.area_sqkm, "km²", 0) },
      ],
    };
  },
};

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

    const inspect = SIMPLE_INSPECTORS[def.id];
    if (inspect) {
      const tolerance = def.id === "nonlogam" || def.id === "panasbumi" ? 12 : def.id === "ppkh" ? 6 : 3;
      let attrs: Array<Record<string, unknown>> = [];
      try {
        attrs = await identifyArcGis(def.serviceUrl, lng, lat, view, tolerance, signal);
      } catch (err) {
        if (signal?.aborted || def.id !== "ppkh") throw err;
      }
      if (def.id === "ppkh" && !attrs.length) {
        attrs = await identifyArcGis(PPKH_IDENTIFY_FALLBACK, lng, lat, view, tolerance, signal);
      }
      const seen = new Set<string>();
      const items: EsdmOverlayHitItem[] = [];
      for (const a of attrs) {
        const item = inspect(a, isEn);
        item.rows = item.rows.filter((r) => r.value);
        const key = JSON.stringify(item);
        if (!item.title || seen.has(key)) continue;
        seen.add(key);
        items.push(item);
      }
      return { ...base, items: items.slice(0, 8) };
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
        const warnBadge = item.warnBadge ? `<span class="esdm-pill esdm-pill-warn">${esc(item.warnBadge)}</span>` : "";
        const rows = item.rows
          .map(
            (r) =>
              `<div><span>${esc(r.label)}</span><strong>${r.code ? `<code>${esc(r.value)}</code>` : esc(r.value)}</strong></div>`,
          )
          .join("");
        const note = item.note ? `<p class="esdm-item-note">${esc(item.note)}</p>` : "";
        const dossierBtn = item.kodeWiup
          ? `<button type="button" class="esdm-dossier-btn" data-wiup-dossier="${esc(item.kodeWiup)}">${esc(t("esdmDossierBtn"))}</button>`
          : "";
        return `<div class="wiup-item">
          <div class="wiup-head">
            <div class="wiup-title-row">${swatch}<strong>${esc(item.title)}</strong>${badge}${warnBadge}</div>
            ${item.subtitle ? `<span>${esc(item.subtitle)}</span>` : ""}
          </div>
          ${rows ? `<div class="wiup-grid">${rows}</div>` : ""}
          ${note}
          ${dossierBtn}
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

function escapeSqlLike(q: string): string {
  return q.trim().replace(/'/g, "''").replace(/[%_]/g, " ").toUpperCase();
}

const COMPANY_ALIASES: Record<string, string[]> = {
  ANTAM: ["ANEKA TAMBANG"],
  PTBA: ["BUKIT ASAM"],
  KPC: ["KALTIM PRIMA COAL"],
  INCO: ["VALE INDONESIA"],
  TINS: ["TIMAH"],
  ITMG: ["INDO TAMBANGRAYA"],
  AMMN: ["AMMAN MINERAL"],
  AMMAN: ["AMMAN MINERAL"],
  MDKA: ["MERDEKA"],
  NCKL: ["TRIMEGAH BANGUN PERSADA", "HALMAHERA PERSADA"],
  HARITA: ["TRIMEGAH BANGUN PERSADA", "HALMAHERA PERSADA"],
  BUMI: ["KALTIM PRIMA COAL", "ARUTMIN"],
};

/** Bersihkan awalan badan usaha (PT/CV/PD/KUD) dan perluas singkatan populer agar "PT Adaro" / "Antam" cocok dengan nama_usaha ESDM. */
export function buildCompanySearchTerms(rawQuery: string): string[] {
  const base = escapeSqlLike(rawQuery).replace(/\s+/g, " ").trim();
  if (!base) return [];
  const stripped = base
    .replace(/^(?:PT|CV|PD|UD|KUD|KOPERASI|PERUMDA|YAYASAN)\.?\s+/i, "")
    .replace(/\s+(?:TBK|PERSERO)\.?$/i, "")
    .trim();
  const terms = new Set<string>();
  if (stripped.length >= 2) terms.add(stripped);
  else if (base.length >= 2) terms.add(base);
  for (const [alias, expansions] of Object.entries(COMPANY_ALIASES)) {
    if (stripped === alias || base === alias || stripped.split(" ").includes(alias)) {
      for (const exp of expansions) terms.add(exp);
    }
  }
  return [...terms];
}

function ringsToBboxAndGeojson(rings: unknown): { bbox?: [number, number, number, number]; fc?: EsdmFocusGeoJson } {
  if (!Array.isArray(rings) || !rings.length) return {};
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const cleanRings: number[][][] = [];
  for (const ring of rings) {
    if (!Array.isArray(ring) || ring.length < 3) continue;
    const pts: number[][] = [];
    for (const pt of ring) {
      if (!Array.isArray(pt) || pt.length < 2) continue;
      const x = Number(pt[0]);
      const y = Number(pt[1]);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
      pts.push([x, y]);
    }
    if (pts.length >= 3) cleanRings.push(pts);
  }
  if (!cleanRings.length || !Number.isFinite(minX)) return {};
  return {
    bbox: [minX, minY, maxX, maxY],
    fc: {
      type: "FeatureCollection",
      features: [{ type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: cleanRings } }],
    },
  };
}

function pathsToBbox(paths: unknown): [number, number, number, number] | undefined {
  if (!Array.isArray(paths) || !paths.length) return undefined;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const path of paths) {
    if (!Array.isArray(path)) continue;
    for (const pt of path) {
      if (!Array.isArray(pt) || pt.length < 2) continue;
      const x = Number(pt[0]);
      const y = Number(pt[1]);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
  }
  return Number.isFinite(minX) ? [minX, minY, maxX, maxY] : undefined;
}

async function queryWhereFeatures(
  serviceUrl: string,
  where: string,
  outFields: string,
  opts: { returnGeometry?: boolean; maxAllowableOffset?: number; limit?: number } = {},
  signal?: AbortSignal,
): Promise<Array<{ attributes?: Record<string, unknown>; geometry?: Record<string, unknown> }>> {
  const geom = opts.returnGeometry ? "true" : "false";
  const mao = opts.maxAllowableOffset ? `&maxAllowableOffset=${opts.maxAllowableOffset}&geometryPrecision=4` : "";
  const url =
    `${serviceUrl}/0/query?where=${encodeURIComponent(where)}` +
    `&outFields=${encodeURIComponent(outFields)}&returnGeometry=${geom}&outSR=4326${mao}` +
    `&resultRecordCount=${opts.limit ?? 6}&f=json`;
  const data = await fetchJson(url, signal);
  return Array.isArray(data.features)
    ? (data.features as Array<{ attributes?: Record<string, unknown>; geometry?: Record<string, unknown> }>)
    : [];
}

async function queryBboxFeatures(
  serviceUrl: string,
  bbox: [number, number, number, number],
  outFields: string,
  limit: number,
  signal?: AbortSignal,
): Promise<Array<Record<string, unknown>>> {
  const env = `${bbox[0]},${bbox[1]},${bbox[2]},${bbox[3]}`;
  const url =
    `${serviceUrl}/0/query?geometry=${encodeURIComponent(env)}` +
    `&geometryType=esriGeometryEnvelope&inSR=4326&spatialRel=esriSpatialRelIntersects` +
    `&outFields=${encodeURIComponent(outFields)}&returnGeometry=false&resultRecordCount=${limit}&f=json`;
  const data = await fetchJson(url, signal);
  const feats = Array.isArray(data.features) ? data.features : [];
  return feats
    .map((f) => (f && typeof f === "object" ? ((f as { attributes?: Record<string, unknown> }).attributes ?? {}) : {}))
    .filter((a) => Object.keys(a).length > 0);
}

/** Pencarian lintas-layer ESDM (WIUP/PT, Mineral Logam, Batubara, Patahan Aktif, KRB Gunung Api). */
export async function searchEsdmCatalog(query: string, signal?: AbortSignal): Promise<EsdmSearchResult[]> {
  const q = escapeSqlLike(query);
  const companyTerms = buildCompanySearchTerms(query);
  if (q.length < 3 || !companyTerms.length) return [];
  const wiupDef = ESDM_OVERLAYS.find((d) => d.id === "wiup")!;
  const wiupHutanDef = ESDM_OVERLAYS.find((d) => d.id === "wiup_hutan")!;
  const minDef = ESDM_OVERLAYS.find((d) => d.id === "mineral")!;
  const coalDef = ESDM_OVERLAYS.find((d) => d.id === "batubara")!;
  const faultDef = ESDM_OVERLAYS.find((d) => d.id === "patahan")!;
  const krbDef = ESDM_OVERLAYS.find((d) => d.id === "gunungapi")!;

  const primaryTerm = companyTerms[0];
  const wiupClauses = companyTerms.map(
    (term) =>
      `UPPER(nama_usaha) LIKE '%${term}%' OR UPPER(komoditas) LIKE '%${term}%' OR UPPER(sk_iup) LIKE '%${term}%' OR kode_wiup LIKE '%${term}%' OR UPPER(nama_ppkh) LIKE '%${term}%'`,
  );
  const wiupWhere = wiupClauses.join(" OR ");
  const wiupHutanWhere = companyTerms
    .map((term) => `UPPER(nama_usaha) LIKE '%${term}%' OR UPPER(sk_iup) LIKE '%${term}%' OR kode_wiup LIKE '%${term}%'`)
    .join(" OR ");

  const safeRun = async <T,>(fn: () => Promise<T>, fallback: T): Promise<T> => {
    try {
      return await fn();
    } catch (err) {
      if (signal?.aborted) throw err;
      return fallback;
    }
  };

  const [wFeats, wMarFeats, mFeats, cFeats, pFeats, kFeats] = await Promise.all([
    safeRun(
      () =>
        queryWhereFeatures(
          wiupDef.serviceUrl,
          wiupWhere,
          "objectid,badan_usah,nama_usaha,komoditas,kegiatan,jenis_izin,sk_iup,kode_wiup,luas_sk,nama_kab,nama_prov,pejabat,tgl_akhir,join_count,nama_ppkh,no_ppkh,luas_ppkh,jenis_ppkh,status,tgl_berakh",
          { returnGeometry: false, limit: 10 },
          signal,
        ),
      [],
    ),
    safeRun(
      () =>
        queryWhereFeatures(
          wiupHutanDef.serviceUrl,
          wiupHutanWhere,
          "badan_usah,nama_usaha,komoditas,kegiatan,jenis_izin,sk_iup,kode_wiup,luas_sk,nama_kab,nama_prov,pejabat,tgl_akhir,deskripsi",
          { returnGeometry: false, limit: 8 },
          signal,
        ),
      [],
    ),
    safeRun(
      () =>
        queryWhereFeatures(
          minDef.serviceUrl,
          `UPPER(namobj) LIKE '%${primaryTerm}%' OR UPPER(lokasilgm) LIKE '%${primaryTerm}%' OR UPPER(jnskom) LIKE '%${primaryTerm}%'`,
          "objectid,namobj,lokasilgm,jnskom,lbunsur,kellgm,statdiklgm,bjhhip,bjhtrka,bjhtjuk,bjhtkur,bjhtkira,bjhtbkt,remark",
          { returnGeometry: true, limit: 4 },
          signal,
        ),
      [],
    ),
    safeRun(
      () =>
        queryWhereFeatures(
          coalDef.serviceUrl,
          `UPPER(namobj) LIKE '%${primaryTerm}%' OR UPPER(klsbb) LIKE '%${primaryTerm}%'`,
          "objectid,namobj,klsbb,statdikbb,idinstansi,totsdbb,totcadbb,remark",
          { returnGeometry: true, limit: 4 },
          signal,
        ),
      [],
    ),
    safeRun(
      () =>
        queryWhereFeatures(
          faultDef.serviceUrl,
          `UPPER(namobj) LIKE '%${primaryTerm}%' OR UPPER(lokasi) LIKE '%${primaryTerm}%'`,
          "objectid,namobj,klspthn,pjgpthn,lokasi,geologi,sjrhgempa",
          { returnGeometry: false, limit: 3 },
          signal,
        ),
      [],
    ),
    safeRun(
      () =>
        queryWhereFeatures(
          krbDef.serviceUrl,
          `UPPER(namobj) LIKE '%${primaryTerm}%'`,
          "objectid,namobj,lcode,indga,thterbit,remark",
          { returnGeometry: false, limit: 5 },
          signal,
        ),
      [],
    ),
  ]);

  const results: EsdmSearchResult[] = [];
  const seenWiup = new Set<string>();
  for (const f of [...wFeats, ...wMarFeats]) {
    const a = f.attributes ?? {};
    const kode = cleanStr(a.kode_wiup);
    const company = [cleanStr(a.badan_usah), cleanStr(a.nama_usaha)].filter(Boolean).join(" ").trim();
    if (!company && !kode) continue;
    const key = kode || `${company}|${cleanStr(a.sk_iup)}`;
    if (seenWiup.has(key)) continue;
    seenWiup.add(key);
    const hasPpkh = Number(a.join_count ?? 0) > 0 || Boolean(cleanStr(a.no_ppkh));
    const metaParts = [
      cleanStr(a.komoditas),
      formatNum(a.luas_sk, "ha", 0),
      [cleanStr(a.nama_kab), cleanStr(a.nama_prov)].filter(Boolean).join(", "),
      hasPpkh ? "PPKH/IPPKH" : "",
    ].filter(Boolean);
    results.push({
      kind: "wiup",
      title: company || kode,
      meta: metaParts.join(" · "),
      kodeWiup: kode || undefined,
      objectId: Number(a.objectid) || undefined,
      attrs: a,
    });
    if (seenWiup.size >= 8) break;
  }

  const seenMin = new Set<string>();
  for (const f of mFeats) {
    const a = f.attributes ?? {};
    const title = cleanStr(a.namobj) || cleanStr(a.lokasilgm);
    if (!title || seenMin.has(title)) continue;
    seenMin.add(title);
    const x = Number(f.geometry?.x);
    const y = Number(f.geometry?.y);
    results.push({
      kind: "mineral",
      title,
      meta: [cleanStr(a.jnskom), cleanStr(a.statdiklgm)].filter(Boolean).join(" · "),
      objectId: Number(a.objectid) || undefined,
      lng: Number.isFinite(x) ? x : undefined,
      lat: Number.isFinite(y) ? y : undefined,
      attrs: a,
    });
  }

  const seenCoal = new Set<string>();
  for (const f of cFeats) {
    const a = f.attributes ?? {};
    const title = cleanStr(a.namobj);
    if (!title || seenCoal.has(title)) continue;
    seenCoal.add(title);
    const x = Number(f.geometry?.x);
    const y = Number(f.geometry?.y);
    results.push({
      kind: "batubara",
      title,
      meta: [cleanStr(a.klsbb), formatNum(a.totsdbb, "jt ton")].filter(Boolean).join(" · "),
      objectId: Number(a.objectid) || undefined,
      lng: Number.isFinite(x) ? x : undefined,
      lat: Number.isFinite(y) ? y : undefined,
      attrs: a,
    });
  }

  const seenFault = new Set<string>();
  for (const f of pFeats) {
    const a = f.attributes ?? {};
    const title = cleanStr(a.namobj);
    if (!title || seenFault.has(title)) continue;
    seenFault.add(title);
    results.push({
      kind: "patahan",
      title,
      meta: [cleanStr(a.klspthn), formatNum(a.pjgpthn, "km", 0), cleanStr(a.lokasi)].filter(Boolean).join(" · "),
      objectId: Number(a.objectid) || undefined,
      attrs: a,
    });
  }

  const seenKrb = new Set<string>();
  for (const f of kFeats) {
    const a = f.attributes ?? {};
    const name = cleanStr(a.namobj);
    if (!name || seenKrb.has(name)) continue;
    seenKrb.add(name);
    const krb = decodeKrbLevel(a);
    results.push({
      kind: "gunungapi",
      title: getLang() === "en" ? `Mt. ${name}` : `G. ${name}`,
      meta: `KRB Gunung Api · ${krb.label}`,
      objectId: Number(a.objectid) || undefined,
      attrs: a,
    });
    if (seenKrb.size >= 3) break;
  }

  return results;
}

export async function fetchEsdmFeatureBbox(
  kind: "patahan" | "gunungapi",
  objectId: number,
  signal?: AbortSignal,
): Promise<[number, number, number, number] | undefined> {
  const def = ESDM_OVERLAYS.find((d) => d.id === kind);
  if (!def || !Number.isFinite(objectId)) return undefined;
  const feats = await queryWhereFeatures(
    def.serviceUrl,
    `objectid = ${Math.trunc(objectId)}`,
    "objectid",
    { returnGeometry: true, maxAllowableOffset: 0.003, limit: 1 },
    signal,
  );
  const g = feats[0]?.geometry;
  if (!g) return undefined;
  if (g.rings) return ringsToBboxAndGeojson(g.rings).bbox;
  if (g.paths) return pathsToBbox(g.paths);
  return undefined;
}

function bboxesOverlap(a: [number, number, number, number], b: [number, number, number, number]): boolean {
  return !(a[2] < b[0] || b[2] < a[0] || a[3] < b[1] || b[3] < a[1]);
}

/** Ringkasan lintas-layer lengkap untuk satu WIUP: izin + PPKH + status hutan + mineral + batubara + patahan + KRB + geologi regional. */
export async function fetchWiupDossier(
  kodeWiup: string,
  nationalUnits: readonly NationalUnit[],
  seedAttrs?: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<WiupDossier> {
  const isEn = getLang() === "en";
  const safeCode = escapeSqlLike(kodeWiup);
  const wiupDef = ESDM_OVERLAYS.find((d) => d.id === "wiup")!;
  const wiupHutanDef = ESDM_OVERLAYS.find((d) => d.id === "wiup_hutan")!;
  const minDef = ESDM_OVERLAYS.find((d) => d.id === "mineral")!;
  const coalDef = ESDM_OVERLAYS.find((d) => d.id === "batubara")!;
  const faultDef = ESDM_OVERLAYS.find((d) => d.id === "patahan")!;
  const krbDef = ESDM_OVERLAYS.find((d) => d.id === "gunungapi")!;

  const safeRun = async <T,>(fn: () => Promise<T>, fallback: T): Promise<T> => {
    try {
      return await fn();
    } catch (err) {
      if (signal?.aborted) throw err;
      return fallback;
    }
  };

  // 1. Fetch WIUP polygon + all forest zones intersecting this kode_wiup in parallel
  const [wiupFeats, forestFeats] = await Promise.all([
    safeRun(
      () =>
        queryWhereFeatures(
          wiupDef.serviceUrl,
          `kode_wiup = '${safeCode}'`,
          "badan_usah,nama_usaha,komoditas,kegiatan,jenis_izin,sk_iup,kode_wiup,luas_sk,nama_kab,nama_prov,pejabat,tgl_akhir,join_count,nama_ppkh,no_ppkh,luas_ppkh,jenis_ppkh,status,tgl_berakh",
          { returnGeometry: true, maxAllowableOffset: 0.002, limit: 4 },
          signal,
        ),
      [],
    ),
    safeRun(
      () =>
        queryWhereFeatures(
          wiupHutanDef.serviceUrl,
          `kode_wiup = '${safeCode}'`,
          "deskripsi,noskkws",
          { returnGeometry: false, limit: 25 },
          signal,
        ),
      [],
    ),
  ]);

  const primaryAttrs = wiupFeats[0]?.attributes ?? seedAttrs ?? { kode_wiup: kodeWiup };
  const parsed = parseWiupAttributes([primaryAttrs], { isEn, requirePpkh: false, showForest: false });
  const wiupItem: EsdmOverlayHitItem = parsed[0] ?? {
    title: kodeWiup,
    rows: [{ label: isEn ? "WIUP Code" : "Kode WIUP", value: kodeWiup, code: true }],
    kodeWiup,
  };

  const { bbox, fc } = ringsToBboxAndGeojson(wiupFeats[0]?.geometry?.rings);

  const forestMap = new Map<string, { label: string; swatch: string; sk?: string }>();
  for (const ff of forestFeats) {
    const desc = cleanStr(ff.attributes?.deskripsi);
    if (!desc || forestMap.has(desc)) continue;
    forestMap.set(desc, { label: desc, swatch: forestSwatch(desc), sk: cleanStr(ff.attributes?.noskkws) || undefined });
  }

  // 2. If we have bbox, query Mineral, Coal, Faults, KRB (±5 km buffer) and match national geology formations
  let minerals: WiupDossier["minerals"] = [];
  let coals: WiupDossier["coals"] = [];
  let faults: WiupDossier["faults"] = [];
  let volcanoes: WiupDossier["volcanoes"] = [];
  let geologyUnits: NationalUnit[] = [];

  if (bbox) {
    const pad = 0.045;
    const searchBox: [number, number, number, number] = [bbox[0] - pad, bbox[1] - pad, bbox[2] + pad, bbox[3] + pad];
    const [mRows, cRows, pRows, kRows] = await Promise.all([
      safeRun(() => queryBboxFeatures(minDef.serviceUrl, searchBox, "namobj,jnskom,statdiklgm,remark", 8, signal), []),
      safeRun(() => queryBboxFeatures(coalDef.serviceUrl, searchBox, "namobj,klsbb,totsdbb,totcadbb", 6, signal), []),
      safeRun(() => queryBboxFeatures(faultDef.serviceUrl, searchBox, "namobj,klspthn,pjgpthn", 6, signal), []),
      safeRun(() => queryBboxFeatures(krbDef.serviceUrl, searchBox, "namobj,lcode,indga", 8, signal), []),
    ]);

    const seenM = new Set<string>();
    minerals = mRows
      .map((a) => ({
        name: cleanStr(a.namobj),
        commodity: cleanStr(a.jnskom),
        stage: cleanStr(a.statdiklgm),
        note: cleanStr(a.remark) || undefined,
      }))
      .filter((m) => m.name && !seenM.has(m.name) && (seenM.add(m.name), true));

    const seenC = new Set<string>();
    coals = cRows
      .map((a) => ({
        name: cleanStr(a.namobj),
        calorie: cleanStr(a.klsbb),
        resources: formatNum(a.totsdbb, isEn ? "Mt" : "jt ton") || undefined,
        reserves: formatNum(a.totcadbb, isEn ? "Mt" : "jt ton") || undefined,
      }))
      .filter((c) => c.name && !seenC.has(c.name) && (seenC.add(c.name), true));

    const seenP = new Set<string>();
    faults = pRows
      .map((a) => ({
        name: cleanStr(a.namobj),
        cls: cleanStr(a.klspthn),
        lengthKm: formatNum(a.pjgpthn, "km", 0) || undefined,
      }))
      .filter((f) => f.name && !seenP.has(f.name) && (seenP.add(f.name), true));

    const seenV = new Set<string>();
    volcanoes = kRows
      .map((a) => {
        const name = cleanStr(a.namobj);
        const krb = decodeKrbLevel(a);
        return { name, level: krb.label, swatch: krb.swatch };
      })
      .filter((v) => v.name && !seenV.has(`${v.name}|${v.level}`) && (seenV.add(`${v.name}|${v.level}`), true));

    geologyUnits = nationalUnits
      .filter((u) => Array.isArray(u.bbox) && u.bbox.length === 4 && bboxesOverlap(bbox, u.bbox))
      .sort((a, b) => a.area_km2 - b.area_km2)
      .slice(0, 8);
  }

  return {
    wiupItem,
    bbox,
    polygon: fc,
    forestZones: [...forestMap.values()],
    minerals,
    coals,
    faults,
    volcanoes,
    geologyUnits,
  };
}

export function renderWiupDossierHtml(d: WiupDossier): string {
  const isEn = getLang() === "en";
  const item = d.wiupItem;
  const badge = item.badge ? `<span class="esdm-pill">${esc(item.badge)}</span>` : "";
  const warnBadge = item.warnBadge ? `<span class="esdm-pill esdm-pill-warn">${esc(item.warnBadge)}</span>` : "";
  const rows = item.rows
    .map(
      (r) =>
        `<div><span>${esc(r.label)}</span><strong>${r.code ? `<code>${esc(r.value)}</code>` : esc(r.value)}</strong></div>`,
    )
    .join("");

  const forestHtml = d.forestZones.length
    ? `<div class="dossier-chips">${d.forestZones
        .map(
          (z) =>
            `<span class="dossier-chip"><i style="background:${esc(z.swatch)}" aria-hidden="true"></i>${esc(z.label)}</span>`,
        )
        .join("")}</div>`
    : `<p class="muted">${esc(isEn ? "No forest-zone intersection recorded on ESDM layer." : "Tidak tercatat irisan kawasan hutan pada layer ESDM.")}</p>`;

  const resParts: string[] = [];
  for (const m of d.minerals) {
    resParts.push(
      `<li><strong>${esc(m.name)}</strong>${m.commodity ? ` · ${esc(m.commodity)}` : ""}${m.stage ? ` (${esc(m.stage)})` : ""}</li>`,
    );
  }
  for (const c of d.coals) {
    const qty = [c.resources ? `SD ${c.resources}` : "", c.reserves ? `Cad ${c.reserves}` : ""].filter(Boolean).join(", ");
    resParts.push(
      `<li><strong>${esc(c.name)}</strong>${c.calorie ? ` · ${esc(c.calorie)}` : ""}${qty ? ` (${esc(qty)})` : ""}</li>`,
    );
  }
  const resourcesHtml = resParts.length
    ? `<ul class="dossier-list">${resParts.join("")}</ul>`
    : `<p class="muted">${esc(isEn ? "No mineral or coal occurrence points within ~5 km of this WIUP." : "Tidak ada titik potensi mineral/batubara dalam radius ±5 km WIUP ini.")}</p>`;

  const hazParts: string[] = [];
  for (const f of d.faults) {
    hazParts.push(`<li><strong>${esc(f.name)}</strong>${f.cls ? ` · ${esc(f.cls)}` : ""}${f.lengthKm ? ` (${esc(f.lengthKm)})` : ""}</li>`);
  }
  for (const v of d.volcanoes) {
    hazParts.push(
      `<li><span class="esdm-swatch" style="background:${esc(v.swatch)}" aria-hidden="true"></span><strong>${esc(isEn ? `Mt. ${v.name}` : `G. ${v.name}`)}</strong> · ${esc(v.level)}</li>`,
    );
  }
  const hazardHtml = hazParts.length
    ? `<ul class="dossier-list">${hazParts.join("")}</ul>`
    : `<p class="muted">${esc(isEn ? "No mapped active faults or volcano KRB zones within ~5 km." : "Tidak ada patahan aktif 1:1M atau KRB gunung api dalam radius ±5 km.")}</p>`;

  const geoHtml = d.geologyUnits.length
    ? `<div class="dossier-geo-list">${d.geologyUnits
        .map(
          (u) =>
            `<button type="button" class="dossier-geo-btn" data-dossier-unit="${esc(u.unit_id)}"><i style="background:${esc(u.color_hex)}" aria-hidden="true"></i><span><b>${esc(u.formation)}</b> <small>${esc(u.symbol)} · ${esc(u.interval_base || "")}</small></span></button>`,
        )
        .join("")}</div>`
    : `<p class="muted">${esc(isEn ? "No regional geology units matched this bounding box." : "Tidak ada formasi geologi regional yang cocok pada area ini.")}</p>`;

  return `<div class="esdm-dossier">
    <section class="wiup-card" data-overlay="wiup">
      <div class="wiup-card-top"><h3><span class="esdm-dot" style="background:#d97706" aria-hidden="true"></span>${esc(isEn ? "WIUP Permit Profile" : "Profil Izin WIUP")}</h3></div>
      <div class="wiup-item">
        <div class="wiup-head">
          <div class="wiup-title-row"><strong>${esc(item.title)}</strong>${badge}${warnBadge}</div>
          ${item.subtitle ? `<span>${esc(item.subtitle)}</span>` : ""}
        </div>
        ${rows ? `<div class="wiup-grid">${rows}</div>` : ""}
      </div>
    </section>

    <section class="dossier-sec">
      <h4>${esc(isEn ? "Forest Zone Status inside WIUP" : "Status Kawasan Hutan di WIUP ini")}</h4>
      ${forestHtml}
    </section>

    <section class="dossier-sec">
      <h4>${esc(isEn ? "Mineral & Coal Resources (±5 km)" : "Potensi Sumber Daya Mineral & Batubara (±5 km)")}</h4>
      ${resourcesHtml}
    </section>

    <section class="dossier-sec">
      <h4>${esc(isEn ? "Geological Hazards (±5 km)" : "Bahaya Geologi: Patahan Aktif & KRB (±5 km)")}</h4>
      ${hazardHtml}
    </section>

    <section class="dossier-sec">
      <h4>${esc(isEn ? "Regional Geology Formations" : "Geologi Regional (Formasi di Area WIUP)")}</h4>
      ${geoHtml}
    </section>

    <p class="wiup-foot">
      ${esc(isEn ? "Public Geoportal ESDM snapshots (WIUP Sep 2025, Forest Mar 2026, Resources Jun 2026; not live MODI sync) & P3G Geology · Verify live status on" : "Snapshot publik Geoportal ESDM (WIUP Sep 2025, Hutan Mar 2026, Sumber Daya Jun 2026; bukan sync live MODI) & Geologi P3G · Cek status live di")}
      <a href="https://modi.esdm.go.id/" target="_blank" rel="noopener">MODI ESDM ↗</a> ·
      <a href="https://sigap.kehutanan.go.id/" target="_blank" rel="noopener">SIGAP Kehutanan ↗</a>
    </p>
  </div>`;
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
  const DEFAULT_OPACITY = 78;
  /** Urutan sisipan = urutan tumpukan: yang terakhir dinyalakan ada paling atas. */
  const active = new Set<EsdmOverlayId>();
  const opacity = new Map<EsdmOverlayId, number>();
  const retryNonces = new Map<EsdmOverlayId, number>();
  const clampPct = (n: number) => Math.max(10, Math.min(100, Math.round(n)));
  const opacityOf = (id: EsdmOverlayId) => opacity.get(id) ?? DEFAULT_OPACITY;

  interface LayerProgress {
    pending: Set<string>;
    done: number;
    total: number;
    failed: number;
    sourceLoading: boolean;
    serviceDown: boolean;
    emptyArea: boolean;
    areaAbort?: AbortController;
  }

  const progress = new Map<EsdmOverlayId, LayerProgress>();
  const serviceHealth = new Map<string, "ok" | "down">();
  const mountedContainers = new Set<HTMLElement>();

  const getProg = (id: EsdmOverlayId): LayerProgress => {
    let p = progress.get(id);
    if (!p) {
      p = { pending: new Set(), done: 0, total: 0, failed: 0, sourceLoading: false, serviceDown: false, emptyArea: false };
      progress.set(id, p);
    }
    return p;
  };

  const resetProg = (id: EsdmOverlayId) => {
    const p = getProg(id);
    p.areaAbort?.abort();
    p.areaAbort = undefined;
    p.pending.clear();
    p.done = 0;
    p.total = 0;
    p.failed = 0;
    p.sourceLoading = false;
    p.serviceDown = false;
    p.emptyArea = false;
  };

  const overlayIdFromSource = (sourceId: unknown): EsdmOverlayId | null => {
    if (typeof sourceId !== "string" || !sourceId.startsWith(SRC_PREFIX)) return null;
    const id = sourceId.slice(SRC_PREFIX.length) as EsdmOverlayId;
    return ESDM_OVERLAYS.some((d) => d.id === id) ? id : null;
  };

  const tileKeyOf = (ev: unknown): string | null => {
    const tile = (ev as { tile?: { tileID?: { key?: string | number; canonical?: { z: number; x: number; y: number } } } })?.tile;
    if (!tile?.tileID) return null;
    if (tile.tileID.key !== undefined && tile.tileID.key !== null) return String(tile.tileID.key);
    const c = tile.tileID.canonical;
    return c ? `${c.z}/${c.x}/${c.y}` : null;
  };

  function statusOf(id: EsdmOverlayId): OverlayStatusSnapshot {
    const def = ESDM_OVERLAYS.find((d) => d.id === id);
    if (!def || !active.has(id)) return { kind: "idle", done: 0, total: 0, failed: 0 };
    const zoom = typeof map.getZoom === "function" ? map.getZoom() : 10;
    if (def.minZoom && zoom < def.minZoom) {
      return { kind: "zoom", done: 0, total: 0, failed: 0, minZoom: def.minZoom };
    }
    const p = getProg(id);
    const loading = p.pending.size > 0 || p.sourceLoading;
    if (p.serviceDown || (p.failed > 0 && !loading && p.done === 0) || (p.failed > 0 && !loading && p.failed >= p.total)) {
      return { kind: "error", done: p.done, total: p.total, failed: p.failed };
    }
    if (loading) {
      return { kind: "loading", done: p.done, total: p.total, failed: p.failed };
    }
    if (p.failed > 0) {
      return { kind: "error", done: p.done, total: p.total, failed: p.failed };
    }
    if (p.emptyArea) {
      return { kind: "empty", done: p.done, total: p.total, failed: 0 };
    }
    return { kind: "idle", done: p.done, total: p.total, failed: 0 };
  }

  function patchStatusNodes(onlyId?: EsdmOverlayId) {
    const ids = onlyId ? [onlyId] : [...active];
    for (const el of mountedContainers) {
      for (const id of ids) {
        const node = el.querySelector<HTMLElement>(`[data-esdm-status="${id}"]`);
        if (!node) continue;
        const html = formatOverlayStatusHtml(id, statusOf(id));
        node.innerHTML = html;
        node.hidden = !html;
      }
    }
  }

  async function probeServiceHealth(def: EsdmOverlayDef) {
    if (typeof fetch !== "function") return;
    const base = def.tileServiceUrl ?? def.serviceUrl;
    const cached = serviceHealth.get(base);
    if (cached) {
      const p = getProg(def.id);
      if (cached === "down") {
        p.serviceDown = true;
        p.pending.clear();
        p.sourceLoading = false;
        patchStatusNodes(def.id);
      }
      return;
    }
    try {
      const ctrl = typeof AbortController === "function" ? new AbortController() : undefined;
      const timer = typeof window !== "undefined" ? window.setTimeout(() => ctrl?.abort(), 12000) : 0;
      try {
        const resp = await fetch(`${base}?f=json`, { signal: ctrl?.signal });
        if (!resp.ok) {
          serviceHealth.set(base, "down");
        } else {
          const data = (await resp.json()) as { error?: unknown; layers?: unknown[] };
          const down = Boolean(data?.error) || (Array.isArray(data?.layers) && data.layers.length === 0);
          serviceHealth.set(base, down ? "down" : "ok");
        }
      } finally {
        if (timer) window.clearTimeout(timer);
      }
    } catch {
      // Abaikan abort; kesalahan jaringan tetap ditangani oleh event error MapLibre
      return;
    }
    if (!active.has(def.id)) return;
    if (serviceHealth.get(base) === "down") {
      const p = getProg(def.id);
      p.serviceDown = true;
      p.pending.clear();
      p.sourceLoading = false;
      patchStatusNodes(def.id);
    }
  }

  let areaCheckTimer = 0;
  function scheduleEmptyAreaCheck(ids?: EsdmOverlayId[]) {
    if (typeof window === "undefined" || typeof fetch !== "function" || typeof map.getBounds !== "function") return;
    window.clearTimeout(areaCheckTimer);
    areaCheckTimer = window.setTimeout(() => {
      const targets = (ids ?? [...active]).filter((id) => active.has(id));
      for (const id of targets) void checkEmptyArea(id);
    }, 450);
  }

  async function checkEmptyArea(id: EsdmOverlayId) {
    const def = ESDM_OVERLAYS.find((d) => d.id === id);
    if (!def || !active.has(id) || def.supportsQuery === false) return;
    const zoom = typeof map.getZoom === "function" ? map.getZoom() : 10;
    if (def.minZoom && zoom < def.minZoom) return;
    const p = getProg(id);
    if (p.serviceDown || p.failed > 0 || p.pending.size > 0 || p.sourceLoading) return;
    const bounds = map.getBounds?.();
    if (!bounds || typeof bounds.getWest !== "function") return;
    const env = `${bounds.getWest()},${bounds.getSouth()},${bounds.getEast()},${bounds.getNorth()}`;
    p.areaAbort?.abort();
    const ctrl = typeof AbortController === "function" ? new AbortController() : undefined;
    p.areaAbort = ctrl;
    const whereParam = def.id === "wiup_ippkh" ? "&where=join_count+%3E+0" : "";
    const url =
      `${def.serviceUrl}/0/query?geometry=${encodeURIComponent(env)}` +
      `&geometryType=esriGeometryEnvelope&inSR=4326&spatialRel=esriSpatialRelIntersects` +
      `${whereParam}&returnCountOnly=true&f=json`;
    try {
      const resp = await fetch(url, { signal: ctrl?.signal });
      if (!resp.ok || ctrl?.signal.aborted || !active.has(id)) return;
      const data = (await resp.json()) as { count?: unknown; error?: unknown };
      if (ctrl?.signal.aborted || !active.has(id)) return;
      if (data?.error) {
        p.serviceDown = true;
        patchStatusNodes(id);
        return;
      }
      if (typeof data?.count === "number") {
        p.emptyArea = data.count === 0;
        patchStatusNodes(id);
      }
    } catch {
      // Abaikan abort atau kegagalan ringan pada cek area kosong
    }
  }

  // Pelacakan progres & galat tile langsung dari event MapLibre
  if (typeof map.on === "function") {
    map.on("sourcedataloading", (ev: unknown) => {
      const id = overlayIdFromSource((ev as { sourceId?: unknown })?.sourceId);
      if (!id || !active.has(id)) return;
      const p = getProg(id);
      if (p.pending.size === 0 && !p.sourceLoading) {
        p.done = 0;
        p.total = 0;
        p.failed = 0;
        p.emptyArea = false;
      }
      const key = tileKeyOf(ev);
      if (key) {
        if (!p.pending.has(key)) {
          p.pending.add(key);
          p.total += 1;
        }
      } else {
        p.sourceLoading = true;
      }
      patchStatusNodes(id);
    });

    map.on("sourcedata", (ev: unknown) => {
      const e = ev as { sourceId?: unknown; isSourceLoaded?: boolean; tile?: { state?: string } };
      const id = overlayIdFromSource(e?.sourceId);
      if (!id || !active.has(id)) return;
      const p = getProg(id);
      const key = tileKeyOf(ev);
      if (key && p.pending.has(key)) {
        const st = e.tile?.state;
        if (!st || st === "loaded" || st === "errored" || st === "unloaded") {
          p.pending.delete(key);
          if (st === "errored") p.failed += 1;
          else p.done += 1;
        }
      }
      if (e.isSourceLoaded) {
        p.sourceLoading = false;
        if (p.pending.size > 0 && (!map.isSourceLoaded || map.isSourceLoaded(SRC_PREFIX + id))) {
          p.done += p.pending.size;
          p.pending.clear();
        }
        scheduleEmptyAreaCheck([id]);
      }
      patchStatusNodes(id);
    });

    map.on("sourcedataabort", (ev: unknown) => {
      const id = overlayIdFromSource((ev as { sourceId?: unknown })?.sourceId);
      if (!id || !active.has(id)) return;
      const p = getProg(id);
      const key = tileKeyOf(ev);
      if (key && p.pending.has(key)) {
        p.pending.delete(key);
        p.total = Math.max(p.done + p.failed, p.total - 1);
      } else if (!key) {
        p.sourceLoading = false;
      }
      patchStatusNodes(id);
    });

    map.on("error", (ev: unknown) => {
      const e = ev as { sourceId?: unknown };
      const id = overlayIdFromSource(e?.sourceId);
      if (!id || !active.has(id)) return;
      const p = getProg(id);
      const key = tileKeyOf(ev);
      if (key && p.pending.has(key)) {
        p.pending.delete(key);
      } else {
        p.sourceLoading = false;
      }
      p.failed += 1;
      if (p.total < p.done + p.failed) p.total = p.done + p.failed;
      patchStatusNodes(id);
    });

    map.on("zoom", () => {
      if (active.size) patchStatusNodes();
    });

    map.on("moveend", () => {
      if (!active.size) return;
      patchStatusNodes();
      scheduleEmptyAreaCheck();
    });
  }

  // Pilihan overlay kunjungan sebelumnya; id yang tidak dikenal (versi lama) dilewati
  const saved = loadSession().overlays;
  for (const o of Array.isArray(saved) ? saved : []) {
    const def = ESDM_OVERLAYS.find((d) => d.id === o?.id);
    if (!def) continue;
    active.add(def.id);
    if (Number.isFinite(o.opacity)) opacity.set(def.id, clampPct(o.opacity));
  }
  const persist = () => saveSession({ overlays: [...active].map((id) => ({ id, opacity: opacityOf(id) })) });

  let focusGeojson: EsdmFocusGeoJson | null = null;
  const FOCUS_SRC = "esdm-focus-src";
  const FOCUS_FILL = "esdm-focus-fill";
  const FOCUS_LINE = "esdm-focus-line";

  function applyFocus() {
    if (!styleReady(map)) return;
    const empty: EsdmFocusGeoJson = { type: "FeatureCollection", features: [] };
    const data = focusGeojson ?? empty;
    const existing = map.getSource(FOCUS_SRC) as maplibregl.GeoJSONSource | undefined;
    if (existing) {
      existing.setData(data as unknown as Parameters<maplibregl.GeoJSONSource["setData"]>[0]);
    } else if (focusGeojson) {
      map.addSource(FOCUS_SRC, { type: "geojson", data: data as unknown as Parameters<maplibregl.GeoJSONSource["setData"]>[0] });
      map.addLayer({
        id: FOCUS_FILL,
        type: "fill",
        source: FOCUS_SRC,
        paint: { "fill-color": "#f59e0b", "fill-opacity": 0.18 },
      });
      map.addLayer({
        id: FOCUS_LINE,
        type: "line",
        source: FOCUS_SRC,
        paint: { "line-color": "#b45309", "line-width": 3 },
      });
    }
  }

  function setFocusPolygon(fc: EsdmFocusGeoJson | null) {
    focusGeojson = fc;
    applyFocus();
  }

  function applyLayer(def: EsdmOverlayDef, forceReload = false) {
    if (!styleReady(map)) return;
    const srcId = SRC_PREFIX + def.id;
    const lyrId = LYR_PREFIX + def.id;
    if (!active.has(def.id)) {
      if (map.getLayer(lyrId)) map.setLayoutProperty(lyrId, "visibility", "none");
      return;
    }
    if (forceReload) {
      if (map.getLayer(lyrId)) map.removeLayer(lyrId);
      if (map.getSource(srcId)) map.removeSource(srcId);
    }
    const nonce = retryNonces.get(def.id) ?? 0;
    if (!map.getSource(srcId)) {
      const p = getProg(def.id);
      p.sourceLoading = !(def.minZoom && (typeof map.getZoom === "function" ? map.getZoom() : 10) < def.minZoom);
      map.addSource(srcId, {
        type: "raster",
        tiles: [buildOverlayTileUrl(def, nonce)],
        tileSize: 512,
        attribution: '© <a href="https://geoportal.esdm.go.id/" target="_blank" rel="noopener">Geoportal ESDM</a>',
      });
    }
    const alpha = opacityOf(def.id) / 100;
    if (!map.getLayer(lyrId)) {
      map.addLayer(
        { id: lyrId, type: "raster", source: srcId, minzoom: def.minZoom ?? 0, paint: { "raster-opacity": alpha, "raster-fade-duration": 150 } },
        firstOverlayAnchor(map),
      );
    } else {
      map.setLayoutProperty(lyrId, "visibility", "visible");
      map.setPaintProperty(lyrId, "raster-opacity", alpha);
      map.moveLayer(lyrId, firstOverlayAnchor(map));
    }
    void probeServiceHealth(def);
    scheduleEmptyAreaCheck([def.id]);
    patchStatusNodes(def.id);
  }

  function retry(id: EsdmOverlayId) {
    const def = ESDM_OVERLAYS.find((d) => d.id === id);
    if (!def || !active.has(id)) return;
    serviceHealth.delete(def.tileServiceUrl ?? def.serviceUrl);
    resetProg(id);
    retryNonces.set(id, (retryNonces.get(id) ?? 0) + 1);
    applyLayer(def, true);
    patchStatusNodes(id);
  }

  function refresh() {
    for (const id of active) applyLayer(ESDM_OVERLAYS.find((d) => d.id === id)!);
    applyFocus();
  }

  function toggle(id: EsdmOverlayId, force?: boolean): boolean {
    const next = force !== undefined ? force : !active.has(id);
    active.delete(id);
    resetProg(id);
    if (next) active.add(id);
    const def = ESDM_OVERLAYS.find((d) => d.id === id);
    if (def) applyLayer(def);
    persist();
    onChange();
    return next;
  }

  function setOpacity(id: EsdmOverlayId, pct: number) {
    opacity.set(id, clampPct(pct));
    const lyrId = LYR_PREFIX + id;
    if (styleReady(map) && map.getLayer(lyrId)) map.setPaintProperty(lyrId, "raster-opacity", opacityOf(id) / 100);
  }

  function clearAll() {
    const ids = [...active];
    active.clear();
    for (const id of ids) {
      resetProg(id);
      applyLayer(ESDM_OVERLAYS.find((d) => d.id === id)!);
    }
    persist();
    onChange();
  }

  function rowHtml(d: EsdmOverlayDef, isEn: boolean): string {
    const on = active.has(d.id);
    const name = esc(isEn ? d.nameEn : d.nameId);
    const stHtml = on ? formatOverlayStatusHtml(d.id, statusOf(d.id)) : "";
    const statusBar = on
      ? `<div class="esdm-status" data-esdm-status="${d.id}" role="status" aria-live="polite"${stHtml ? "" : " hidden"}>${stHtml}</div>`
      : "";
    const slider = on
      ? `<div class="esdm-row-op">
          <input type="range" data-esdm-op="${d.id}" min="10" max="100" step="5" value="${opacityOf(d.id)}" aria-label="${esc(t("esdmOpacity"))}: ${name}" title="${esc(t("esdmOpacity"))}" />
          <output>${opacityOf(d.id)}%</output>
        </div>`
      : "";
    return `<div class="esdm-row${on ? " is-on" : ""}">
      <label class="esdm-item${on ? " is-on" : ""}">
        <input type="checkbox" data-esdm="${d.id}" ${on ? "checked" : ""} />
        <span class="esdm-dot" style="background:${d.dot}" aria-hidden="true"></span>
        <span class="esdm-meta"><b>${name}</b><small>${esc(isEn ? d.tagEn : d.tagId)}</small></span>
      </label>${statusBar}${slider}
    </div>`;
  }

  function renderCheckboxes(containers: HTMLElement[]) {
    const isEn = getLang() === "en";
    for (const el of containers) {
      mountedContainers.add(el);
      // Render ulang mengganti isi: pertahankan grup yang terbuka dan fokus keyboard
      const first = !el.firstElementChild;
      const open = new Set([...el.querySelectorAll<HTMLElement>("details[open]")].map((d) => d.dataset.esdmGroup));
      const focused = el.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.esdm : undefined;
      el.innerHTML = ESDM_GROUPS.map((g) => {
        const defs = ESDM_OVERLAYS.filter((d) => d.group === g.id);
        const n = defs.filter((d) => active.has(d.id)).length;
        const isOpen = first ? n > 0 : open.has(g.id);
        return `<details class="esdm-group" data-esdm-group="${g.id}"${isOpen ? " open" : ""}>
          <summary><span>${esc(isEn ? g.nameEn : g.nameId)}</span>${n ? `<b class="overlay-badge">${n}</b>` : `<small>${defs.length}</small>`}</summary>
          <div class="esdm-group-body">${defs.map((d) => rowHtml(d, isEn)).join("")}</div>
        </details>`;
      }).join("");
      el.querySelectorAll<HTMLInputElement>("input[data-esdm]").forEach((cb) => {
        cb.addEventListener("change", () => {
          toggle(cb.dataset.esdm as EsdmOverlayId, cb.checked);
        });
      });
      el.querySelectorAll<HTMLInputElement>("input[data-esdm-op]").forEach((range) => {
        const id = range.dataset.esdmOp as EsdmOverlayId;
        range.addEventListener("input", () => {
          setOpacity(id, Number(range.value));
          // Slider yang sama ada di sidebar dan popover
          document.querySelectorAll<HTMLInputElement>(`input[data-esdm-op="${id}"]`).forEach((other) => {
            other.value = String(opacityOf(id));
            (other.nextElementSibling as HTMLElement).textContent = `${opacityOf(id)}%`;
          });
        });
        range.addEventListener("change", persist);
      });
      if (!el.dataset.esdmRetryWired) {
        el.dataset.esdmRetryWired = "1";
        el.addEventListener("click", (ev) => {
          const btn = (ev.target as HTMLElement | null)?.closest<HTMLButtonElement>("button[data-esdm-retry]");
          if (!btn) return;
          ev.preventDefault();
          ev.stopPropagation();
          retry(btn.dataset.esdmRetry as EsdmOverlayId);
        });
      }
      if (focused) el.querySelector<HTMLElement>(`input[data-esdm="${focused}"]`)?.focus();
    }
  }

  function renderLegends(containers: HTMLElement[]) {
    const html = renderActiveLegendHtml([...active].reverse());
    for (const el of containers) {
      el.innerHTML = html;
      el.hidden = !html;
    }
  }

  return {
    toggle,
    retry,
    statusOf,
    clearAll,
    refresh,
    activeIds: () => [...active],
    count: () => active.size,
    isActive: (id: EsdmOverlayId) => active.has(id),
    isAnyActive: () => active.size > 0,
    renderCheckboxes,
    renderLegends,
    setFocusPolygon,
  };
}
