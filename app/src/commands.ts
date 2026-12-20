// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Orebit (Ghozian Islam Karami)
/**
 * Unified Orebit Commands Registry (`window.GeoAtlasCommands` & `window.OrebitCommands`)
 * for programmatic AI / MCP inspection, regional geology search, and exploration handoff.
 */
import { CONFIG, REGIONS } from "./config";
import { getLoadedNationalUnits, loadNationalIndex, searchNationalIndex, type NationalUnit } from "./search";
import type { AppState, ConfidenceFilter } from "./state";
import { attitudeText, kindOf, loadWaypoints, type Waypoint } from "./waypoints";

export interface CommandParamSpec {
  type: "string" | "number" | "integer" | "boolean" | "array";
  description: string;
  required?: boolean;
}

export interface CommandDescriptor {
  name: string;
  kind: "read" | "act";
  title: string;
  params: Record<string, CommandParamSpec>;
}

export type CommandResult =
  | { ok: true; data: Record<string, unknown> }
  | { ok: false; error: string; hint?: string };

export interface GeoAtlasCommandContext {
  getViewport: () => {
    center: { lng: number; lat: number };
    zoom: number;
    pitch: number;
    bearing: number;
    bounds: [number, number, number, number];
  };
  getState: () => AppState;
  jumpRegion: (regionId: string) => boolean;
  updateFilters: (patch: {
    mode?: "age" | "lith";
    ageMin?: number;
    ageMax?: number;
    lithFilter?: string | null;
    confFilter?: ConfidenceFilter;
  }) => void;
  getActiveUnit: () => Record<string, unknown> | null;
  selectUnit?: (unit: NationalUnit) => void;
  setBasemap?: (basemap?: "light" | "dark" | "topo" | "satellite", lines?: boolean) => void;
  getUnits?: () => Promise<readonly NationalUnit[]>;
  getWaypoints?: () => readonly Waypoint[];
}

function ok(data: Record<string, unknown>): CommandResult {
  return { ok: true, data };
}

function fail(error: string, hint?: string): CommandResult {
  return hint ? { ok: false, error, hint } : { ok: false, error };
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === "object" && !Array.isArray(v);
}

function bboxIntersects(a: readonly [number, number, number, number], b: readonly [number, number, number, number]): boolean {
  return a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];
}

function parseBboxArg(raw: unknown): [number, number, number, number] | null {
  if (!Array.isArray(raw) || raw.length !== 4) return null;
  const nums = raw.map((x) => Number(x));
  if (nums.some((n) => !Number.isFinite(n))) return null;
  if (nums[0] > nums[2] || nums[1] > nums[3]) return null;
  return [nums[0], nums[1], nums[2], nums[3]];
}

export function createGeoAtlasCommands(ctx: GeoAtlasCommandContext) {
  const loadUnits = ctx.getUnits ?? (async () => {
    const cached = getLoadedNationalUnits();
    return cached.length ? cached : loadNationalIndex();
  });
  const readWps = ctx.getWaypoints ?? (() => loadWaypoints());

  const specs: Record<string, {
    kind: "read" | "act";
    title: string;
    params: Record<string, CommandParamSpec>;
    run: (args: Record<string, unknown>) => Promise<CommandResult>;
  }> = {
    "map.viewport": {
      kind: "read",
      title: "Return current map viewport, bounding box, active region, and stratigraphic/lithology filters",
      params: {},
      async run() {
        const vp = ctx.getViewport();
        const st = ctx.getState();
        return ok({
          app: "orebit-geoatlas",
          crs: "EPSG:4326",
          equal_area_crs: "EPSG:6933",
          viewport: vp,
          state: {
            mode: st.mode,
            ageMin: st.ageMin,
            ageMax: st.ageMax,
            lithFilter: st.lithFilter ?? null,
            confFilter: st.confFilter,
            region: st.region ?? "all",
            basemap: st.basemap,
            lines: st.lines,
            view3d: Boolean(st.view3d),
            geologyOpacity: st.geologyOpacity,
          },
          available_regions: REGIONS.map((r) => ({ id: r.id, labelEn: r.labelEn, bbox: r.bbox })),
        });
      },
    },

    "map.jumpRegion": {
      kind: "act",
      title: "Fit the map viewport to one of Indonesia's 8 national archipelago regions (or all)",
      params: {
        region: {
          type: "string",
          description: "Region id: all, sumatra, babel, jawa, balinusra, kalimantan, sulawesi, maluku, or papua.",
          required: true,
        },
      },
      async run(args) {
        const region = typeof args.region === "string" ? args.region.trim().toLowerCase() : "";
        if (!region) return fail('Argument "region" is required.');
        if (!ctx.jumpRegion(region)) {
          return fail(
            `Unknown region "${region}".`,
            `Choose one of: ${REGIONS.map((r) => r.id).join(", ")}.`,
          );
        }
        return ok({ region, viewport: ctx.getViewport() });
      },
    },

    "map.setFilter": {
      kind: "act",
      title: "Set colour mode (age/lith), geological age window (Ma), lithology class, or confidence filter",
      params: {
        mode: { type: "string", description: 'Colour mode: "age" or "lith".' },
        ageMin: { type: "number", description: "Minimum/top geological age in Ma (>= 0)." },
        ageMax: { type: "number", description: `Maximum/base geological age in Ma (<= ${CONFIG.ageMaxMa}).` },
        lithFilter: { type: "string", description: "Lithology class filter (empty string clears filter)." },
        confFilter: { type: "string", description: 'Confidence filter: "all", "curated", or "review".' },
      },
      async run(args) {
        const patch: Parameters<GeoAtlasCommandContext["updateFilters"]>[0] = {};
        if (args.mode !== undefined) {
          if (args.mode !== "age" && args.mode !== "lith") return fail('Argument "mode" must be "age" or "lith".');
          patch.mode = args.mode;
        }
        if (args.ageMin !== undefined) {
          const v = Number(args.ageMin);
          if (!Number.isFinite(v) || v < 0) return fail('Argument "ageMin" must be a non-negative number.');
          patch.ageMin = v;
        }
        if (args.ageMax !== undefined) {
          const v = Number(args.ageMax);
          if (!Number.isFinite(v) || v < 0) return fail('Argument "ageMax" must be a non-negative number.');
          patch.ageMax = v;
        }
        if (args.lithFilter !== undefined) {
          if (args.lithFilter !== null && typeof args.lithFilter !== "string") {
            return fail('Argument "lithFilter" must be a string or null.');
          }
          patch.lithFilter = args.lithFilter ? args.lithFilter.trim() : null;
        }
        if (args.confFilter !== undefined) {
          if (args.confFilter !== "all" && args.confFilter !== "curated" && args.confFilter !== "review") {
            return fail('Argument "confFilter" must be "all", "curated", or "review".');
          }
          patch.confFilter = args.confFilter;
        }
        ctx.updateFilters(patch);
        const st = ctx.getState();
        return ok({
          mode: st.mode,
          ageMin: st.ageMin,
          ageMax: st.ageMax,
          lithFilter: st.lithFilter ?? null,
          confFilter: st.confFilter,
        });
      },
    },

    "map.setBasemap": {
      kind: "act",
      title: "Switch map basemap (light, dark, topo, satellite) or toggle geological structure lines",
      params: {
        basemap: { type: "string", description: 'Basemap style: "light", "dark", "topo", or "satellite".' },
        lines: { type: "boolean", description: "Show or hide mapped fault and contact lines." },
      },
      async run(args) {
        let base: "light" | "dark" | "topo" | "satellite" | undefined;
        if (args.basemap !== undefined) {
          if (args.basemap !== "light" && args.basemap !== "dark" && args.basemap !== "topo" && args.basemap !== "satellite") {
            return fail('Argument "basemap" must be "light", "dark", "topo", or "satellite".');
          }
          base = args.basemap;
        }
        let lines: boolean | undefined;
        if (args.lines !== undefined) {
          if (typeof args.lines !== "boolean") return fail('Argument "lines" must be a boolean.');
          lines = args.lines;
        }
        if (base === undefined && lines === undefined) {
          return fail('Provide at least one of "basemap" or "lines".');
        }
        if (ctx.setBasemap) ctx.setBasemap(base, lines);
        const st = ctx.getState();
        return ok({ basemap: st.basemap, lines: st.lines });
      },
    },

    "units.search": {
      kind: "read",
      title: "Search deterministic 8-region Indonesian geological formations by symbol, name, lithology, or age",
      params: {
        query: { type: "string", description: "Search term (at least 2 characters, e.g. 'Granit Klabat', 'TRJKG', 'batugamping').", required: true },
        limit: { type: "integer", description: "Maximum number of matching units to return (1-50, default 10)." },
      },
      async run(args) {
        const q = typeof args.query === "string" ? args.query.trim() : "";
        if (q.length < 2) return fail('Argument "query" must be at least 2 characters.');
        const lim = args.limit === undefined ? 10 : Number(args.limit);
        if (!Number.isInteger(lim) || lim < 1 || lim > 50) {
          return fail('Argument "limit" must be an integer between 1 and 50.');
        }
        const all = await loadUnits();
        const hits = searchNationalIndex(all, q, lim);
        return ok({
          query: q,
          total_indexed: all.length,
          count: hits.length,
          units: hits.map((u) => ({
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
            confidence: u.confidence,
            area_km2: u.area_km2,
            bbox: u.bbox,
            description: u.description ?? "",
          })),
        });
      },
    },

    "units.select": {
      kind: "act",
      title: "Select a geological unit by unit_id or symbol, fly the map to its bounding box, and inspect its details",
      params: {
        unit_id: { type: "string", description: "Unit ID or map symbol (e.g. 'TRJKG', 'PUK', 'Tmme').", required: true },
      },
      async run(args) {
        const needle = typeof args.unit_id === "string" ? args.unit_id.trim().toLowerCase() : "";
        if (!needle) return fail('Argument "unit_id" is required.');
        const all = await loadUnits();
        const exact = all.find(
          (u) => u.unit_id.toLowerCase() === needle || u.symbol.toLowerCase() === needle,
        );
        const unit = exact ?? searchNationalIndex(all, needle, 1)[0];
        if (!unit) return fail(`Geological unit "${args.unit_id}" not found in national index.`);
        if (ctx.selectUnit) ctx.selectUnit(unit);
        return ok({
          selected: true,
          unit: {
            unit_id: unit.unit_id,
            symbol: unit.symbol,
            formation: unit.formation,
            region: unit.region,
            lith_class: unit.lith_class,
            lith_detail: unit.lith_detail,
            age_top_ma: unit.age_top_ma,
            age_base_ma: unit.age_base_ma,
            interval_top: unit.interval_top,
            interval_base: unit.interval_base,
            confidence: unit.confidence,
            area_km2: unit.area_km2,
            bbox: unit.bbox,
            description: unit.description ?? "",
          },
        });
      },
    },

    "units.active": {
      kind: "read",
      title: "Return the currently inspected geological unit or polygon feature",
      params: {},
      async run() {
        const active = ctx.getActiveUnit();
        return ok({ has_selection: Boolean(active), unit: active });
      },
    },

    "waypoints.list": {
      kind: "read",
      title: "List saved field waypoints and strike/dip structural measurements (optionally within bbox)",
      params: {
        bbox: { type: "array", description: "Optional [lonMin, latMin, lonMax, latMax] WGS84 filter." },
      },
      async run(args) {
        let box: [number, number, number, number] | null = null;
        if (args.bbox !== undefined) {
          box = parseBboxArg(args.bbox);
          if (!box) return fail('Argument "bbox" must be [lonMin, latMin, lonMax, latMax].');
        }
        const wps = readWps().filter((w) =>
          !box || (w.lng >= box[0] && w.lng <= box[2] && w.lat >= box[1] && w.lat <= box[3]),
        );
        return ok({
          count: wps.length,
          waypoints: wps.map((w) => ({
            id: w.id,
            name: w.name,
            kind: kindOf(w),
            structType: w.structType ?? null,
            strike: w.strike ?? null,
            dip: w.dip ?? null,
            attitude: attitudeText(w) || null,
            lat: w.lat,
            lng: w.lng,
            elevM: w.elevM,
            unit: w.unit,
            symbol: w.symbol,
            note: w.note,
            time: w.time,
          })),
        });
      },
    },

    "handoff.bboxPackage": {
      kind: "read",
      title: "Build an Exploration-to-Resource/Reserve handoff summary (formations + structural waypoints in bbox) for GeoSuite & PitOpt",
      params: {
        bbox: { type: "array", description: "Optional [lonMin, latMin, lonMax, latMax] WGS84; defaults to current viewport." },
        limit: { type: "integer", description: "Max geological units to include (1-100, default 25)." },
      },
      async run(args) {
        const box = args.bbox !== undefined ? parseBboxArg(args.bbox) : ctx.getViewport().bounds;
        if (!box) return fail('Argument "bbox" must be [lonMin, latMin, lonMax, latMax].');
        const lim = args.limit === undefined ? 25 : Number(args.limit);
        if (!Number.isInteger(lim) || lim < 1 || lim > 100) {
          return fail('Argument "limit" must be an integer between 1 and 100.');
        }
        const allUnits = await loadUnits();
        const matchingUnits = allUnits
          .filter((u) => Array.isArray(u.bbox) && u.bbox.length === 4 && bboxIntersects(u.bbox, box))
          .sort((a, b) => b.area_km2 - a.area_km2);
        const wps = readWps().filter(
          (w) => w.lng >= box[0] && w.lng <= box[2] && w.lat >= box[1] && w.lat <= box[3],
        );
        return ok({
          schema: "orebit-handoff-v1",
          source_app: "orebit-geoatlas",
          crs: "EPSG:4326",
          equal_area_crs: "EPSG:6933",
          bbox: box,
          units_total_matching: matchingUnits.length,
          units: matchingUnits.slice(0, lim).map((u) => ({
            unit_id: u.unit_id,
            symbol: u.symbol,
            formation: u.formation,
            region: u.region,
            lith_class: u.lith_class,
            lith_detail: u.lith_detail,
            age_top_ma: u.age_top_ma,
            age_base_ma: u.age_base_ma,
            confidence: u.confidence,
            area_km2: u.area_km2,
          })),
          waypoints_count: wps.length,
          waypoints: wps.map((w) => ({
            name: w.name,
            kind: kindOf(w),
            structType: w.structType ?? null,
            strike: w.strike ?? null,
            dip: w.dip ?? null,
            lat: w.lat,
            lng: w.lng,
            elevM: w.elevM,
            unit: w.unit,
            symbol: w.symbol,
          })),
        });
      },
    },
  };

  function list(): CommandDescriptor[] {
    return Object.entries(specs).map(([name, s]) => ({
      name,
      kind: s.kind,
      title: s.title,
      params: s.params,
    }));
  }

  async function run(name: string, args?: Record<string, unknown>): Promise<CommandResult> {
    if (typeof name !== "string" || !name.trim()) {
      return fail("Command name must be a non-empty string.");
    }
    const clean = name.trim();
    const spec = Object.prototype.hasOwnProperty.call(specs, clean) ? specs[clean] : undefined;
    if (!spec) {
      return fail(`Unknown or unsupported command: "${clean}".`, "Choose a command from GeoAtlasCommands.list().");
    }
    let safeArgs: Record<string, unknown> = {};
    if (args !== undefined && args !== null) {
      if (!isPlainObject(args)) return fail("Command arguments must be a plain JSON object.");
      safeArgs = args;
    }
    const allowed = new Set(Object.keys(spec.params));
    for (const k of Object.keys(safeArgs)) {
      if (!allowed.has(k)) {
        return fail(`Unexpected argument "${k}" for command "${clean}".`);
      }
    }
    return spec.run(safeArgs);
  }

  return Object.freeze({ list, run });
}

declare global {
  interface Window {
    GeoAtlasCommands?: ReturnType<typeof createGeoAtlasCommands>;
    OrebitCommands?: ReturnType<typeof createGeoAtlasCommands>;
  }
}

export function initGeoAtlasCommands(ctx: GeoAtlasCommandContext) {
  const api = createGeoAtlasCommands(ctx);
  if (typeof window !== "undefined") {
    window.GeoAtlasCommands = api;
    window.OrebitCommands = api;
  }
  return api;
}
