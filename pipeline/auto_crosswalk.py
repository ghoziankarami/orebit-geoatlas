# SPDX-License-Identifier: AGPL-3.0-only
# Copyright (c) 2026 Orebit (Ghozian Islam Karami)
"""Klasifikasi OTOMATIS crosswalk untuk baris yang unit_id-nya masih kosong.

BUKAN pengganti kurasi manual (lihat docs/kurasi-crosswalk.md) — ini best-effort mekanis untuk
region berskala besar di mana kurasi tangan per-formasi belum selesai. Setiap unit yang dibuat
lewat skrip ini ditandai "[AUTO]" di kolom description dan `confidence="auto"`.

Pemakaian:
    python3 auto_crosswalk.py <wilayah>
"""
from __future__ import annotations

import json
import re
import sys
from collections import Counter

from common import OUT, RAW, REF, read_csv, region_arg

# --- 1. Umur: istilah umurobj sumber -> (top_ma, base_ma) ------------------------------------
AGE_MAP: dict[str, tuple[float, float]] = {
    "holosen": (0.0, 0.0117),
    "holocene": (0.0, 0.0117),
    "plistosen": (0.0117, 2.58),
    "pleistosen": (0.0117, 2.58),
    "pleistocene": (0.0117, 2.58),
    "kuarter": (0.0, 2.58),
    "quaternary": (0.0, 2.58),
    "pliosen": (2.58, 5.333),
    "pliocene": (2.58, 5.333),
    "miosen": (5.333, 23.03),
    "miocene": (5.333, 23.03),
    "miosen akhir": (5.333, 11.63),
    "miosen tengah": (11.63, 15.98),
    "miosen awal": (15.98, 23.03),
    "neogen": (2.58, 23.03),
    "neogene": (2.58, 23.03),
    "oligosen": (23.03, 33.9),
    "oligocene": (23.03, 33.9),
    "eosen": (33.9, 56.0),
    "eocene": (33.9, 56.0),
    "paleosen": (56.0, 66.0),
    "paleocene": (56.0, 66.0),
    "paleogen": (23.03, 66.0),
    "paleogene": (23.03, 66.0),
    "tersier": (2.58, 66.0),
    "tertiary": (2.58, 66.0),
    "kenozoikum": (0.0, 66.0),
    "cenozoic": (0.0, 66.0),
    "kuarter - tersier": (0.0, 66.0),
    "plio - plistosen": (0.0117, 5.333),
    "plio-plistosen": (0.0117, 5.333),
    "kapur": (66.0, 143.1),
    "cretaceous": (66.0, 143.1),
    "kapur akhir": (66.0, 100.5),
    "kapur awal": (100.5, 143.1),
    "jura": (143.1, 201.4),
    "jurassic": (143.1, 201.4),
    "jura akhir": (143.1, 161.5),
    "jura tengah": (161.5, 174.7),
    "jura awal": (174.7, 201.4),
    "trias": (201.4, 251.902),
    "triassic": (201.4, 251.902),
    "trias akhir": (201.4, 237.0),
    "trias tengah": (237.0, 247.2),
    "trias awal": (247.2, 251.902),
    "mesozoikum": (66.0, 251.902),
    "mesozoic": (66.0, 251.902),
    "perm": (251.902, 298.9),
    "permian": (251.902, 298.9),
    "karbon": (298.9, 358.9),
    "carbonifer": (298.9, 358.9),
    "carboniferous": (298.9, 358.9),
    "permo karbon": (251.902, 358.9),
    "permo-karbon": (251.902, 358.9),
    "permo - karbon": (251.902, 358.9),
    "devon": (358.9, 419.62),
    "devonian": (358.9, 419.62),
    "silur": (419.62, 443.1),
    "silurian": (419.62, 443.1),
    "ordovisium": (443.1, 486.85),
    "ordovician": (443.1, 486.85),
    "kambrium": (486.85, 538.8),
    "cambrian": (486.85, 538.8),
    "paleozoikum": (251.902, 538.8),
    "paleozoic": (251.902, 538.8),
    "proteroz": (538.8, 2500.0),
    "prakambrium": (538.8, 4567.0),
    "precambrian": (538.8, 4567.0),
    "meso - paleo": (66.0, 538.8),
    "pra tersier": (66.0, 538.8),
    "pra-tersier": (66.0, 538.8),
    "pra - tersier": (66.0, 538.8),
}


def age_for(term: str | None) -> tuple[float | None, float | None]:
    """Petakan istilah umur tunggal atau rentang gabungan ('miosen - pliosen') ke (top_ma, base_ma)."""
    if not term:
        return None, None
    norm = re.sub(r"\s+", " ", term.strip().lower()).replace("–", "-").replace("—", "-")
    if norm in AGE_MAP:
        return AGE_MAP[norm]
    parts = [p.strip() for p in re.split(r"\s*[-/]\s*", norm) if p.strip()]
    if len(parts) >= 2:
        hits = [AGE_MAP[p] for p in parts if p in AGE_MAP]
        if len(hits) == len(parts):
            return min(h[0] for h in hits), max(h[1] for h in hits)
    return None, None


# --- 2. Litologi: kata kunci -> lith_class (urutan spesifik -> umum) --------------------------
LITH_RULES: list[tuple[str, str]] = [
    (
        r"vulkanik|volcanic|\blava\b|\btuf|andesit|dasit|basal|basalt|breksi.*gunungapi|piroklastik|gunungapi|ignimbrit|lahar|riolit|rhyolit|trakit|centre|center\b",
        "volcanic",
    ),
    (
        r"batugamping|limestone|karbonat|terumbu|koral|coral|dolomit|kalkarenit|kalsilutit|napal|marl",
        "carbonate",
    ),
    (r"bancuh|melange|m[eé]lange|campuran|olistostrom", "melange"),
    (
        r"komplek.*malih|malihan|metamorf|metamorphic|sekis|schist|filit|phyllite|batusabak|slate|milonit|gneiss|kuarsit|quartzite|marmer|marble|am[fp]h?ibolit|eklogit",
        "metamorphic",
    ),
    (
        r"ofiolit|ophiolite|gabbro|gabro|peridotit|ultrabasa|ultramafik|ultramafic|serpentinit|serpentin|dunit|harzburgit|piroksenit|diabas|mikrogabro",
        "plutonic_mafic",
    ),
    (
        r"granit|granodiorit|tonalit|adamelit|monzonit|diorit|porfir|porphyry|intrusi|\bstok\b|\bretas\b|dyke|\bsill\b|mikrodiorit|pegmatit",
        "plutonic_felsic",
    ),
    (
        r"aluvium|alluvium|aluvial|endapan|\brawa\b|gambut|peat|pantai|\bsungai\b|koluvium|residu|pasir kuarsa|terumbu kuarter",
        "unconsolidated",
    ),
]
DEFAULT_LITH = "siliciclastic"


def lith_for(text: str) -> str:
    t = text.lower()
    for pattern, lith in LITH_RULES:
        if re.search(pattern, t):
            return lith
    return DEFAULT_LITH


def sanitize_id(s: str) -> str:
    return re.sub(r"[^A-Z0-9_]", "", s.upper().replace(" ", "_").replace("-", "_"))


# Notasi stratigrafi Peta Geologi PSG/Badan Geologi: awalan simbol -> umur. Urutan = prioritas (spesifik dahulu).
SYMBOL_PREFIXES: list[tuple[str, float, float, str]] = [
    ("QT", 0.0117, 5.333, "Plio-Plistosen"),
    ("TQ", 0.0117, 5.333, "Plio-Plistosen"),
    ("Qh", 0.0, 0.0117, "Holosen"),
    ("Qp", 0.0117, 2.58, "Pleistosen"),
    ("Q", 0.0, 2.58, "Kuarter"),
    ("Tom", 5.333, 33.9, "Oligosen - Miosen"),
    ("Teo", 23.03, 56.0, "Eosen - Oligosen"),
    ("Tem", 5.333, 56.0, "Eosen - Miosen"),
    ("Tpe", 33.9, 66.0, "Paleosen - Eosen"),
    ("Tpo", 23.03, 66.0, "Paleogen"),
    ("Tmp", 2.58, 23.03, "Neogen"),
    ("Tp", 2.58, 5.333, "Pliosen"),
    ("Tm", 5.333, 23.03, "Miosen"),
    ("To", 23.03, 33.9, "Oligosen"),
    ("Te", 33.9, 56.0, "Eosen"),
    ("TK", 33.9, 143.1, "Kapur - Paleogen"),
    ("KT", 33.9, 143.1, "Kapur - Paleogen"),
    ("JK", 66.0, 201.4, "Jura - Kapur"),
    ("KJ", 66.0, 201.4, "Jura - Kapur"),
    ("TRJ", 143.1, 251.902, "Trias - Jura"),
    ("RJ", 143.1, 251.902, "Trias - Jura"),
    ("TRj", 143.1, 251.902, "Trias - Jura"),
    ("TR", 201.4, 251.902, "Trias"),
    ("Tr", 201.4, 251.902, "Trias"),
    ("PzTR", 201.4, 538.8, "Paleozoikum - Trias"),
    ("PzT", 201.4, 538.8, "Paleozoikum - Trias"),
    ("PzM", 66.0, 538.8, "Paleozoikum - Mesozoikum"),
    ("Pz", 251.902, 538.8, "Paleozoikum"),
    ("PT", 201.4, 298.9, "Perm - Trias"),
    ("CP", 251.902, 358.9, "Karbon - Perm"),
    ("PC", 251.902, 358.9, "Karbon - Perm"),
    ("pC", 538.8, 4567.0, "Prakambrium"),
    ("pT", 66.0, 538.8, "Pra Tersier"),
    ("T", 2.58, 66.0, "Tersier"),
    ("M", 66.0, 251.902, "Mesozoikum"),
    ("K", 66.0, 143.1, "Kapur"),
    ("J", 143.1, 201.4, "Jura"),
    ("PE", 33.9, 66.0, "Paleosen - Eosen"),
    ("P", 251.902, 298.9, "Perm"),
    ("C", 298.9, 358.9, "Karbon"),
    ("D", 358.9, 419.62, "Devon"),
    ("SF", 2.58, 23.03, "Neogen"),  # bancuh zona Sesar Sorong
    ("S", 419.62, 443.1, "Silur"),
    ("O", 443.1, 486.85, "Ordovisium"),
]
# Lembar Jawa skala 1:100.000 memakai satu huruf kala Tersier (Pb = Pliosen, Mt = Miosen, Oml = Oligo-Miosen).
# Notasi ini berbenturan dengan zaman Paleozoikum, sehingga hanya dipakai bila umur sumber mendukungnya.
SYMBOL_ALTERNATES: list[tuple[str, float, float, str]] = [
    ("Om", 5.333, 33.9, "Oligosen - Miosen"),
    ("O", 23.03, 33.9, "Oligosen"),
    ("M", 5.333, 23.03, "Miosen"),
    ("P", 2.58, 5.333, "Pliosen"),
    ("E", 33.9, 56.0, "Eosen"),
]


def symbol_age_candidates(sym: str) -> list[tuple[float, float, str]]:
    """Semua pembacaan umur yang mungkin dari satu simbol; pembacaan utama di urutan pertama."""
    s = (sym or "").strip()
    primary = next(((t, b, n) for p, t, b, n in SYMBOL_PREFIXES if s.startswith(p)), None)
    return ([primary] if primary else []) + [(t, b, n) for p, t, b, n in SYMBOL_ALTERNATES if s.startswith(p)]


def infer_age_from_symbol(sym: str) -> tuple[float | None, float | None, str]:
    """Fallback umur dari notasi simbol bila sumber tidak memuat istilah umur."""
    cands = symbol_age_candidates(sym)
    return cands[0] if cands else (None, None, "")


def main() -> None:
    region = region_arg()
    geojson_path = RAW / region / "esdm" / "esdm_litologi.geojson"
    parquet_path = OUT / region / "02_units.parquet"
    by_symbol_age: dict[str, Counter] = {}
    if geojson_path.exists():
        feats = json.loads(geojson_path.read_text())["features"]
        for f in feats:
            p = f["properties"]
            sym = p.get("simobj")
            by_symbol_age.setdefault(sym, Counter())[p.get("umurobj")] += 1
    elif parquet_path.exists():
        import pandas as pd
        gdf = pd.read_parquet(parquet_path, columns=["symbol_orig", "desc_orig"])
        for r in gdf.itertuples():
            if r.desc_orig:
                for part in str(r.desc_orig).split("|"):
                    part = part.strip()
                    if part and age_for(part) != (None, None):
                        by_symbol_age.setdefault(r.symbol_orig, Counter())[part] += 1
    else:
        sys.exit(f"Tidak ada {geojson_path} atau {parquet_path}. Jalankan 01_ingest.py & 02_validate.py {region} dulu.")

    crosswalk = read_csv("crosswalk.csv")
    units = read_csv("units.csv")
    existing_ids = set(units.unit_id)
    curated_lookup = {
        (r.symbol_orig, r.name_orig): r.unit_id
        for r in crosswalk.itertuples()
        if r.unit_id
    }

    sources = read_csv("sources.csv")
    region_source_ids = set(sources[sources.file_key.str.startswith(f"{region}/")].source_id)
    region_symbol_lookup = {
        r.symbol_orig: r.unit_id
        for r in crosswalk.itertuples()
        if r.unit_id and r.source_id in region_source_ids
    }
    todo = crosswalk[(crosswalk.source_id.isin(region_source_ids)) & (crosswalk.unit_id.fillna("") == "")]

    print(f"{len(todo)} baris crosswalk region {region!r} belum ada unit_id.")

    new_unit_rows = []
    assigned = 0
    reused = 0
    for idx, row in todo.iterrows():
        sym, name, note = row.symbol_orig, row.name_orig, row.note
        remark = note.split("|")[-1].strip() if "|" in str(note) else ""
        key = (sym, name)

        if key in curated_lookup:
            uid = curated_lookup[key]
            reused += 1
        elif sym in region_symbol_lookup:
            uid = region_symbol_lookup[sym]
            reused += 1
        else:
            base_id = sanitize_id(sym) or "UNIT"
            uid = base_id
            suffix = 2
            while uid in existing_ids:
                uid = f"{base_id}_{region.upper()[:3]}{suffix}"
                suffix += 1
            existing_ids.add(uid)
            curated_lookup[key] = uid
            region_symbol_lookup[sym] = uid

            age_term = by_symbol_age.get(sym, Counter()).most_common(1)
            age_term = age_term[0][0] if age_term else None
            top_ma, base_ma = age_for(age_term)
            if top_ma is None:
                top_ma, base_ma, pfx_label = infer_age_from_symbol(sym)
                if pfx_label and not age_term:
                    age_term = pfx_label
            lith = lith_for(f"{name} {remark}")
            new_unit_rows.append({
                "unit_id": uid,
                "formation": name or sym,
                "symbol_std": sym,
                "lith_class": lith,
                "lith_detail": "",
                "age_top_ma": top_ma if top_ma is not None else "",
                "age_base_ma": base_ma if base_ma is not None else "",
                "interval_top": age_term or "",
                "interval_base": age_term or "",
                "color_hex": "",
                "confidence": "auto",
                "description": f"[AUTO] {remark or name or sym} — umur sumber: {age_term or 'tidak diketahui'}",
            })
            assigned += 1

        crosswalk.loc[idx, "unit_id"] = uid

    if new_unit_rows:
        import pandas as pd
        units = pd.concat([units, pd.DataFrame(new_unit_rows)], ignore_index=True)
        units.to_csv(REF / "units.csv", index=False)
    crosswalk.to_csv(REF / "crosswalk.csv", index=False)

    no_age = sum(1 for r in new_unit_rows if r["age_top_ma"] == "")
    print(f"Selesai: {assigned} unit baru dibuat [AUTO], {reused} dipakai ulang dari region lain.")
    if no_age:
        print(f"[PERINGATAN] {no_age} unit baru tanpa umur (umurobj sumber tidak dikenali/kosong) — cek manual.")
    lith_counts = Counter(r["lith_class"] for r in new_unit_rows)
    print("Distribusi lith_class unit baru:", dict(lith_counts))


if __name__ == "__main__":
    main()
