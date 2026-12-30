// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Orebit (Ghozian Islam Karami)
import maplibregl from "maplibre-gl";
import { esc, safeColor } from "./detail";
import { getLang, t } from "./i18n";
import { idbStore } from "./idb";
import { QUERY_LAYERS, styleReady } from "./layers";
import { LITH_CLASSES } from "./lithology";
import type { NationalUnit } from "./search";
import { WP_LAYER } from "./waypoints";
import { buildZip, crc32 } from "./zip";

export interface ImportedFeatureCollection {
  type: "FeatureCollection";
  features: Array<{
    type: "Feature";
    properties: Record<string, unknown>;
    geometry: {
      type: "Point" | "MultiPoint" | "LineString" | "MultiLineString" | "Polygon" | "MultiPolygon";
      coordinates: unknown;
    };
  }>;
}

const IMPORT_SRC = "user-import-src";
const IMPORT_FILL = "user-import-fill";
const IMPORT_HALO = "user-import-halo";
const IMPORT_LINE = "user-import-line";
const IMPORT_PTS = "user-import-pts";

/**
 * Konversi koordinat UTM (WGS84 / DGN95) ke WGS84 [lng, lat] (derajat).
 * Mendukung seluruh zona UTM Indonesia (46N–54N dan 46S–54S).
 */
export function utmToLngLat(easting: number, northing: number, zone: number, isSouth: boolean): [number, number] {
  const a = 6378137.0;
  const f = 1 / 298.257223563;
  const k0 = 0.9996;
  const e2 = 2 * f - f * f;
  const ep2 = e2 / (1 - e2);
  const x = easting - 500000.0;
  const y = isSouth ? northing - 10000000.0 : northing;
  const m = y / k0;
  const mu = m / (a * (1 - e2 / 4 - (3 * e2 * e2) / 64 - (5 * e2 * e2 * e2) / 256));
  const e1 = (1 - Math.sqrt(1 - e2)) / (1 + Math.sqrt(1 - e2));
  const j1 = (3 * e1) / 2 - (27 * Math.pow(e1, 3)) / 32;
  const j2 = (21 * e1 * e1) / 16 - (55 * Math.pow(e1, 4)) / 32;
  const j3 = (151 * Math.pow(e1, 3)) / 96;
  const j4 = (1097 * Math.pow(e1, 4)) / 512;
  const fp = mu + j1 * Math.sin(2 * mu) + j2 * Math.sin(4 * mu) + j3 * Math.sin(6 * mu) + j4 * Math.sin(8 * mu);
  const sinFp = Math.sin(fp);
  const cosFp = Math.cos(fp);
  const tanFp = Math.tan(fp);
  const c1 = ep2 * cosFp * cosFp;
  const t1 = tanFp * tanFp;
  const r1 = (a * (1 - e2)) / Math.pow(1 - e2 * sinFp * sinFp, 1.5);
  const n1 = a / Math.sqrt(1 - e2 * sinFp * sinFp);
  const d = x / (n1 * k0);

  const q1 = (n1 * tanFp) / r1;
  const q2 = (d * d) / 2;
  const q3 = ((5 + 3 * t1 + 10 * c1 - 4 * c1 * c1 - 9 * ep2) * Math.pow(d, 4)) / 24;
  const q4 = ((61 + 90 * t1 + 298 * c1 + 45 * t1 * t1 - 252 * ep2 - 3 * c1 * c1) * Math.pow(d, 6)) / 720;
  const latRad = fp - q1 * (q2 - q3 + q4);

  const q5 = d;
  const q6 = ((1 + 2 * t1 + c1) * Math.pow(d, 3)) / 6;
  const q7 = ((5 - 2 * c1 + 28 * t1 - 3 * c1 * c1 + 8 * ep2 + 24 * t1 * t1) * Math.pow(d, 5)) / 120;
  const lon0 = ((zone - 1) * 6 - 180 + 3) * (Math.PI / 180);
  const lonRad = lon0 + (q5 - q6 + q7) / cosFp;

  return [(lonRad * 180) / Math.PI, (latRad * 180) / Math.PI];
}

function webMercatorToLngLat(x: number, y: number): [number, number] {
  const lng = (x / 20037508.34) * 180;
  let lat = (y / 20037508.34) * 180;
  lat = (180 / Math.PI) * (2 * Math.atan(Math.exp((lat * Math.PI) / 180)) - Math.PI / 2);
  return [lng, lat];
}

export interface PrjSpec {
  mode: "wgs84" | "utm" | "mercator";
  zone: number;
  isSouth: boolean;
}

/** Pesan galat untuk proyeksi yang dikenali tetapi belum didukung. */
export const CRS_UNSUPPORTED = "unsupported-crs";

/** CRS dari anggota "crs" GeoJSON lama (QGIS menulis urn:ogc:def:crs:EPSG::32748), null bila tidak ada. */
function geojsonCrsSpec(obj: { crs?: { properties?: { name?: unknown } } }): PrjSpec | null {
  const m = String(obj.crs?.properties?.name ?? "").match(/EPSG:+(\d+)$/i);
  const code = Number(m?.[1]);
  if (code === 3857) return { mode: "mercator", zone: 48, isSouth: true };
  if ((code >= 32646 && code <= 32654) || (code >= 32746 && code <= 32754)) {
    return { mode: "utm", zone: code % 100, isSouth: code > 32700 };
  }
  return null;
}

export function detectPrjSpec(prjText: string | null, fallbackZone: number, fallbackSouth: boolean): PrjSpec {
  if (!prjText) return { mode: "wgs84", zone: fallbackZone, isSouth: fallbackSouth };
  const s = prjText.toUpperCase();
  // TM-3 (BPN) memakai false easting/skala lain; dibaca sebagai UTM posisinya bergeser ratusan km, jadi ditolak terang-terangan.
  if (/TM[-_ ]?3[\s_]*ZONE|FALSE_EASTING"\s*,\s*200000(\.0*)?\s*\]/.test(s)) throw new Error(CRS_UNSUPPORTED);
  // Setiap .prj UTM memuat "Transverse_Mercator": itu bukan Web Mercator.
  if (s.replace(/TRANSVERSE[\s_]MERCATOR/g, "").includes("MERCATOR") || s.includes("3857") || s.includes("900913")) {
    return { mode: "mercator", zone: fallbackZone, isSouth: fallbackSouth };
  }
  const utmMatch = s.match(/UTM[\s_]*ZONE[\s_]*(\d{2})\s*([NS])?/i) || s.match(/ZONE[\s_]*(\d{2})\s*([NS])?/i);
  if (utmMatch) {
    const z = Math.max(46, Math.min(54, Number(utmMatch[1]) || fallbackZone));
    const hemi = utmMatch[2] ? utmMatch[2].toUpperCase() === "S" : s.includes("SOUTH") || s.includes("FALSE_NORTHING\",10000000");
    return { mode: "utm", zone: z, isSouth: hemi };
  }
  if (s.includes("TRANSVERSE_MERCATOR") || s.includes("PROJECTION")) {
    const cmMatch = s.match(/CENTRAL_MERIDIAN["\s,]+([0-9.]+)/i);
    const cm = cmMatch ? Number(cmMatch[1]) : NaN;
    const z = Number.isFinite(cm) ? Math.max(46, Math.min(54, Math.round((cm + 183) / 6))) : fallbackZone;
    const isSouth = s.includes("10000000") || s.includes("SOUTH") || fallbackSouth;
    return { mode: "utm", zone: z, isSouth };
  }
  return { mode: "wgs84", zone: fallbackZone, isSouth: fallbackSouth };
}

function reprojectFeatureCollection(
  rawFc: ImportedFeatureCollection,
  spec: PrjSpec,
): { fc: ImportedFeatureCollection; usedSpec: PrjSpec } {
  // Cek sampel koordinat pertama untuk mendeteksi apakah data dalam meter (UTM / WebMercator) meski tanpa .prj
  let sampleX = 0;
  let sampleY = 0;
  let foundSample = false;
  const findFirst = (c: unknown) => {
    if (foundSample || !Array.isArray(c)) return;
    if (c.length >= 2 && typeof c[0] === "number" && typeof c[1] === "number") {
      sampleX = c[0];
      sampleY = c[1];
      foundSample = true;
    } else {
      for (const item of c) findFirst(item);
    }
  };
  for (const f of rawFc.features) findFirst(f.geometry?.coordinates);

  let activeSpec: PrjSpec = { ...spec };
  if (foundSample && (Math.abs(sampleX) > 180 || Math.abs(sampleY) > 90)) {
    if (activeSpec.mode === "wgs84") {
      if (sampleX > 10000000 && sampleX < 16500000) {
        activeSpec = { mode: "mercator", zone: spec.zone, isSouth: spec.isSouth };
      } else {
        // Otomatis deteksi belahan bumi Selatan jika Northing > 8.000.000 m atau negatif
        const autoSouth = sampleY > 8000000 || sampleY < 0 ? true : spec.isSouth;
        activeSpec = { mode: "utm", zone: spec.zone, isSouth: autoSouth };
      }
    }
  } else if (foundSample && Math.abs(sampleX) <= 180 && Math.abs(sampleY) <= 90) {
    // Jika user accidentally terbalik [lat, lng] di Indonesia (x di -12..7 dan y di 94..142), balikkan ke [lng, lat]
    const isSwappedLatLon = sampleX >= -12 && sampleX <= 8 && sampleY >= 94 && sampleY <= 142;
    if (!isSwappedLatLon && activeSpec.mode === "wgs84") {
      return { fc: rawFc, usedSpec: activeSpec };
    }
  }

  const transformCoord = (c: unknown): unknown => {
    if (!Array.isArray(c)) return c;
    if (c.length >= 2 && typeof c[0] === "number" && typeof c[1] === "number") {
      const x = c[0];
      const y = c[1];
      if (activeSpec.mode === "mercator" && (Math.abs(x) > 180 || Math.abs(y) > 90)) {
        return webMercatorToLngLat(x, y);
      }
      if (activeSpec.mode === "utm" && (Math.abs(x) > 180 || Math.abs(y) > 90)) {
        const yn = y < 0 ? 10000000 + y : y;
        return utmToLngLat(x, yn, activeSpec.zone, activeSpec.isSouth);
      }
      if (x >= -12 && x <= 8 && y >= 94 && y <= 142) {
        return [y, x];
      }
      return [x, y];
    }
    return c.map(transformCoord);
  };

  return {
    usedSpec: activeSpec,
    fc: {
      type: "FeatureCollection",
      features: rawFc.features.map((f) => ({
        ...f,
        geometry: {
          ...f.geometry,
          coordinates: transformCoord(f.geometry.coordinates),
        },
      })),
    },
  };
}

function parseShpBuffer(buf: ArrayBuffer): Array<{ type: "Point" | "MultiPoint" | "LineString" | "MultiLineString" | "Polygon"; coordinates: unknown } | null> {
  const dv = new DataView(buf);
  if (buf.byteLength < 100 || dv.getInt32(0, false) !== 9994) {
    throw new Error("Invalid ESRI .shp header");
  }
  const geoms: Array<{ type: "Point" | "MultiPoint" | "LineString" | "MultiLineString" | "Polygon"; coordinates: unknown } | null> = [];
  let offset = 100;
  while (offset + 8 <= buf.byteLength) {
    const contentLenWords = dv.getInt32(offset + 4, false);
    const recBytes = contentLenWords * 2;
    const recStart = offset + 8;
    if (recStart + recBytes > buf.byteLength || recBytes < 4) break;
    const shapeType = dv.getInt32(recStart, true);
    if (shapeType === 0) {
      geoms.push(null);
    } else if (shapeType === 1 || shapeType === 11 || shapeType === 21) {
      const x = dv.getFloat64(recStart + 4, true);
      const y = dv.getFloat64(recStart + 12, true);
      geoms.push({ type: "Point", coordinates: [x, y] });
    } else if (shapeType === 8 || shapeType === 18 || shapeType === 28) {
      const numPoints = dv.getInt32(recStart + 36, true);
      const pts: [number, number][] = [];
      let pOff = recStart + 40;
      for (let i = 0; i < numPoints && pOff + 16 <= recStart + recBytes; i++) {
        pts.push([dv.getFloat64(pOff, true), dv.getFloat64(pOff + 8, true)]);
        pOff += 16;
      }
      geoms.push({ type: "MultiPoint", coordinates: pts });
    } else if ([3, 5, 13, 15, 23, 25].includes(shapeType)) {
      const numParts = dv.getInt32(recStart + 36, true);
      const numPoints = dv.getInt32(recStart + 40, true);
      const partIdx: number[] = [];
      for (let p = 0; p < numParts; p++) {
        partIdx.push(dv.getInt32(recStart + 44 + p * 4, true));
      }
      const ptsStart = recStart + 44 + numParts * 4;
      const rings: [number, number][][] = [];
      for (let p = 0; p < numParts; p++) {
        const startPt = partIdx[p];
        const endPt = p + 1 < numParts ? partIdx[p + 1] : numPoints;
        const ring: [number, number][] = [];
        for (let i = startPt; i < endPt; i++) {
          const pOff = ptsStart + i * 16;
          if (pOff + 16 <= recStart + recBytes) {
            ring.push([dv.getFloat64(pOff, true), dv.getFloat64(pOff + 8, true)]);
          }
        }
        if (ring.length) rings.push(ring);
      }
      const isPoly = shapeType === 5 || shapeType === 15 || shapeType === 25;
      if (isPoly) {
        geoms.push({ type: "Polygon", coordinates: rings });
      } else {
        geoms.push(
          rings.length === 1
            ? { type: "LineString", coordinates: rings[0] }
            : { type: "MultiLineString", coordinates: rings },
        );
      }
    } else {
      geoms.push(null);
    }
    offset = recStart + recBytes;
  }
  return geoms;
}

/** Peta label .cpg (ESRI code page) ke label TextDecoder; fallback UTF-8 agar berkas lama tetap terbaca. */
function resolveDbfEncoding(cpgText: string | null): string {
  const raw = (cpgText ?? "").replace(/^\ufeff/, "").trim().toLowerCase().replace(/[\s_]+/g, "-");
  if (!raw || raw === "utf-8" || raw === "utf8" || raw === "65001") return "utf-8";
  if (raw === "windows-1252" || raw === "cp1252" || raw === "1252" || raw === "ansi" || raw === "ansi-1252") return "windows-1252";
  if (raw === "iso-8859-1" || raw === "iso88591" || raw === "iso-88591" || raw === "88591" || raw === "latin1" || raw === "latin-1" || raw === "28591") return "windows-1252";
  if (raw === "iso-8859-15" || raw === "latin9" || raw === "28605") return "iso-8859-15";
  if (raw === "windows-1250" || raw === "cp1250" || raw === "1250" || raw === "ansi-1250") return "windows-1250";
  if (raw === "windows-1251" || raw === "cp1251" || raw === "1251" || raw === "ansi-1251") return "windows-1251";
  if (raw === "shift-jis" || raw === "sjis" || raw === "932") return "shift_jis";
  try {
    return new TextDecoder(raw).encoding;
  } catch {
    return "utf-8";
  }
}

/** Satu entri per record .shp; baris yang ditandai terhapus menjadi null agar atribut tidak bergeser ke fitur lain. */
function parseDbfBuffer(buf: ArrayBuffer, cpgText: string | null = null): (Record<string, unknown> | null)[] {
  const dv = new DataView(buf);
  const bytes = new Uint8Array(buf);
  if (buf.byteLength < 32) return [];
  const numRecords = dv.getUint32(4, true);
  const headerLen = dv.getUint16(8, true);
  const recordLen = dv.getUint16(10, true);
  const dec = new TextDecoder(resolveDbfEncoding(cpgText), { fatal: false });

  const fields: { name: string; type: string; len: number }[] = [];
  let fOff = 32;
  while (fOff + 32 <= headerLen && bytes[fOff] !== 0x0d) {
    const rawName = bytes.subarray(fOff, fOff + 11);
    const zeroIdx = rawName.indexOf(0);
    const name = dec.decode(zeroIdx >= 0 ? rawName.subarray(0, zeroIdx) : rawName).trim();
    const type = String.fromCharCode(bytes[fOff + 11]);
    const len = bytes[fOff + 16];
    fields.push({ name, type, len });
    fOff += 32;
  }

  const rows: (Record<string, unknown> | null)[] = [];
  let rOff = headerLen;
  for (let r = 0; r < numRecords && rOff + recordLen <= buf.byteLength; r++) {
    if (bytes[rOff] === 0x2a) {
      rows.push(null);
    } else {
      const row: Record<string, unknown> = {};
      let cOff = rOff + 1;
      for (const f of fields) {
        const valStr = dec.decode(bytes.subarray(cOff, cOff + f.len)).trim();
        if (f.type === "N" || f.type === "F") {
          const num = Number(valStr);
          row[f.name] = valStr !== "" && Number.isFinite(num) ? num : valStr;
        } else {
          row[f.name] = valStr;
        }
        cOff += f.len;
      }
      rows.push(row);
    }
    rOff += recordLen;
  }
  return rows;
}

/** Pembaca ZIP (store/deflate). Entri dengan CRC32 tidak cocok melempar galat, agar berkas rusak tidak terbaca diam-diam. */
export async function unzipEntries(buf: ArrayBuffer): Promise<Map<string, ArrayBuffer>> {
  const dv = new DataView(buf);
  const bytes = new Uint8Array(buf);
  const dec = new TextDecoder("utf-8", { fatal: false });
  const out = new Map<string, ArrayBuffer>();

  let eocd = buf.byteLength - 22;
  while (eocd >= 0 && dv.getUint32(eocd, true) !== 0x06054b50) eocd--;
  if (eocd < 0) throw new Error("Invalid ZIP archive");

  const cdCount = dv.getUint16(eocd + 10, true);
  let cdOff = dv.getUint32(eocd + 16, true);

  for (let i = 0; i < cdCount && cdOff + 46 <= buf.byteLength; i++) {
    if (dv.getUint32(cdOff, true) !== 0x02014b50) break;
    const method = dv.getUint16(cdOff + 10, true);
    const compSize = dv.getUint32(cdOff + 20, true);
    const nameLen = dv.getUint16(cdOff + 28, true);
    const extraLen = dv.getUint16(cdOff + 30, true);
    const commentLen = dv.getUint16(cdOff + 32, true);
    const storedCrc = dv.getUint32(cdOff + 16, true);
    const localHeaderOff = dv.getUint32(cdOff + 42, true);
    const name = dec.decode(bytes.subarray(cdOff + 46, cdOff + 46 + nameLen));

    const lNameLen = dv.getUint16(localHeaderOff + 26, true);
    const lExtraLen = dv.getUint16(localHeaderOff + 28, true);
    const dataStart = localHeaderOff + 30 + lNameLen + lExtraLen;
    const rawSlice = bytes.subarray(dataStart, dataStart + compSize);

    if (!name.endsWith("/") && compSize > 0) {
      let ab: ArrayBuffer | null = null;
      if (method === 0) {
        ab = rawSlice.buffer.slice(rawSlice.byteOffset, rawSlice.byteOffset + rawSlice.byteLength) as ArrayBuffer;
      } else if (method === 8 && typeof DecompressionStream !== "undefined") {
        const ds = new DecompressionStream("deflate-raw");
        const writer = ds.writable.getWriter();
        void writer.write(rawSlice);
        void writer.close();
        ab = await new Response(ds.readable).arrayBuffer();
      }
      if (ab) {
        if (crc32(new Uint8Array(ab)) !== storedCrc) throw new Error(`ZIP CRC mismatch: ${name}`);
        out.set(name, ab);
      }
    }
    cdOff += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

function parseKmlText(text: string): ImportedFeatureCollection {
  const parser = new DOMParser();
  const doc = parser.parseFromString(text, "application/xml");
  const placemarks = Array.from(doc.querySelectorAll("Placemark"));
  const features: ImportedFeatureCollection["features"] = [];

  const tuples = (el: Element | null): [number, number][] =>
    (el?.textContent ?? "")
      .trim()
      .split(/\s+/)
      .map((tok) => tok.split(",").map(Number))
      .filter((arr) => arr.length >= 2 && Number.isFinite(arr[0]) && Number.isFinite(arr[1]))
      .map((arr) => [arr[0], arr[1]]);

  // Satu Placemark bisa memuat MultiGeometry: setiap geometri menjadi fitur sendiri, cincin dalam menjadi lubang.
  for (const pm of placemarks) {
    const name = pm.querySelector("name")?.textContent?.trim() || "KML Feature";
    const add = (geometry: ImportedFeatureCollection["features"][number]["geometry"]) =>
      features.push({ type: "Feature", properties: { name }, geometry });
    pm.querySelectorAll("Polygon").forEach((poly) => {
      const outer = tuples(poly.querySelector("outerBoundaryIs coordinates") ?? poly.querySelector("coordinates"));
      const holes = Array.from(poly.querySelectorAll("innerBoundaryIs coordinates")).map(tuples).filter((r) => r.length >= 3);
      if (outer.length >= 3) add({ type: "Polygon", coordinates: [outer, ...holes] });
    });
    pm.querySelectorAll("LineString > coordinates").forEach((el) => {
      const pts = tuples(el);
      if (pts.length >= 2) add({ type: "LineString", coordinates: pts });
    });
    pm.querySelectorAll("Point > coordinates").forEach((el) => {
      const pts = tuples(el);
      if (pts.length) add({ type: "Point", coordinates: pts[0] });
    });
  }
  return { type: "FeatureCollection", features };
}

export interface ParsedLayer {
  name: string;
  rawFc: ImportedFeatureCollection;
  prjSpec: PrjSpec;
}

/** Satu layer per .shp / .geojson / .kml, termasuk beberapa shapefile dalam satu ZIP. Pasangan .dbf/.prj dicocokkan lewat nama dasar. */
export async function parseImportedFiles(
  fileList: FileList | File[],
  fallbackZone = 48,
  fallbackSouth = true,
): Promise<ParsedLayer[]> {
  const files = Array.from(fileList);
  if (!files.length) throw new Error("No file selected");
  const wgs84: PrjSpec = { mode: "wgs84", zone: fallbackZone, isSouth: fallbackSouth };
  const utf8 = (b: ArrayBuffer) => new TextDecoder("utf-8", { fatal: false }).decode(b);

  const entries = new Map<string, ArrayBuffer>();
  for (const f of files) {
    const buf = await f.arrayBuffer();
    if (!/\.(zip|kmz)$/i.test(f.name)) {
      entries.set(f.name, buf);
      continue;
    }
    const stem = f.name.replace(/\.[^.]+$/, "");
    const inner = [...(await unzipEntries(buf))].filter(
      // macOS menyisipkan salinan metadata "__MACOSX/._nama.shp" yang bukan shapefile
      ([k]) => !k.startsWith("__MACOSX/") && !k.split("/").pop()!.startsWith("._"),
    );
    const single = inner.filter(([k]) => /\.(shp|geojson|json|kml)$/i.test(k)).length === 1;
    for (const [k, v] of inner) {
      // Arsip berisi satu layer memakai nama arsipnya; selain itu nama tiap layer di dalam arsip
      entries.set(single ? `${stem}${k.slice(k.lastIndexOf("."))}` : `${stem}/${k}`, v);
    }
  }
  const sibling = (shpName: string, ext: string): ArrayBuffer | null => {
    const want = shpName.replace(/\.shp$/i, ext).toLowerCase();
    for (const [k, v] of entries) if (k.toLowerCase() === want) return v;
    return null;
  };

  const out: ParsedLayer[] = [];
  for (const [path, buf] of entries) {
    const name = path.split("/").pop()!;
    if (/\.(geojson|json)$/i.test(name)) {
      const obj = JSON.parse(utf8(buf));
      const feats: ImportedFeatureCollection["features"] =
        obj.type === "FeatureCollection" ? obj.features : obj.type === "Feature" ? [obj] : [{ type: "Feature", properties: {}, geometry: obj }];
      out.push({
        name,
        // Geometri null sah di GeoJSON, tetapi tidak bisa digambar
        rawFc: { type: "FeatureCollection", features: feats.filter((f) => Array.isArray(f?.geometry?.coordinates)) },
        prjSpec: geojsonCrsSpec(obj) ?? wgs84,
      });
    } else if (/\.kml$/i.test(name)) {
      out.push({ name, rawFc: parseKmlText(utf8(buf)), prjSpec: wgs84 });
    } else if (/\.shp$/i.test(name)) {
      const dbf = sibling(path, ".dbf");
      const prj = sibling(path, ".prj");
      const cpg = sibling(path, ".cpg");
      const attrs = dbf ? parseDbfBuffer(dbf, cpg ? utf8(cpg) : null) : [];
      const features: ImportedFeatureCollection["features"] = [];
      parseShpBuffer(buf).forEach((geometry, idx) => {
        if (geometry && attrs[idx] !== null) {
          features.push({ type: "Feature", properties: attrs[idx] ?? { FID: idx }, geometry });
        }
      });
      out.push({ name, rawFc: { type: "FeatureCollection", features }, prjSpec: detectPrjSpec(prj ? utf8(prj) : null, fallbackZone, fallbackSouth) });
    }
  }
  if (!out.length) throw new Error("No .shp / .geojson / .kml found");
  return out;
}

export function computeGeojsonBboxAndSamplePoints(fc: ImportedFeatureCollection): {
  bbox: [[number, number], [number, number]] | null;
  center: [number, number] | null;
  samples: [number, number][];
} {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const rawPts: [number, number][] = [];

  const visit = (c: unknown) => {
    if (!Array.isArray(c)) return;
    if (c.length >= 2 && typeof c[0] === "number" && typeof c[1] === "number") {
      const x = c[0];
      const y = c[1];
      if (Number.isFinite(x) && Number.isFinite(y) && x >= -180 && x <= 180 && y >= -90 && y <= 90) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        rawPts.push([x, y]);
      }
    } else {
      for (const item of c) visit(item);
    }
  };

  for (const f of fc.features) visit(f.geometry?.coordinates);
  if (!Number.isFinite(minX)) return { bbox: null, center: null, samples: [] };

  const center: [number, number] = [(minX + maxX) / 2, (minY + maxY) / 2];
  const samples: [number, number][] = [center];
  const step = Math.max(1, Math.floor(rawPts.length / 28));
  for (let i = 0; i < rawPts.length && samples.length < 34; i += step) {
    samples.push(rawPts[i]);
  }
  return {
    bbox: [
      [minX, minY],
      [maxX, maxY],
    ],
    center,
    samples,
  };
}


// ---------- Layer Saya: daftar layer impor, tersimpan di IndexedDB browser ini ----------
/** Bentuk tersimpan. rawFc disimpan apa adanya supaya CRS tetap bisa dikoreksi setelah halaman dimuat ulang. */
interface StoredLayer {
  id: string;
  name: string;
  color: string;
  visible: boolean;
  addedAt: number;
  spec: PrjSpec;
  rawFc: ImportedFeatureCollection;
}

interface UnitHit {
  formation: string;
  symbol: string;
  lith: string;
  age: string;
  color: string;
}

interface UserLayer extends StoredLayer {
  fc: ImportedFeatureCollection;
  bbox: [[number, number], [number, number]] | null;
  center: [number, number] | null;
  samples: [number, number][];
  /** Unit yang terbaca dari peta saat layer berada di layar; dipakai ulang ketika peta digeser ke tempat lain. */
  hits: Map<string, UnitHit>;
}

/** Warna awal bergilir; sengaja di luar palet umur/litologi. */
const LAYER_COLORS = ["#E11D48", "#2563EB", "#7C3AED", "#C2410C", "#0E7490", "#111827"];
const P_COLOR = "__obColor";
const P_LAYER = "__obLayer";

const idb = idbStore("geoatlas-layers", "layers");

const hydrate = (l: StoredLayer): UserLayer => {
  const { fc, usedSpec } = reprojectFeatureCollection(l.rawFc, l.spec);
  return { ...l, spec: usedSpec, fc, ...computeGeojsonBboxAndSamplePoints(fc), hits: new Map() };
};

const crsLabel = (s: PrjSpec) =>
  s.mode === "utm" ? `UTM ${s.zone}${s.isSouth ? "S" : "N"}` : s.mode === "mercator" ? "Web Mercator" : "WGS84";

export function createShpImportController(
  map: maplibregl.Map,
  onNavigate: () => void,
  toast: (msg: string) => void,
  getNationalUnits?: () => NationalUnit[],
  opts: {
    /** Dipanggil saat jumlah atau visibilitas layer berubah. */
    saveBlob?: (blob: Blob, filename: string) => void;
    onChange?: () => void;
    /** true saat klik peta sedang dipakai alat lain (menggambar lintasan, menempatkan waypoint). */
    isBusy?: () => boolean;
  } = {},
) {
  const input = document.getElementById("shpFileInput") as HTMLInputElement | null;
  const backup = document.getElementById("shpBackup");
  const clearBtn = document.getElementById("shpClearBtn") as HTMLButtonElement | null;
  const summaryEl = document.getElementById("shpImportSummary") as HTMLElement | null;
  const listEl = document.getElementById("shpLayerList");

  let layers: UserLayer[] = [];
  let activeId = "";
  /** false setelah gagal menyimpan (kuota penuh, mode privat): daftar menulis bahwa layer tidak tersimpan. */
  let stored = true;
  let pins: maplibregl.Marker[] = [];

  const active = () => layers.find((l) => l.id === activeId);

  const save = async (l: UserLayer): Promise<boolean> => {
    const { id, name, color, visible, addedAt, spec, rawFc } = l;
    try {
      await idb("readwrite", (s) => s.put({ id, name, color, visible, addedAt, spec, rawFc } satisfies StoredLayer));
      return true;
    } catch (e) {
      console.warn("[layers] save", e);
      stored = false;
      renderList();
      return false;
    }
  };

  const syncPins = () => {
    pins.forEach((m) => m.remove());
    pins = [];
    for (const l of layers) {
      if (!l.visible || !l.center) continue;
      const el = document.createElement("button");
      el.type = "button";
      el.className = "shp-pin-marker";
      el.title = l.name;
      el.style.background = safeColor(l.color, LAYER_COLORS[0]);
      el.innerHTML = `<span class="shp-pin-dot"></span><span class="shp-pin-label">${esc(l.name.replace(/\.[a-z]+$/i, ""))}</span>`;
      el.addEventListener("click", (e) => {
        e.stopPropagation();
        focusLayer(l);
      });
      pins.push(new maplibregl.Marker({ element: el, anchor: "bottom" }).setLngLat(l.center).addTo(map));
    }
  };

  /** Gabungan semua layer yang tampil; warna dan id layer dititipkan sebagai properti fitur. */
  const visibleData = (): ImportedFeatureCollection => ({
    type: "FeatureCollection",
    features: layers
      .filter((l) => l.visible)
      .flatMap((l) =>
        l.fc.features.map((f) => ({
          ...f,
          properties: { ...f.properties, [P_COLOR]: safeColor(l.color, LAYER_COLORS[0]), [P_LAYER]: l.id },
        })),
      ),
  });

  const syncSource = () => {
    try {
      if (!styleReady(map)) return;
      const color: maplibregl.ExpressionSpecification = ["get", P_COLOR];
      if (!map.getSource(IMPORT_SRC)) {
        map.addSource(IMPORT_SRC, { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      }
      if (!map.getLayer(IMPORT_FILL)) {
        map.addLayer({
          id: IMPORT_FILL,
          type: "fill",
          source: IMPORT_SRC,
          filter: ["in", ["geometry-type"], ["literal", ["Polygon", "MultiPolygon"]]],
          paint: { "fill-color": color, "fill-opacity": 0.14 },
        });
      }
      if (!map.getLayer(IMPORT_HALO)) {
        map.addLayer({
          id: IMPORT_HALO,
          type: "line",
          source: IMPORT_SRC,
          paint: { "line-color": "#FFFFFF", "line-width": 5.5, "line-opacity": 0.92 },
        });
      }
      if (!map.getLayer(IMPORT_LINE)) {
        map.addLayer({ id: IMPORT_LINE, type: "line", source: IMPORT_SRC, paint: { "line-color": color, "line-width": 3 } });
      }
      if (!map.getLayer(IMPORT_PTS)) {
        map.addLayer({
          id: IMPORT_PTS,
          type: "circle",
          source: IMPORT_SRC,
          filter: ["in", ["geometry-type"], ["literal", ["Point", "MultiPoint"]]],
          paint: { "circle-radius": 7, "circle-color": color, "circle-stroke-color": "#FFFFFF", "circle-stroke-width": 2.5 },
        });
      }
      // Di atas geologi dan overlay, tetapi di bawah lintasan, GPS, dan waypoint supaya data lapangan tidak tertutup
      const above = map.getStyle().layers?.find((l) => ["transect-line", "gps-acc", WP_LAYER].includes(l.id))?.id;
      for (const id of [IMPORT_FILL, IMPORT_HALO, IMPORT_LINE, IMPORT_PTS]) map.moveLayer(id, above);
      (map.getSource(IMPORT_SRC) as maplibregl.GeoJSONSource).setData(
        visibleData() as unknown as Parameters<maplibregl.GeoJSONSource["setData"]>[0],
      );
    } catch {
      // Style masih dimuat: refresh() dipanggil lagi saat style.load
    }
  };

  const zoomTo = (bbox: UserLayer["bbox"]) => {
    if (!bbox) return;
    onNavigate();
    const [[minX, minY], [maxX, maxY]] = bbox;
    if (Math.max(maxX - minX, maxY - minY) < 0.002) {
      map.flyTo({ center: [(minX + maxX) / 2, (minY + maxY) / 2], zoom: 12.5, duration: 900, essential: true });
    } else {
      map.fitBounds(bbox, {
        padding: { top: 80, right: 80, bottom: 80, left: window.innerWidth > 860 ? 380 : 80 },
        maxZoom: 13,
        duration: 900,
        essential: true,
      });
    }
    map.once("idle", renderAudit);
  };

  const focusLayer = (l: UserLayer) => {
    activeId = l.id;
    if (!l.visible) {
      l.visible = true;
      void save(l);
      syncSource();
      syncPins();
      opts.onChange?.();
    }
    renderList();
    renderAudit();
    zoomTo(l.bbox);
  };

  const renderList = () => {
    // innerHTML mengganti elemen berfokus: kembalikan fokus keyboard ke kontrol yang sama
    const focused = (document.activeElement as HTMLElement | null)?.dataset;
    const hadFocus = Boolean(listEl?.contains(document.activeElement));
    const rows = layers
      .map((l) => {
        const id = esc(l.id);
        const name = esc(l.name);
        return `<div class="esdm-item my-layer${l.visible ? " is-on" : ""}${l.id === activeId ? " is-active" : ""}">
          <input type="checkbox" data-act="toggle" data-id="${id}"${l.visible ? " checked" : ""} aria-label="${esc(t("shpToggle"))}: ${name}" title="${esc(t("shpToggle"))}">
          <input type="color" data-act="color" data-id="${id}" value="${safeColor(l.color, LAYER_COLORS[0])}" aria-label="${esc(t("shpColor"))}: ${name}" title="${esc(t("shpColor"))}">
          <button type="button" class="my-layer-main" data-act="focus" data-id="${id}" title="${esc(t("shpFocusBtn"))}: ${name}">
            <b>${name}</b><small>${l.fc.features.length} ${esc(t("shpFeaturesUnit"))} · ${crsLabel(l.spec)}</small>
          </button>
          <button type="button" class="my-layer-del" data-act="delete" data-id="${id}" aria-label="${esc(t("shpDelete"))}: ${name}" title="${esc(t("shpDelete"))}">
            <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 4.5 H13.5 M6 4.5 V2.5 H10 V4.5 M4 4.5 L4.7 13.5 H11.3 L12 4.5 M6.8 7 V11 M9.2 7 V11" /></svg>
          </button>
        </div>`;
      })
      .join("");
    const html = layers.length ? `${rows}<p class="opacity-hint">${esc(t(stored ? "shpStored" : "shpNotSaved"))}</p>` : `<p class="opacity-hint">${esc(t("shpNoLayers"))}</p>`;
    if (listEl) listEl.innerHTML = html;
    if (backup) backup.hidden = !layers.length;
    if (clearBtn) clearBtn.hidden = layers.length < 2;
    if (hadFocus && focused?.act) {
      listEl?.querySelector<HTMLElement>(`[data-act="${focused.act}"][data-id="${focused.id}"]`)?.focus();
    }
  };

  /** Unit geologi di titik sampel layer, dibaca dari fitur yang sedang tergambar. */
  const readHits = (l: UserLayer): Map<string, UnitHit> => {
    const hits = new Map<string, UnitHit>();
    let ql: string[] = [];
    try {
      if (styleReady(map)) ql = QUERY_LAYERS.filter((id) => Boolean(map.getLayer(id)));
    } catch {
      /* style masih dimuat */
    }
    if (!ql.length) return hits;
    const isId = getLang() === "id";
    for (const [lng, lat] of l.samples) {
      const pt = map.project([lng, lat]);
      let feat: maplibregl.MapGeoJSONFeature | undefined;
      try {
        feat = map.queryRenderedFeatures([[pt.x - 5, pt.y - 5], [pt.x + 5, pt.y + 5]], { layers: ql })[0];
      } catch {
        feat = undefined;
      }
      if (!feat) continue;
      const p = (feat.properties ?? {}) as Record<string, unknown>;
      const formation = String(p.formation || p.strat_name || p.name_orig || p.name || "").trim();
      const symbol = String(p.symbol || "").trim();
      if (!formation && !symbol) continue;
      const lithId = String(p.lith_class || "");
      const meta = LITH_CLASSES.find((c) => c.id === lithId);
      const ages = feat.source === "orebit" ? [p.interval_base, p.interval_top] : [p.b_int, p.t_int];
      hits.set(`${symbol}::${formation}`, {
        formation: formation || symbol,
        symbol,
        lith: meta ? (isId ? meta.id_label : meta.en) : String(p.lith || lithId || "—"),
        age: ages.filter(Boolean).join("–"),
        color: String(p.color_hex || p.color || meta?.color || "#D9DEE1"),
      });
    }
    return hits;
  };

  /** Perkiraan sebelum peta terbaca: unit katalog yang kotak batasnya memuat titik sampel, bukan irisan sebenarnya. */
  const catalogHits = (l: UserLayer): Map<string, UnitHit> => {
    const hits = new Map<string, UnitHit>();
    const isId = getLang() === "id";
    for (const u of getNationalUnits?.() ?? []) {
      const [w, s, e, n] = u.bbox;
      if (!l.samples.some(([lng, lat]) => lng >= w && lng <= e && lat >= s && lat <= n)) continue;
      const meta = LITH_CLASSES.find((c) => c.id === u.lith_class);
      hits.set(`${u.symbol}::${u.formation}`, {
        formation: u.formation || u.symbol,
        symbol: u.symbol,
        lith: meta ? (isId ? meta.id_label : meta.en) : u.lith_class,
        age: [u.interval_base, u.interval_top].filter(Boolean).join("–"),
        color: u.color_hex || meta?.color || "#D9DEE1",
      });
      if (hits.size >= 6) break;
    }
    return hits;
  };

  const renderAudit = () => {
    if (!summaryEl) return;
    const l = active();
    if (!l) {
      summaryEl.hidden = true;
      summaryEl.innerHTML = "";
      return;
    }
    const fresh = readHits(l);
    if (fresh.size && fresh.size >= l.hits.size) l.hits = fresh;
    const approx = !l.hits.size;
    const hits = approx ? catalogHits(l) : l.hits;
    const unitItems = [...hits.values()]
      .slice(0, 8)
      .map(
        (u) => `<li>
          <span class="chip" style="background:${safeColor(u.color)}"></span>
          <div class="shp-unit-meta">
            <strong>${esc(u.formation)}${u.symbol ? ` <code>${esc(u.symbol)}</code>` : ""}</strong>
            <span>${esc(u.lith)}${u.age ? ` · ${esc(u.age)}` : ""}</span>
          </div>
        </li>`,
      )
      .join("");

    const crsOptions = [
      { val: "wgs84", label: "WGS84 (Lat/Lon)" },
      { val: "mercator", label: "Web Mercator (EPSG:3857)" },
      ...[46, 47, 48, 49, 50, 51, 52, 53, 54].flatMap((z) => [
        { val: `utm-${z}-S`, label: `UTM ${z}S` },
        { val: `utm-${z}-N`, label: `UTM ${z}N` },
      ]),
    ];
    const crsVal = l.spec.mode === "utm" ? `utm-${l.spec.zone}-${l.spec.isSouth ? "S" : "N"}` : l.spec.mode;
    const coordStr = l.center ? `${l.center[1].toFixed(4)}°, ${l.center[0].toFixed(4)}°` : "—";

    summaryEl.hidden = false;
    summaryEl.innerHTML = `
      <summary>${esc(t(approx ? "shpApproxTitle" : "shpIntersectTitle"))} (${hits.size})</summary>
      <div class="shp-audit-head">
        <strong>${esc(l.name)}</strong>
        <span>${l.fc.features.length} ${esc(t("shpFeaturesUnit"))}</span>
      </div>
      <div class="shp-crs-row">
        <label for="shpCrsSelect">CRS:</label>
        <select id="shpCrsSelect" class="shp-crs-select">
          ${crsOptions.map((o) => `<option value="${o.val}"${o.val === crsVal ? " selected" : ""}>${o.label}</option>`).join("")}
        </select>
        <span class="shp-coord-tag">${esc(coordStr)}</span>
      </div>
      ${unitItems ? `<ul class="shp-unit-list">${unitItems}</ul>` : ""}
      ${approx ? `<p class="opacity-hint">${esc(t("shpNoUnitsYet"))}</p>` : ""}
    `;

    const sel = document.getElementById("shpCrsSelect") as HTMLSelectElement | null;
    sel?.addEventListener("change", () => {
      const [mode, zStr, hStr] = sel.value.split("-");
      const spec: PrjSpec = { mode: mode as PrjSpec["mode"], zone: Number(zStr) || 48, isSouth: hStr !== "N" };
      const next = hydrate({ ...l, spec });
      layers = layers.map((x) => (x.id === l.id ? next : x));
      void save(next);
      renderAll();
      zoomTo(next.bbox);
    });
  };

  const renderAll = () => {
    syncSource();
    syncPins();
    renderList();
    renderAudit();
  };

  // Satu jalur untuk tombol pilih berkas maupun drag-and-drop ke kanvas peta
  const handleFiles = async (files: FileList) => {
    if (!files.length) return;
    try {
      const c = map.getCenter();
      const fallbackZone = Math.max(46, Math.min(54, Math.floor((c.lng + 180) / 6) + 1));
      const parsed = await parseImportedFiles(files, fallbackZone, c.lat <= 0);
      const now = Date.now();
      const added = parsed
        .map((p, i) =>
          hydrate({
            id: `ly${(now + i).toString(36)}${Math.random().toString(36).slice(2, 6)}`,
            name: p.name,
            color: LAYER_COLORS[(layers.length + i) % LAYER_COLORS.length],
            visible: true,
            addedAt: now + i,
            spec: p.prjSpec,
            rawFc: p.rawFc,
          }),
        )
        .filter((l) => l.bbox);
      if (!added.length) {
        toast(t("shpImportEmpty"));
        return;
      }
      layers.push(...added);
      activeId = added[0].id;
      renderAll();
      zoomTo(computeGeojsonBboxAndSamplePoints({ type: "FeatureCollection", features: added.flatMap((l) => l.fc.features) }).bbox);
      opts.onChange?.();
      const saved = (await Promise.all(added.map(save))).every(Boolean);
      toast(t(saved ? "shpImportSuccess" : "shpNotSaved"));
    } catch (e) {
      toast(t(e instanceof Error && e.message === CRS_UNSUPPORTED ? "shpCrsUnsupported" : "shpImportError"));
    }
  };

  const remove = async (ids: string[]) => {
    layers = layers.filter((l) => !ids.includes(l.id));
    if (!active()) activeId = layers.at(-1)?.id ?? "";
    renderAll();
    opts.onChange?.();
    try {
      await idb("readwrite", (s) => ids.forEach((id) => s.delete(id)));
    } catch (e) {
      console.warn("[layers] delete", e);
    }
  };

  document.getElementById("shpImportBtn")?.addEventListener("click", () => input?.click());
  input?.addEventListener("change", async () => {
    if (!input.files) return;
    await handleFiles(input.files);
    input.value = "";
  });
  backup?.addEventListener("click", () => {
    try {
      const encoder = new TextEncoder();
      const entries = layers.map((layer, i) => ({
        name: `${i + 1}-${layer.name.replace(/\.[^.]+$/, "").replace(/[^a-z0-9_-]/gi, "_")}.geojson`,
        data: encoder.encode(JSON.stringify(layer.fc)),
      }));
      opts.saveBlob?.(new Blob([buildZip(entries)], { type: "application/zip" }), "geoatlas.zip");
    } catch {
      toast(t("shpBackupFailed"));
    }
  });
  clearBtn?.addEventListener("click", () => {
    if (window.confirm(t("shpClearConfirm"))) void remove(layers.map((l) => l.id));
  });

  const onListEvent = (e: Event) => {
    const el = (e.target as Element | null)?.closest<HTMLElement>("[data-act]");
    const l = el && layers.find((x) => x.id === el.dataset.id);
    if (!l) return;
    const act = el.dataset.act;
    if (e.type === "click") {
      if (act === "focus") focusLayer(l);
      if (act === "delete" && window.confirm(`${l.name}\n\n${t("shpDeleteConfirm")}`)) void remove([l.id]);
      return;
    }
    if (act === "toggle") l.visible = (el as HTMLInputElement).checked;
    else if (act === "color") l.color = (el as HTMLInputElement).value;
    else return;
    void save(l);
    renderAll();
    opts.onChange?.();
  };
  listEl?.addEventListener("click", onListEvent);
  listEl?.addEventListener("change", onListEvent);

  // Drag-and-drop berkas .zip/.shp/.geojson/.kml langsung ke kanvas peta
  const container = map.getContainer();
  container.addEventListener("dragover", (e) => {
    if (!e.dataTransfer?.types.includes("Files")) return;
    e.preventDefault();
    container.classList.add("shp-dragging");
  });
  container.addEventListener("dragleave", (e) => {
    if (!container.contains(e.relatedTarget as Node | null)) container.classList.remove("shp-dragging");
  });
  container.addEventListener("drop", (e) => {
    container.classList.remove("shp-dragging");
    if (!e.dataTransfer?.files.length) return;
    e.preventDefault();
    void handleFiles(e.dataTransfer.files);
  });

  // Klik fitur impor → satu popup berisi nama layer dan seluruh atribut .dbf (nilai di-escape sebelum masuk DOM)
  const clickable = [IMPORT_PTS, IMPORT_LINE, IMPORT_FILL];
  map.on("click", (e) => {
    if (opts.isBusy?.() || !layers.some((l) => l.visible)) return;
    const present = styleReady(map) ? clickable.filter((id) => map.getLayer(id)) : [];
    const props = present.length ? map.queryRenderedFeatures(e.point, { layers: present })[0]?.properties : undefined;
    const layer = props && layers.find((l) => l.id === props[P_LAYER]);
    if (!layer) return;
    const rows = Object.entries(props)
      .filter(([k, v]) => k !== P_COLOR && k !== P_LAYER && v !== null && v !== "" && v !== undefined)
      .map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(String(v))}</td></tr>`)
      .join("");
    new maplibregl.Popup({ maxWidth: "320px" })
      .setLngLat(e.lngLat)
      .setHTML(`<p class="shp-attr-title">${esc(layer.name)}</p><div class="shp-attr-wrap"><table class="shp-attr">${rows}</table></div>`)
      .addTo(map);
  });

  // Pulihkan layer dari kunjungan sebelumnya. Gagal baca (mode privat, IndexedDB diblokir) = mulai kosong.
  const restored = (async () => {
    try {
      const rows = (await idb<StoredLayer[]>("readonly", (s) => s.getAll())) ?? [];
      if (!rows.length) return;
      layers = [...rows.sort((a, b) => a.addedAt - b.addedAt).map(hydrate), ...layers];
      activeId ||= layers.at(-1)!.id;
      renderAll();
      opts.onChange?.();
    } catch (e) {
      console.warn("[layers] restore", e);
    }
  })();

  return {
    refresh: renderAll,
    /** Selesai saat layer tersimpan sudah dibaca (atau gagal dibaca). */
    restored,
    visible: () => layers.filter((l) => l.visible).map((l) => ({ name: l.name, color: safeColor(l.color, LAYER_COLORS[0]) })),
  };
}
