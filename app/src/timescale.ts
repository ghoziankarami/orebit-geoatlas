// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Orebit (Ghozian Islam Karami)
/**
 * Periode & Epoch ICS untuk legenda mode umur serta chip preset era.
 */
export const ERA_PRESETS = [
  { id: "all", labelId: "Semua", labelEn: "All", top: 0, base: 600 },
  { id: "quaternary", labelId: "Kuarter", labelEn: "Quaternary", top: 0, base: 2.58 },
  { id: "cenozoic", labelId: "Kenozoikum", labelEn: "Cenozoic", top: 0, base: 66.0 },
  { id: "mesozoic", labelId: "Mesozoikum", labelEn: "Mesozoic", top: 66.0, base: 251.902 },
  { id: "paleozoic", labelId: "Paleozoikum", labelEn: "Paleozoic", top: 251.902, base: 538.8 },
  { id: "precambrian", labelId: "Prakambrium", labelEn: "Precambrian", top: 538.8, base: 600 },
] as const;

export const PERIODS = [
  { id: "Kuarter", en: "Quaternary", top: 0, base: 2.58, color: "#F9F97F" },
  { id: "Neogen", en: "Neogene", top: 2.58, base: 23.03, color: "#FFE619" },
  { id: "Paleogen", en: "Paleogene", top: 23.03, base: 66.0, color: "#FD9A52" },
  { id: "Kapur", en: "Cretaceous", top: 66.0, base: 143.1, color: "#7FC64E" },
  { id: "Jura", en: "Jurassic", top: 143.1, base: 201.4, color: "#34B2C9" },
  { id: "Trias", en: "Triassic", top: 201.4, base: 251.902, color: "#812B92" },
  { id: "Perm", en: "Permian", top: 251.902, base: 298.9, color: "#F04028" },
  { id: "Karbon", en: "Carboniferous", top: 298.9, base: 358.9, color: "#67A599" },
  { id: "Devon", en: "Devonian", top: 358.9, base: 419.62, color: "#CB8C37" },
  { id: "Silur", en: "Silurian", top: 419.62, base: 443.1, color: "#B3E1B6" },
  { id: "Ordovisium", en: "Ordovician", top: 443.1, base: 486.85, color: "#009270" },
  { id: "Kambrium", en: "Cambrian", top: 486.85, base: 538.8, color: "#7FA056" },
  { id: "Prakambrium", en: "Precambrian", top: 538.8, base: 600, color: "#F73563" },
] as const;

export const EPOCHS = [
  { id: "Holosen", en: "Holocene", top: 0, base: 0.0117, color: "#FEF2E0" },
  { id: "Plistosen", en: "Pleistocene", top: 0.0117, base: 2.58, color: "#FFF2AE" },
  { id: "Pliosen", en: "Pliocene", top: 2.58, base: 5.333, color: "#FFFF99" },
  { id: "Miosen", en: "Miocene", top: 5.333, base: 23.03, color: "#FFFF00" },
  { id: "Oligosen", en: "Oligocene", top: 23.03, base: 33.9, color: "#FEC07A" },
  { id: "Eosen", en: "Eocene", top: 33.9, base: 56.0, color: "#FDB46C" },
  { id: "Paleosen", en: "Paleocene", top: 56.0, base: 66.0, color: "#FDA75F" },
  { id: "Kapur Akhir", en: "Late Cretaceous", top: 66.0, base: 100.5, color: "#A6D84A" },
  { id: "Kapur Awal", en: "Early Cretaceous", top: 100.5, base: 143.1, color: "#8CCD57" },
  { id: "Jura Akhir", en: "Late Jurassic", top: 143.1, base: 161.5, color: "#B3E3EE" },
  { id: "Jura Tengah", en: "Middle Jurassic", top: 161.5, base: 174.7, color: "#80CFD8" },
  { id: "Jura Awal", en: "Early Jurassic", top: 174.7, base: 201.4, color: "#42AED0" },
  { id: "Trias Akhir", en: "Late Triassic", top: 201.4, base: 237.0, color: "#BD8CC3" },
  { id: "Trias Tengah", en: "Middle Triassic", top: 237.0, base: 247.2, color: "#B168B1" },
  { id: "Trias Awal", en: "Early Triassic", top: 247.2, base: 251.902, color: "#983999" },
  { id: "Perm", en: "Permian", top: 251.902, base: 298.9, color: "#F04028" },
  { id: "Karbon", en: "Carboniferous", top: 298.9, base: 358.9, color: "#67A599" },
  { id: "Devon", en: "Devonian", top: 358.9, base: 419.62, color: "#CB8C37" },
  { id: "Silur", en: "Silurian", top: 419.62, base: 443.1, color: "#B3E1B6" },
  { id: "Ordovisium", en: "Ordovician", top: 443.1, base: 486.85, color: "#009270" },
  { id: "Kambrium", en: "Cambrian", top: 486.85, base: 538.8, color: "#7FA056" },
  { id: "Prakambrium", en: "Precambrian", top: 538.8, base: 600, color: "#F73563" },
] as const;

export function periodName(ma: number | undefined, lang: "id" | "en"): string {
  if (ma === undefined || Number.isNaN(ma)) return "";
  const p = PERIODS.find((x) => ma >= x.top && ma <= x.base);
  return p ? (lang === "id" ? p.id : p.en) : "";
}

const INTERVAL_EN: Record<string, string> = {
  ...Object.fromEntries([...ERA_PRESETS.map((e) => [e.labelId, e.labelEn]), ...EPOCHS.map((p) => [p.id, p.en]), ...PERIODS.map((p) => [p.id, p.en])]),
  Pleistosen: "Pleistocene",
  Tersier: "Tertiary",
  "Pra Tersier": "Pre-Tertiary",
  "Permo Karbon": "Permo-Carboniferous",
  Plio: "Plio",
  Meso: "Mesozoic",
  Paleo: "Paleozoic",
  Plistosen: "Pleistocene",
  Proteroz: "Proterozoic",
  Carbonifer: "Carboniferous",
  "Tidak tercatat": "Not recorded",
};
const PART_EN: Record<string, string> = { Awal: "Early", Tengah: "Middle", Akhir: "Late" };

/** Nama interval pada data ditulis dalam bahasa Indonesia; terjemahkan untuk antarmuka Inggris. */
export function intervalName(raw: unknown, lang: "id" | "en"): string {
  const name = String(raw ?? "").trim();
  if (lang === "id" || !name) return name;
  return name
    .split(/\s*-\s*/)
    .map((part) => {
      const m = /^(.+) (Awal|Tengah|Akhir)$/.exec(part);
      return INTERVAL_EN[part] ?? (m && INTERVAL_EN[m[1]] ? `${PART_EN[m[2]]} ${INTERVAL_EN[m[1]]}` : part);
    })
    .join("-");
}
