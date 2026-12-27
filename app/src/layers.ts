// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Orebit (Ghozian Islam Karami)
import type maplibregl from "maplibre-gl";
import type { DataDrivenPropertyValueSpecification, ExpressionSpecification } from "maplibre-gl";
import { CONFIG } from "./config";
import type { ConfidenceFilter } from "./state";
import {
  LITH_CLASSES,
  macrostratLithColor,
  macrostratLithColorCoarse,
  orebitLithColor,
  orebitLithColorCoarse,
} from "./lithology";
import { PERIODS } from "./timescale";

export type ColorMode = "age" | "lith";

export const FINE_ZOOM = 11;
export const isFineZoom = (zoom: number): boolean => zoom >= FINE_ZOOM;
const zoomRamp = (...stops: number[]) => ["interpolate", ["linear"], ["zoom"], ...stops] as unknown as ExpressionSpecification;
/**
 * Serah terima Macrostrat (z0-5) ke Orebit (z6+). Orebit muncul dulu, baru Macrostrat memudar, supaya peta tidak
 * pernah kosong di antaranya. Tile carto Macrostrat untuk Indonesia kosong mulai z6, jadi tile z5 diperbesar.
 */
const MS_TILE_MAXZOOM = 5;
const MS_END_ZOOM = 7.2;
const msRange = CONFIG.orebitTiles ? { maxzoom: MS_END_ZOOM } : {};
const obZoomFade = zoomRamp(6, 0, 6.7, 0.88);
const msZoomFadeOut: ExpressionSpecification = CONFIG.orebitTiles
  ? zoomRamp(6.4, 0.78, MS_END_ZOOM, 0)
  : (0.78 as unknown as ExpressionSpecification);
/** Batas unit: tipis saat jauh, menebal saat dekat, tegas pada unit di bawah kursor (feature-state "hover"). */
const edgePaint = (stops: [zoom: number, opacity: number, width: number][]) => {
  const ramp = (hover: number, pick: 1 | 2) =>
    ["interpolate", ["linear"], ["zoom"], ...stops.flatMap((s) => [s[0], ["case", ["boolean", ["feature-state", "hover"], false], hover, s[pick]]])] as unknown as ExpressionSpecification;
  return { "line-color": "#1F2B33", "line-opacity": ramp(0.95, 1), "line-width": ramp(1.8, 2) };
};

const MS = "macrostrat";
const OB = "orebit";

export const QUERY_LAYERS = ["ob-units", "ms-units"];

/**
 * True once the style JSON is parsed. Unlike map.isStyleLoaded(), this stays true while tiles are
 * still loading, so layer queries and overlay updates do not silently skip during pans/zooms.
 */
export const styleReady = (map: maplibregl.Map): boolean =>
  Boolean((map as unknown as { style?: { _loaded?: boolean } }).style?._loaded);

function firstSymbolLayer(map: maplibregl.Map): string | undefined {
  return map.getStyle().layers?.find((l) => l.type === "symbol")?.id;
}

export function addGeologyLayers(map: maplibregl.Map) {
  const before = firstSymbolLayer(map);

  if (!map.getSource(MS)) {
    map.addSource(MS, {
      type: "vector",
      tiles: [CONFIG.macrostratTiles],
      minzoom: 0,
      maxzoom: MS_TILE_MAXZOOM,
      promoteId: { units: "map_id" },
      attribution:
        '<a href="https://macrostrat.org" target="_blank" rel="noopener">Macrostrat</a> (CC-BY 4.0) dan penyedia data asli',
    });
  }

  if (!map.getLayer("ms-units")) {
    map.addLayer(
      {
        id: "ms-units",
        type: "fill",
        source: MS,
        "source-layer": "units",
        ...msRange,
        paint: {
          "fill-color": msAgeColor,
          "fill-opacity": 0.78,
          "fill-color-transition": { duration: 420, delay: 0 },
        },
      },
      before,
    );
  }
  if (!map.getLayer("ms-units-edge")) {
    map.addLayer(
      {
        id: "ms-units-edge",
        type: "line",
        source: MS,
        "source-layer": "units",
        ...msRange,
        paint: edgePaint(CONFIG.orebitTiles ? [[3, 0.08, 0.3], [6, 0.18, 0.4], [6.8, 0, 0.4]] : [[3, 0.08, 0.3], [6, 0.18, 0.4]]),
      },
      before,
    );
  }
  if (!map.getLayer("ms-lines")) {
    map.addLayer(
      {
        id: "ms-lines",
        type: "line",
        source: MS,
        "source-layer": "lines",
        ...msRange,
        layout: { "line-join": "round" },
        paint: {
          "line-color": lineColor,
          "line-width": lineWidth(4, 0.5, 12, 1.6),
          "line-opacity": CONFIG.orebitTiles ? zoomRamp(6, 0.7, 6.8, 0) : 0.75,
        },
      },
      before,
    );
  }

  if (CONFIG.orebitTiles && !map.getSource(OB)) {
    map.addSource(OB, {
      type: "vector",
      url: `pmtiles://${CONFIG.orebitTiles}`,
      promoteId: { units: "poly_id" },
      attribution:
        'Data Peta Geologi 1:250.000 © <a href="https://geologi.esdm.go.id/geomap" target="_blank" rel="noopener">Pusat Survei Geologi, Badan Geologi</a>; diolah oleh Orebit',
    });
    map.addLayer(
      {
        id: "ob-units",
        type: "fill",
        source: OB,
        "source-layer": "units",
        minzoom: CONFIG.orebitMinZoom,
        paint: {
          "fill-color": ["coalesce", ["get", "color_hex"], "#D9DEE1"],
          "fill-opacity": obZoomFade,
          "fill-color-transition": { duration: 420, delay: 0 },
        },
      },
      before,
    );
    map.addLayer(
      {
        id: "ob-units-edge",
        type: "line",
        source: OB,
        "source-layer": "units",
        minzoom: CONFIG.orebitMinZoom,
        layout: { "line-join": "round" },
        paint: edgePaint([[6, 0, 0.3], [7, 0.12, 0.35], [9, 0.3, 0.5], [12, 0.45, 0.7], [16, 0.55, 1.2]]),
      },
      before,
    );
    map.addLayer(
      {
        id: "ob-lines",
        type: "line",
        source: OB,
        "source-layer": "lines",
        minzoom: CONFIG.orebitMinZoom,
        layout: { "line-join": "round" },
        paint: {
          "line-color": lineColor,
          // Sesar dan kontak sangat rapat pada skala regional: samar saat jauh, penuh mulai z11
          "line-width": lineWidth(6, 0.35, 8, 0.65, 11, 1.2, 16, 2.4),
          "line-dasharray": lineDash,
          "line-opacity": zoomRamp(6, 0, 7, 0.4, 9, 0.75, 11, 1),
        },
      },
      before,
    );
  }

  // Unit terpilih: garis gelap di atas halo putih, terbaca di atas semua warna geologi maupun citra satelit
  for (const [source, key, none] of [[MS, "map_id", -1], [OB, "poly_id", ""]] as const) {
    if (source === OB && !CONFIG.orebitTiles) continue;
    const prefix = source === OB ? "ob" : "ms";
    for (const [suffix, color, width] of [["-halo", "#FFFFFF", 6], ["", "#0B2A33", 2.6]] as const) {
      const id = `${prefix}-selected${suffix}`;
      if (map.getLayer(id)) continue;
      map.addLayer(
        {
          id,
          type: "line",
          source,
          "source-layer": "units",
          ...(source === MS ? msRange : {}),
          filter: ["==", ["get", key], none],
          layout: { "line-join": "round", "line-cap": "round" },
          paint: { "line-color": color, "line-width": width },
        },
        before,
      );
    }
  }
}

/**
 * Warna periode ICS yang sama dengan legenda dan data Orebit. Batas umur Macrostrat memakai chart ICS lama
 * (2,588; 145; 541 Ma), jadi umur dasar dikurangi 1,5% agar tidak melompat ke periode yang lebih tua.
 */
export const msAgeColor: ExpressionSpecification = [
  "case",
  ["has", "best_age_bottom"],
  [
    "step",
    ["*", 0.985, ["to-number", ["get", "best_age_bottom"], 0]],
    PERIODS[0].color,
    ...PERIODS.slice(1).flatMap((p) => [p.top, p.color]),
  ],
  ["coalesce", ["get", "color"], "#D9DEE1"],
] as unknown as ExpressionSpecification;
const obAgeColor: ExpressionSpecification = [
  "interpolate",
  ["linear"],
  ["zoom"],
  FINE_ZOOM - 0.5,
  ["coalesce", ["get", "color_hex_coarse"], ["get", "color_hex"], "#D9DEE1"],
  FINE_ZOOM + 0.5,
  ["coalesce", ["get", "color_hex"], "#D9DEE1"],
] as unknown as ExpressionSpecification;
const msLithColor: ExpressionSpecification = [
  "interpolate",
  ["linear"],
  ["zoom"],
  FINE_ZOOM - 0.5,
  macrostratLithColorCoarse,
  FINE_ZOOM + 0.5,
  macrostratLithColor,
] as unknown as ExpressionSpecification;
const obLithColor: ExpressionSpecification = [
  "interpolate",
  ["linear"],
  ["zoom"],
  FINE_ZOOM - 0.5,
  orebitLithColorCoarse,
  FINE_ZOOM + 0.5,
  orebitLithColor,
] as unknown as ExpressionSpecification;

/** Warna garis struktur, dipakai layer peta dan legendanya. */
export const LINE_COLOR = { fault: "#B42318", fold: "#6D28D9", lineament: "#475569", contact: "#1F2B33" } as const;
const lineText = ["downcase", ["concat", ["coalesce", ["get", "line_type"], ""], " ", ["coalesce", ["get", "type"], ""]]];
const hasAny = (...words: string[]) => ["any", ...words.map((w) => ["in", w, lineText])];
/** Urutan sama dengan structureKind() di section_model.ts. */
const byLineKind = (contact: unknown, lineament: unknown, fold: unknown, fault: unknown) => [
  "case",
  hasAny("kontak", "contact"), contact,
  hasAny("kelurusan", "lineament"), lineament,
  hasAny("lipat", "fold", "anticlin", "antiklin", "synclin", "sinklin"), fold,
  hasAny("sesar", "fault", "thrust", "subduk", "subduct"), fault,
  contact,
];
const lineColor = byLineKind(LINE_COLOR.contact, LINE_COLOR.lineament, LINE_COLOR.fold, LINE_COLOR.fault) as unknown as ExpressionSpecification;
/** Sesar dan lipatan lebih tebal daripada kontak dan kelurusan pada zoom yang sama. */
const lineWidth = (...stops: number[]) =>
  ["interpolate", ["linear"], ["zoom"], ...stops.map((v, i): unknown => (i % 2 ? byLineKind(v * 0.75, v * 0.85, v * 1.25, v * 1.35) : v))] as unknown as DataDrivenPropertyValueSpecification<number>;
const lineDash = [
  "case",
  hasAny("kelurusan", "lineament"), ["literal", [5, 3]],
  ["==", ["get", "certainty"], "inferred"], ["literal", [3, 2]],
  ["literal", [1, 0]],
] as unknown as DataDrivenPropertyValueSpecification<number[]>;

export function setColorMode(map: maplibregl.Map, mode: ColorMode) {
  try {
    if (map.getLayer("ms-units")) {
      map.setPaintProperty("ms-units", "fill-color", mode === "age" ? msAgeColor : msLithColor);
    }
    if (map.getLayer("ob-units")) {
      map.setPaintProperty("ob-units", "fill-color", mode === "age" ? obAgeColor : obLithColor);
    }
  } catch {
    // Style belum siap; akan diterapkan saat style.load
  }
}

function lithMatchExpr(lithFilter: string | undefined, isOrebit: boolean): ExpressionSpecification | boolean {
  if (!lithFilter) return true;
  const parentGroups = new Set(["sedimentary", "igneous", "metamorphic", "mixed"]);
  if (isOrebit) {
    return parentGroups.has(lithFilter)
      ? (["==", ["get", "lith_parent"], lithFilter] as unknown as ExpressionSpecification)
      : (["==", ["get", "lith_class"], lithFilter] as unknown as ExpressionSpecification);
  }
  const matchingClasses = parentGroups.has(lithFilter)
    ? LITH_CLASSES.filter((c) => {
        if (lithFilter === "sedimentary") return ["unconsolidated", "carbonate", "siliciclastic"].includes(c.id);
        if (lithFilter === "igneous") return ["volcanic", "plutonic_felsic", "plutonic_mafic"].includes(c.id);
        if (lithFilter === "metamorphic") return c.id === "metamorphic";
        return c.id === "melange";
      })
    : LITH_CLASSES.filter((c) => c.id === lithFilter);
  const kws = matchingClasses.flatMap((c) => [...c.keywords]);
  if (!kws.length) return true;
  return ["any", ...kws.map((k) => ["in", k, ["downcase", ["coalesce", ["get", "lith"], ""]]])] as unknown as ExpressionSpecification;
}

function confMatchExpr(confFilter: ConfidenceFilter | undefined): ExpressionSpecification | boolean {
  if (!confFilter || confFilter === "all") return true;
  if (confFilter === "curated") {
    return ["==", ["coalesce", ["get", "confidence"], "auto"], "curated"] as unknown as ExpressionSpecification;
  }
  return ["in", ["coalesce", ["get", "confidence"], "auto"], ["literal", ["auto", "flagged"]]] as unknown as ExpressionSpecification;
}

export interface FilterOptions {
  ageMin: number;
  ageMax: number;
  lithFilter?: string;
  confFilter?: ConfidenceFilter;
  opacity: number;
}

export function applyGeologyFilters(map: maplibregl.Map, opts: FilterOptions) {
  try {
    const { ageMin, ageMax, lithFilter, confFilter = "all", opacity } = opts;
    if (opacity <= 0) {
      setGeologyVisible(map, false);
      return;
    }

    if (map.getLayer("ms-units")) {
      const conds: unknown[] = [
        [">=", ["to-number", ["coalesce", ["get", "best_age_bottom"], 9999]], ageMin],
        ["<=", ["to-number", ["coalesce", ["get", "best_age_top"], 0]], ageMax],
      ];
      const lithExpr = lithMatchExpr(lithFilter, false);
      if (lithExpr !== true) conds.push(lithExpr);
      const vis = CONFIG.orebitTiles ? (["*", msZoomFadeOut, opacity] as unknown as ExpressionSpecification) : 0.78 * opacity;
      const dim = CONFIG.orebitTiles ? (["*", msZoomFadeOut, 0.1 * opacity] as unknown as ExpressionSpecification) : 0.08 * opacity;
      const expr = ["case", ["all", ...conds], vis, dim] as unknown as ExpressionSpecification;
      map.setPaintProperty("ms-units", "fill-opacity", expr);
    }

    if (map.getLayer("ob-units")) {
      const conds: unknown[] = [
        [">=", ["to-number", ["coalesce", ["get", "age_base_ma"], 9999]], ageMin],
        ["<=", ["to-number", ["coalesce", ["get", "age_top_ma"], 0]], ageMax],
      ];
      const lithExpr = lithMatchExpr(lithFilter, true);
      if (lithExpr !== true) conds.push(lithExpr);
      const confExpr = confMatchExpr(confFilter);
      if (confExpr !== true) conds.push(confExpr);
      const visible = ["*", obZoomFade, opacity];
      const dimmed = ["*", obZoomFade, 0.08 * opacity];
      const expr = ["case", ["all", ...conds], visible, dimmed] as unknown as ExpressionSpecification;
      map.setPaintProperty("ob-units", "fill-opacity", expr);
    }

    setGeologyVisible(map, true);
  } catch {
    // Style belum siap; akan diterapkan saat style.load
  }
}

export function setAgeFilter(map: maplibregl.Map, min: number, max: number, opacity = 1) {
  applyGeologyFilters(map, { ageMin: min, ageMax: max, opacity });
}

export function setGeologyVisible(map: maplibregl.Map, visible: boolean) {
  try {
    const vis = visible ? "visible" : "none";
    for (const id of ["ms-units", "ms-units-edge", "ob-units", "ob-units-edge", "ms-selected-halo", "ms-selected", "ob-selected-halo", "ob-selected"]) {
      if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", vis);
    }
  } catch {
    // Style belum siap
  }
}

export function setLinesVisible(map: maplibregl.Map, visible: boolean) {
  try {
    for (const id of ["ms-lines", "ob-lines"]) {
      if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", visible ? "visible" : "none");
    }
  } catch {
    // Style belum siap
  }
}

export function highlight(map: maplibregl.Map, feature: maplibregl.MapGeoJSONFeature | null) {
  const msId = feature?.source === MS ? (feature.properties.map_id as number) : -1;
  const obId = feature?.source === OB ? (feature.properties.poly_id as string) : "";
  try {
    for (const suffix of ["", "-halo"]) {
      if (map.getLayer(`ms-selected${suffix}`)) map.setFilter(`ms-selected${suffix}`, ["==", ["get", "map_id"], msId]);
      if (map.getLayer(`ob-selected${suffix}`)) map.setFilter(`ob-selected${suffix}`, ["==", ["get", "poly_id"], obId]);
    }
  } catch {
    // Style belum siap
  }
}

let hovered: { source: string; sourceLayer: string; id: string | number } | null = null;

/** Tebalkan batas unit di bawah kursor; null = lepaskan. */
export function hoverUnit(map: maplibregl.Map, feature: maplibregl.MapGeoJSONFeature | null) {
  const next = feature?.id === undefined ? null : { source: feature.source, sourceLayer: "units", id: feature.id };
  if (next?.source === hovered?.source && next?.id === hovered?.id) return;
  if (hovered && map.getSource(hovered.source)) map.setFeatureState(hovered, { hover: false });
  hovered = next;
  if (hovered) map.setFeatureState(hovered, { hover: true });
}
