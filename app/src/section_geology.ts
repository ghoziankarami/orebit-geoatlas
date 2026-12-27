// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Orebit (Ghozian Islam Karami)
/**
 * Contoh geologi sepanjang lintasan langsung dari PMTiles, tidak bergantung pada zoom atau bagian peta yang sedang
 * tampil. Service worker melayani tile tersimpan, jadi area offline juga terbaca.
 */
import { VectorTile, type VectorTileFeature } from "@mapbox/vector-tile";
import Pbf from "pbf";
import { PMTiles } from "pmtiles";
import { CONFIG } from "./config";

type Pt = { lng: number; lat: number };
type Props = Record<string, unknown>;
export interface TileLine {
  props: Props;
  /** Potongan garis dalam lng/lat. */
  parts: [number, number][][];
}
export interface SectionGeology {
  /** Atribut unit per titik; null = tidak ada poligon di titik itu (laut atau tanpa data). */
  units: (Props | null)[];
  lines: TileLine[];
}

const MIN_Z = 6;
const MAX_Z = 12;
const MAX_TILES = 16;

export function tileFrac(p: Pt, z: number): { x: number; y: number } {
  const n = 2 ** z;
  const lat = (Math.max(-85, Math.min(85, p.lat)) * Math.PI) / 180;
  return { x: ((p.lng + 180) / 360) * n, y: ((1 - Math.log(Math.tan(lat) + 1 / Math.cos(lat)) / Math.PI) / 2) * n };
}

/** Zoom paling rinci yang masih memuat lintasan dalam `maxTiles` tile. */
export function pickZoom(pts: readonly Pt[], maxTiles = MAX_TILES): number {
  for (let z = MAX_Z; z > MIN_Z; z--) {
    const keys = new Set(pts.map((p) => { const f = tileFrac(p, z); return `${Math.floor(f.x)}/${Math.floor(f.y)}`; }));
    if (keys.size <= maxTiles) return z;
  }
  return MIN_Z;
}

/** Aturan genap-ganjil di semua cincin: lubang poligon ikut terhitung. */
export function insideRings(rings: ReadonlyArray<ReadonlyArray<{ x: number; y: number }>>, x: number, y: number): boolean {
  let inside = false;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const a = ring[i];
      const b = ring[j];
      if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
    }
  }
  return inside;
}

let archive: PMTiles | null = null;

export async function sampleSectionGeology(pts: readonly Pt[]): Promise<SectionGeology | null> {
  if (!CONFIG.orebitTiles || !pts.length) return null;
  archive ??= new PMTiles(CONFIG.orebitTiles);
  const z = pickZoom(pts);
  const at = pts.map((p) => {
    const f = tileFrac(p, z);
    return { tx: Math.floor(f.x), ty: Math.floor(f.y), fx: f.x % 1, fy: f.y % 1 };
  });
  const keys = [...new Set(at.map((a) => `${a.tx}/${a.ty}`))];
  const units: (Props | null)[] = pts.map(() => null);
  const lines: TileLine[] = [];
  await Promise.all(
    keys.map(async (key) => {
      const [tx, ty] = key.split("/").map(Number);
      const res = await archive!.getZxy(z, tx, ty); // galat jaringan dilempar: pemanggil memakai contoh dari layar
      if (!res) return;
      const tile = new VectorTile(new Pbf(new Uint8Array(res.data)));
      const unitLayer = tile.layers.units;
      if (unitLayer) {
        const mine = at.map((a, i) => ({ ...a, i })).filter((a) => a.tx === tx && a.ty === ty);
        for (let k = 0; k < unitLayer.length && mine.length; k++) {
          const f: VectorTileFeature = unitLayer.feature(k);
          const [x0, y0, x1, y1] = f.bbox();
          const cand = mine.filter((a) => { const x = a.fx * f.extent; const y = a.fy * f.extent; return x >= x0 && x <= x1 && y >= y0 && y <= y1; });
          if (!cand.length) continue;
          const rings = f.loadGeometry();
          for (const a of cand) if (insideRings(rings, a.fx * f.extent, a.fy * f.extent)) units[a.i] = f.properties;
        }
      }
      const lineLayer = tile.layers.lines;
      for (let k = 0; lineLayer && k < lineLayer.length; k++) {
        const f = lineLayer.feature(k);
        const g = f.toGeoJSON(tx, ty, z).geometry;
        if (g.type === "LineString") lines.push({ props: f.properties, parts: [g.coordinates as [number, number][]] });
        else if (g.type === "MultiLineString") lines.push({ props: f.properties, parts: g.coordinates as [number, number][][] });
      }
    }),
  );
  return { units, lines };
}
