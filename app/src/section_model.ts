// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Orebit (Ghozian Islam Karami)
/**
 * Geological cross-section model (pure functions, no DOM).
 *
 * Construction follows standard map-to-section practice:
 *  - surface units come from the geology sampled along the line (youngest/oldest by age);
 *  - a contact between two units is classified from the data: a MAPPED fault, an intrusive
 *    contact, an unconformity (age hiatus) or a conformable (depositional) contact;
 *  - planes are projected to depth with their APPARENT dip in the section plane,
 *    tan(apparent) = tan(true dip) * |sin(beta)|, beta = angle between plane strike and section azimuth;
 *  - where no dip is measured the plane is drawn vertical (contacts) or with a stated assumed dip
 *    (faults, intrusions), and flagged as assumed. Nothing about depth is invented beyond that.
 */

export type ContactKind = "fault" | "intrusive" | "unconformity" | "conformable";
export type DipToward = "A" | "B";

export interface SectionSample {
  elevM: number | null;
  label: string;
  symbol: string;
  color: string;
  lithClass: string;
  ageBaseMa: number;
  ageTopMa: number;
}

export interface MappedStructure {
  frac: number;
  km: number;
  type: string;
  /** Strike azimuth of the mapped trace at the crossing (0..360), if known. */
  strikeAz?: number | null;
}

export interface AttitudeOverride {
  kind?: ContactKind;
  dipDeg?: number;
  toward?: DipToward;
  strikeAz?: number | null;
}

/** A strike/dip measured in the field (waypoint), already projected onto the section line. */
export interface MeasuredAttitude {
  frac: number;
  strikeAz: number;
  dipDeg: number;
  /** "fault" measurements attach to faults; everything else to depositional/intrusive contacts. */
  target: "fault" | "contact";
  name: string;
}

export interface Boundary {
  /** Name of the field measurement used for this contact, if any. */
  source?: string;
  id: string;
  fracX: number;
  kind: ContactKind;
  trueDipDeg: number;
  apparentDipDeg: number;
  toward: DipToward;
  /** true when the dip is a default, not a measurement */
  assumed: boolean;
  strikeAz: number | null;
  hiatusMa: number | null;
  mapped: boolean;
  /** younger unit label first, for the attitude table */
  between: [string, string];
}

export interface SectionUnitRun {
  startIdx: number;
  endIdx: number;
  label: string;
  symbol: string;
  color: string;
  lithClass: string;
  ageBaseMa: number;
  ageTopMa: number;
}

export interface SectionModel {
  runs: SectionUnitRun[];
  boundaries: Boundary[];
  /** run index for each slot (boundaries.length + 1 slots, left to right) */
  slotRun: number[];
}

export const DEFAULT_DIP: Record<ContactKind, number> = {
  fault: 60,
  intrusive: 75,
  unconformity: 90,
  conformable: 90,
};

const toRad = (d: number) => (d * Math.PI) / 180;
const toDeg = (r: number) => (r * 180) / Math.PI;
/** Simbol sampel tanpa poligon geologi (laut atau tanpa data peta). Nama unit seperti "Endapan laut" bukan laut. */
export const SEA_SYMBOL = "Sea";
export const isSea = (s: { symbol: string }) => s.symbol === SEA_SYMBOL;

/**
 * Tutup celah sangat sempit antar poligon (sliver kuantisasi tile) di darat yang terbaca sebagai "Laut / tanpa data".
 * Laut asli di ujung lintasan atau cekungan lebar di elevasi <= 5 m tetap dibiarkan sebagai laut.
 */
export function fillLandSliverGaps<T extends { symbol: string; elevM?: number | null }>(
  samples: readonly T[],
  maxSliverSamples = 3,
): T[] {
  const out = samples.slice();
  const n = out.length;
  let i = 0;
  while (i < n) {
    if (!isSea(out[i])) {
      i++;
      continue;
    }
    const start = i;
    while (i < n && isSea(out[i])) i++;
    const end = i - 1;
    const len = end - start + 1;
    // Hanya celah yang diapit darat di kedua sisi
    if (start === 0 || end === n - 1) continue;
    const knownElevs = out.slice(start, end + 1).map((s) => s.elevM).filter((v): v is number => typeof v === "number" && Number.isFinite(v));
    const clearlyLand = knownElevs.length > 0 && knownElevs.every((e) => e > 5);
    if (len <= maxSliverSamples || (clearlyLand && len <= maxSliverSamples * 2)) {
      const left = out[start - 1];
      const right = out[end + 1];
      const mid = start + Math.floor(len / 2);
      for (let k = start; k <= end; k++) {
        const donor = k < mid ? left : right;
        const cur = out[k];
        // Pertahankan koordinat (point) dan elevasi asli sampel k, salin atribut unit dari tetangga terdekat.
        out[k] = {
          ...donor,
          ...("point" in cur ? { point: (cur as { point?: unknown }).point } : {}),
          elevM: cur.elevM,
        };
      }
    }
  }
  return out;
}

/**
 * Jenis garis struktur pada tile Orebit/Macrostrat. Kelurusan dan kontak (termasuk "Kontak Intrusi / Sesar" yang
 * sumbernya tidak membedakan) bukan sesar terpeta, jadi tidak memotong penampang.
 */
export type LineKind = "fault" | "fold" | "lineament" | "contact";
export function structureKind(props: Readonly<Record<string, unknown>>): LineKind | null {
  const text = [props.line_type, props.type, props.descrip, props.name].filter(Boolean).join(" ").toLowerCase();
  if (/kontak|contact/.test(text)) return "contact";
  if (/kelurusan|lineament/.test(text)) return "lineament";
  if (/lipat|fold|anticlin|antiklin|synclin|sinklin/.test(text)) return "fold";
  return /sesar|fault|thrust|subduk|subduct/.test(text) ? "fault" : null;
}

/** Dip asumsi sesar menurut jenisnya (naik 30°, mendatar 90°, lainnya 60°); selalu ditandai sebagai asumsi. */
export function defaultFaultDip(type: string): number {
  if (/naik|thrust|reverse|subduk/i.test(type)) return 30;
  if (/mendatar|geser|strike.?slip|transcurrent/i.test(type)) return 90;
  return DEFAULT_DIP.fault;
}
const isPlutonic = (lith: string) => lith.startsWith("plutonic");

/** Apparent dip (deg) in a vertical section for a plane of given true dip and strike. */
export function apparentDip(trueDipDeg: number, strikeAz: number | null, sectionAz: number): number {
  const d = Math.max(0, Math.min(90, trueDipDeg));
  if (d >= 89.999) return 90;
  if (strikeAz === null || !Number.isFinite(strikeAz)) return d; // strike unknown: assume section is perpendicular to strike
  const beta = toRad(strikeAz - sectionAz);
  return toDeg(Math.atan(Math.tan(toRad(d)) * Math.abs(Math.sin(beta))));
}

/** Which section end a plane dips toward, from its strike (right-hand rule: dip direction = strike + 90°). */
export function dipTowardFromStrike(strikeAz: number, sectionAz: number): DipToward {
  return Math.cos(toRad(strikeAz + 90 - sectionAz)) >= 0 ? "B" : "A";
}

/**
 * Project a map point onto a polyline (lng/lat, local equirectangular metres per segment).
 * Returns distance along the line (km), perpendicular offset (m) and side (L/R looking from A to A').
 */
export function projectOntoLine(
  line: ReadonlyArray<{ lng: number; lat: number }>,
  p: { lng: number; lat: number },
): { alongKm: number; offsetM: number; side: "L" | "R"; totalKm: number } {
  const R = 6371008.8;
  let best = { alongKm: 0, offsetM: Infinity, side: "R" as "L" | "R" };
  let acc = 0;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1];
    const b = line[i];
    const k = Math.cos(toRad((a.lat + b.lat) / 2));
    const bx = toRad(b.lng - a.lng) * k * R;
    const by = toRad(b.lat - a.lat) * R;
    const px = toRad(p.lng - a.lng) * k * R;
    const py = toRad(p.lat - a.lat) * R;
    const len2 = bx * bx + by * by;
    const len = Math.sqrt(len2);
    const t = len2 > 0 ? Math.max(0, Math.min(1, (px * bx + py * by) / len2)) : 0;
    const dx = px - t * bx;
    const dy = py - t * by;
    const d = Math.hypot(dx, dy);
    if (d < best.offsetM) best = { alongKm: (acc + t * len) / 1000, offsetM: d, side: bx * py - by * px > 0 ? "L" : "R" };
    acc += len;
  }
  return { ...best, totalKm: acc / 1000 };
}

/** Azimuth (deg, 0..360) of the direction from point a to b on a map (lng/lat, small distances). */
export function lineAzimuth(ax: number, ay: number, bx: number, by: number): number {
  const dx = (bx - ax) * Math.cos(toRad((ay + by) / 2));
  const dy = by - ay;
  return (toDeg(Math.atan2(dx, dy)) + 360) % 360;
}

export function classifyContact(
  a: Pick<SectionUnitRun, "lithClass" | "ageBaseMa" | "ageTopMa">,
  b: Pick<SectionUnitRun, "lithClass" | "ageBaseMa" | "ageTopMa">,
  mappedFault: boolean,
): { kind: ContactKind; hiatusMa: number | null } {
  if (mappedFault) return { kind: "fault", hiatusMa: null };
  if (isPlutonic(a.lithClass) !== isPlutonic(b.lithClass)) return { kind: "intrusive", hiatusMa: null };
  const younger = a.ageBaseMa <= b.ageBaseMa ? a : b;
  const older = younger === a ? b : a;
  // Hiatus = gap between the top of the older unit and the base of the younger unit.
  const gap = older.ageTopMa - younger.ageBaseMa;
  if (gap >= 2) return { kind: "unconformity", hiatusMa: Number(gap.toFixed(1)) };
  return { kind: "conformable", hiatusMa: null };
}

export function buildRuns(samples: readonly SectionSample[]): SectionUnitRun[] {
  const runs: SectionUnitRun[] = [];
  samples.forEach((s, i) => {
    const last = runs[runs.length - 1];
    if (last && last.label === s.label && last.symbol === s.symbol) last.endIdx = i;
    else
      runs.push({
        startIdx: i, endIdx: i, label: s.label, symbol: s.symbol, color: s.color,
        lithClass: s.lithClass, ageBaseMa: s.ageBaseMa, ageTopMa: s.ageTopMa,
      });
  });
  return runs;
}

/**
 * Build the contact list. Faults come only from structures mapped on the map layers
 * (never inferred from an age jump); an age jump without a mapped fault is an unconformity or contact.
 */
export function buildSectionModel(
  samples: readonly SectionSample[],
  structures: readonly MappedStructure[],
  sectionAz: number,
  overrides: Readonly<Record<string, AttitudeOverride>> = {},
  measured: readonly MeasuredAttitude[] = [],
  measuredTolFrac = 0.05,
  /** Azimuth ruas lintasan di posisi tertentu; lintasan yang berbelok memotong bidang dengan sudut berbeda. */
  azAt: (frac: number) => number = () => sectionAz,
): SectionModel {
  const runs = buildRuns(samples);
  const n = Math.max(1, samples.length - 1);
  const tol = Math.max(1.6 / n, 0.0134);
  const faults = structures.filter((s) => !/lipat|fold|anti|syn/i.test(s.type));
  const used = new Set<number>();
  const draft: Array<{ frac: number; kind: ContactKind; hiatus: number | null; mapped: boolean; strike: number | null; faultType: string; between: [string, string] }> = [];

  for (let i = 1; i < runs.length; i++) {
    const a = runs[i - 1];
    const b = runs[i];
    if (isSea(a) || isSea(b)) continue;
    const frac = (a.endIdx + b.startIdx) / 2 / n;
    const fi = faults.findIndex((f, idx) => !used.has(idx) && Math.abs(f.frac - frac) <= tol);
    if (fi >= 0) used.add(fi);
    const c = classifyContact(a, b, fi >= 0);
    const younger = a.ageBaseMa <= b.ageBaseMa ? a : b;
    const older = younger === a ? b : a;
    draft.push({
      frac, kind: c.kind, hiatus: c.hiatusMa, mapped: fi >= 0,
      strike: fi >= 0 ? faults[fi].strikeAz ?? null : null,
      faultType: fi >= 0 ? faults[fi].type : "",
      between: [younger.label, older.label],
    });
  }
  // Mapped faults that do not coincide with a unit change (they cut through one unit).
  faults.forEach((f, idx) => {
    if (used.has(idx)) return;
    const run = runs.find((r) => f.frac * n >= r.startIdx && f.frac * n <= r.endIdx);
    if (run && isSea(run)) return;
    draft.push({ frac: f.frac, kind: "fault", hiatus: null, mapped: true, strike: f.strikeAz ?? null, faultType: f.type, between: [run?.label ?? "", run?.label ?? ""] });
  });
  draft.sort((p, q) => p.frac - q.frac);

  // Each field measurement is used once, by the nearest matching contact within the tolerance.
  const usedM = new Set<number>();
  const boundaries: Boundary[] = draft.map((d) => {
    const id = `c${Math.round(d.frac * 1000)}`;
    const ov = overrides[id] ?? {};
    const kind = ov.kind ?? d.kind;
    const target = kind === "fault" ? "fault" : "contact";
    let mi = -1;
    measured.forEach((m, i) => {
      if (usedM.has(i) || m.target !== target) return;
      const dist = Math.abs(m.frac - d.frac);
      if (dist <= measuredTolFrac && (mi < 0 || dist < Math.abs(measured[mi].frac - d.frac))) mi = i;
    });
    const m = mi >= 0 ? measured[mi] : undefined;
    if (m) usedM.add(mi);
    // Precedence: manual entry in the section table > field measurement (waypoint) > default.
    const strikeAz = ov.strikeAz !== undefined ? ov.strikeAz : m ? m.strikeAz : d.strike;
    const dipSet = typeof ov.dipDeg === "number" && Number.isFinite(ov.dipDeg);
    const trueDip = dipSet ? Math.max(0, Math.min(90, ov.dipDeg as number)) : m ? Math.max(0, Math.min(90, m.dipDeg)) : kind === "fault" ? defaultFaultDip(d.faultType) : DEFAULT_DIP[kind];
    const az = azAt(d.frac);
    const toward: DipToward = ov.toward ?? (m ? dipTowardFromStrike(m.strikeAz, az) : "B");
    return {
      id, fracX: d.frac, kind, trueDipDeg: trueDip,
      apparentDipDeg: apparentDip(trueDip, strikeAz, az), toward,
      assumed: !dipSet && !m, strikeAz, hiatusMa: d.hiatus, mapped: d.mapped, between: d.between,
      ...(m && !dipSet ? { source: m.name } : {}),
    };
  });

  const slotRun: number[] = [];
  const edges = [0, ...boundaries.map((b) => b.fracX), 1];
  for (let s = 0; s < edges.length - 1; s++) {
    const mid = ((edges[s] + edges[s + 1]) / 2) * n;
    let k = runs.findIndex((r) => mid >= r.startIdx - 0.5 && mid <= r.endIdx + 0.5);
    // Slot yang tengahnya laut memakai unit darat terluas di dalamnya; laut digambar terpisah di atasnya.
    if (k >= 0 && isSea(runs[k])) {
      const lo = edges[s] * n;
      const hi = edges[s + 1] * n;
      let best = 0;
      runs.forEach((r, i) => {
        const len = Math.min(hi, r.endIdx + 0.5) - Math.max(lo, r.startIdx - 0.5);
        if (!isSea(r) && len > best) { best = len; k = i; }
      });
    }
    slotRun.push(k >= 0 ? k : 0);
  }
  return { runs, boundaries, slotRun };
}

export interface LayoutGeometry {
  padL: number;
  plotW: number;
  pxPerKm: number;
  pxPerM: number;
  yTop: number;
  yFloor: number;
  /** pixel y of the topographic surface at a section fraction 0..1 */
  surfaceY: (frac: number) => number;
}

export interface LayoutSlot {
  slotIndex: number;
  run: number;
  left: Array<[number, number]>;
  right: Array<[number, number]>;
}

export interface LayoutBoundary {
  id: string;
  index: number;
  path: Array<[number, number]>;
}

const PRIORITY: Record<ContactKind, number> = { fault: 3, intrusive: 2, unconformity: 1, conformable: 0 };

/**
 * Project every contact to depth along its apparent dip and resolve crossings:
 * when two neighbouring planes meet, the unit between them pinches out and the
 * higher-priority plane (fault > intrusive > unconformity > conformable) continues.
 */
export function layoutSection(model: SectionModel, geo: LayoutGeometry, levels = 56): { slots: LayoutSlot[]; boundaries: LayoutBoundary[] } {
  const { boundaries, slotRun } = model;
  const xMin = geo.padL;
  const xMax = geo.padL + geo.plotW;
  const info = boundaries.map((b) => {
    const x0 = geo.padL + b.fracX * geo.plotW;
    const y0 = geo.surfaceY(b.fracX);
    const dir = b.toward === "B" ? 1 : -1;
    const cot = 1 / Math.tan(toRad(Math.max(1, Math.min(89.9, b.apparentDipDeg))));
    // horizontal px moved per vertical px of depth
    const slope = b.apparentDipDeg >= 89.5 ? 0 : (dir * cot * (geo.pxPerKm / 1000)) / geo.pxPerM;
    return { x0, y0, slope };
  });
  const slots: LayoutSlot[] = slotRun.map((run, slotIndex) => ({ slotIndex, run, left: [], right: [] }));
  const paths: LayoutBoundary[] = boundaries.map((b, index) => ({ id: b.id, index, path: [] }));
  let liveB = boundaries.map((_, i) => i);
  let liveS = slots.map((_, i) => i); // slot i lies left of liveB[i]
  for (let l = 0; l <= levels; l++) {
    const y = geo.yTop + ((geo.yFloor - geo.yTop) * l) / levels;
    const xs = (): number[] => liveB.map((bi) => Math.max(xMin, Math.min(xMax, info[bi].x0 + info[bi].slope * (y - info[bi].y0))));
    let x = xs();
    let guard = 0;
    for (let i = 1; i < liveB.length && guard < 200; guard++) {
      if (x[i] <= x[i - 1] + 0.01) {
        // slot liveS[i] (between boundary i-1 and i) pinches out here
        const dropLeft = PRIORITY[boundaries[liveB[i - 1]].kind] < PRIORITY[boundaries[liveB[i]].kind];
        const dropIdx = dropLeft ? i - 1 : i;
        liveB.splice(dropIdx, 1);
        liveS.splice(i, 1);
        x = xs();
        i = Math.max(1, i - 1);
      } else i++;
    }
    liveS.forEach((si, k) => {
      const L = k === 0 ? xMin : x[k - 1];
      const R = k === liveB.length ? xMax : x[k];
      slots[si].left.push([L, y]);
      slots[si].right.push([R, y]);
    });
    liveB.forEach((bi, k) => paths[bi].path.push([x[k], y]));
  }
  return { slots, boundaries: paths };
}
