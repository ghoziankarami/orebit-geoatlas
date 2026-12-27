# SPDX-License-Identifier: AGPL-3.0-only
# Copyright (c) 2026 Orebit (Ghozian Islam Karami)
"""Cocokkan nama, umur, dan litologi unit [AUTO] dengan atribut layanan Geologi Litologi ESDM.

Masukan : reference/esdm_attributes.csv — kombinasi unik (wilayah, simbol, nama, umur) dari
          https://geoportal.esdm.go.id/gis4/rest/services/BGS_PM/Geologi_Litologi/MapServer/0
Keluaran: reference/units.csv dan reference/crosswalk.csv (idempoten; unit `curated` tidak diubah isinya).

Aturan umur: notasi simbol dan umur ESDM adalah dua sumber terpisah.
- Bila keduanya beririsan, dipakai yang lebih sempit. Pengecualian: simbol dua umur (KT, Tom, TRJ) dan simbol "T" tetap
  memakai rentang simbol, karena atribut ESDM hanya mencatat satu istilah umur.
- Bila bertentangan, umur dari simbol dipertahankan dan unit menjadi `flagged` dengan penjelasan.
- Bila tidak ada satu pun, umur dinyatakan tidak tercatat (bukan "Kambrium–Holosen").

Pemakaian: python3 reconcile_esdm.py
"""
from __future__ import annotations

import csv
import re
from collections import Counter, defaultdict

from auto_crosswalk import age_for, lith_for, symbol_age_candidates
from common import REF

UNKNOWN = "Tidak tercatat"
UNKNOWN_COLOR = "#C9CED1"

# Crosswalk yang memasangkan simbol ke formasi lain dari nama pada lembar sumber: (source_id, simbol, nama sumber).
# Nilai = unit_id pengganti; None berarti dibuat unit [AUTO] baru dengan nama sumber.
REMAP: dict[tuple[str, str, str], str | None] = {
    ("12", "Qa", "Aluvial"): "QA",
    ("14", "Qa", "Aluvial"): "QA",
    ("12", "Tmw", "Formasi Wonocolo"): None,
    ("12", "Tmh", "Formasi Honje"): None,
    ("12", "Tmc", "Formasi Cimapag"): None,
    ("12", "Tmj", "Formasi Jonggrangan"): None,
    ("12", "Qvg", "Batuan gunungapi genuk"): None,
    ("12", "Qvm", "Batuan gunungapi Tak terpisahkan"): None,
    ("12", "Qvb", "Breksi gunungapi"): None,
    ("16", "Teok", "Karangan Formation"): None,
    ("18", "Teot", "Batuan Gunungapi Papayato"): None,
    ("23", "Tmpp", "Batugamping Puri"): None,
    ("23", "Tmm", "Batuan Gunungapi Moon"): None,
    ("23", "Tpml", "Batuan Ofiolit"): None,
    ("23", "Qpj", "Formasi Jamur"): None,
}

# Simbol sumber yang sebenarnya bukan notasi stratigrafi: (nama, lith_class, lith_detail, top, base, interval)
WORDS = {
    "pasir": ("Endapan Pasir", "unconsolidated", "pasir lepas", 0.0, 2.58, "Kuarter"),
    "coral": ("Terumbu Koral", "carbonate", "terumbu koral", 0.0, 2.58, "Kuarter"),
    "sunga": ("Sungai (tubuh air)", "unconsolidated", "tubuh air, bukan satuan batuan", 0.0, 0.0117, "Holosen"),
    "sngi": ("Sungai (tubuh air)", "unconsolidated", "tubuh air, bukan satuan batuan", 0.0, 0.0117, "Holosen"),
    "rawa": ("Endapan Rawa", "unconsolidated", "lumpur, gambut", 0.0, 0.0117, "Holosen"),
    "waduk": ("Waduk (tubuh air)", "unconsolidated", "tubuh air, bukan satuan batuan", 0.0, 0.0117, "Holosen"),
    "kawah": ("Kawah gunungapi", "volcanic", "kawah, bukan satuan batuan terpetakan", 0.0, 2.58, "Kuarter"),
    "pulau": ("Pulau (satuan tidak tercantum)", "unconsolidated", "tidak tercantum pada data sumber", 0.0, 2.58, "Kuarter"),
}
# Nama lembar yang tersimpan sebagai nama satuan pada data sumber.
SHEET_AS_NAME = {"RUTENG", "ENDE", "UNK"}
NO_NAME = {"unk", "formasiunk"}
TYPOS = {"Quarternary": "Quaternary", "Batuna ": "Batuan ", "Yawce": "Yawee", "Aidunu": "Aiduna", "Batupasit": "Batupasir",
         "Formas ": "Formasi ", "Ultramaphic": "Ultramafic", "Jurrasic": "Jurassic", "Bat.": "Batuan ", "Bt.": "Batuan ",
         "Kel.": "Kelompok", "Anngota": "Anggota", "Batugampin ": "Batugamping ", "Tdk ": "Tidak "}
# Nama sumber pada kolom formasi menunjuk satuan lain dari batuan yang dipetakan.
SOURCE_NAME_WINS = {"MPIRO": "Intrusi Rokan", "MPIL": "Granit Lamacut", "QPS_SUM2": "Formasi Samosir", "QCL_SUM2": "Batugamping Koral"}

GENERIC = set(
    "formasi formation anggota member batuan rock rocks gunungapi volcanic volcanics kompleks komplek complex granit granite "
    "batugamping limestone endapan deposit deposits kelompok group muda tua younger older satuan intrusi intrusive tak".split()
)
MEMBER = re.compile(r"\b(anggota|ann?gota|member|satuan|fasies)\b", re.I)
# Simbol gabungan dua umur; versi lama hanya membaca huruf pertamanya (Tom = Oligosen saja, Pz = Perm saja).
COMPOUND = ("Tom", "Teo", "Tem", "Tpe", "Tpo", "TRJ", "TRj", "Pz", "PT", "TK", "KT", "KJ", "TQ", "MT")
# Singkatan nama batuan, bukan notasi umur (diorit, diabas, ofiolit, serpentinit, basal, andesit).
ROCK_ABBR = {"Di", "Da", "Of", "Op", "Sp", "Ba", "An"}
DETAIL = {
    "volcanic": "batuan gunungapi", "carbonate": "batugamping", "metamorphic": "batuan malihan", "melange": "bancuh/melange",
    "plutonic_felsic": "batuan intrusi felsik–menengah", "plutonic_mafic": "batuan mafik–ultramafik",
    "unconsolidated": "endapan lepas", "siliciclastic": "batuan sedimen klastik",
}


def norm(s: str) -> str:
    return re.sub(r"[^a-z0-9]", "", (s or "").lower())


def tokens(s: str) -> set[str]:
    return {w[:5] for w in re.findall(r"[a-z]{3,}", (s or "").lower()) if w not in GENERIC}


def to_id(name: str) -> str:
    """'Palembang Formation' -> 'Formasi Palembang' (hanya pola yang tidak ambigu)."""
    m = re.fullmatch(r"(.+?) (Volcanic Formation|Limestone Formation|Formation|Group|Volcanic|Centre)", name)
    if not m:
        return name
    head = {"Volcanic Formation": "Formasi Gunungapi", "Limestone Formation": "Formasi Batugamping", "Formation": "Formasi",
            "Group": "Kelompok", "Volcanic": "Batuan Gunungapi", "Centre": "Pusat Gunungapi"}[m.group(2)]
    return f"{head} {m.group(1)}"


def fix_typos(name: str) -> str:
    for wrong, right in TYPOS.items():
        name = name.replace(wrong, right)
    return " ".join(name.split())


def lith_from_names(*names: str) -> str:
    text = " ".join(names)
    return "metamorphic" if re.search(r"malih|\bmeta|schist|gneiss", text, re.I) else lith_for(text)


def resolve_age(symbol: str, term: str | None, region: str = "", name: str = ""):
    """Kembalikan (top, base, label, konflik) dari notasi simbol dan istilah umur ESDM."""
    cands = symbol_age_candidates(symbol)
    if region == "sumatra" and symbol.startswith("Pu"):  # lembar Sumatra: u = upper, Paleozoikum Atas tak terbagi
        cands = [(251.902, 358.9, "Karbon - Perm")]
    if len(symbol) == 1 or symbol in ROCK_ABBR:
        cands = []
    elif region == "jawa" and symbol[0] in "MPOE" and not re.search(r"sekis|ultrabas|filit|serpentin|malih", name, re.I):
        cands = cands[1:] + cands[:1]  # lembar Jawa 1:100.000 memakai satu huruf kala Tersier
    top, base = age_for(term)
    if top is None:
        return (*cands[0], False) if cands else (0.0, 538.8, UNKNOWN, False)
    if not cands:
        return top, base, term, False
    for c_top, c_base, label in cands:
        if min(c_base, base) - max(c_top, top) > 1e-6:
            keep_symbol = " - " in label or label == "Tersier"
            narrower = c_top <= top and c_base >= base and not keep_symbol
            return (top, base, term, False) if narrower else (c_top, c_base, label, False)
    return (*cands[0], True)


def load(name: str) -> tuple[list[str], list[dict[str, str]]]:
    with (REF / name).open(encoding="utf-8", newline="") as fh:
        reader = csv.DictReader(fh)
        return list(reader.fieldnames or []), list(reader)


def save(name: str, fields: list[str], rows: list[dict[str, str]]) -> None:
    with (REF / name).open("w", encoding="utf-8", newline="") as fh:
        writer = csv.DictWriter(fh, fieldnames=fields, lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)


def main() -> None:
    _, esdm = load("esdm_attributes.csv")
    unit_fields, units = load("units.csv")
    cw_fields, crosswalk = load("crosswalk.csv")
    _, sources = load("sources.csv")
    region_of = {s["source_id"]: s["file_key"].split("/", 1)[0] for s in sources}
    by_id = {u["unit_id"]: u for u in units}

    by_symbol: dict[tuple[str, str], list[dict[str, str]]] = defaultdict(list)
    for r in esdm:
        by_symbol[(r["region"], r["symbol"])].append(r)

    # 1. Crosswalk: simbol yang dipasangkan ke formasi lain.
    for row in crosswalk:
        key = (row["source_id"], row["symbol_orig"], row["name_orig"])
        if key not in REMAP:
            continue
        uid = REMAP[key]
        if uid is None:
            region, name = region_of[row["source_id"]], row["name_orig"]
            uid = f"{norm(name)[-8:].upper()}_{re.sub(r'[^A-Z0-9]', '', row['symbol_orig'].upper())}"
            if uid not in by_id:
                lith = lith_for(name)
                unit = dict.fromkeys(unit_fields, "")
                unit.update(unit_id=uid, formation=name, symbol_std=row["symbol_orig"], lith_class=lith,
                            lith_detail=DETAIL[lith], confidence="auto", description=f"[AUTO] {name}")
                units.append(unit)
                by_id[uid] = unit
        row["unit_id"] = uid

    used: dict[str, list[dict[str, str]]] = defaultdict(list)
    for row in crosswalk:
        used[row["unit_id"]].append(row)

    stats: Counter = Counter()
    for u in units:
        uid = u["unit_id"]
        rows = used.get(uid, [])
        if u["confidence"] == "curated" or "[KONFLIK]" in u["description"] and "simbol peta" not in u["description"]:
            continue
        symbol = u["symbol_std"]
        word = WORDS.get(symbol.lower())
        if word:
            name, lith, detail, top, base, interval = word
            u.update(formation=name, lith_class=lith, lith_detail=detail, age_top_ma=str(top), age_base_ma=str(base),
                     interval_top=interval, interval_base=interval, color_hex="",
                     description=f"[AUTO] {name} — umur sumber: tidak tercatat (label sumber: {symbol})")
            stats["label bukan simbol stratigrafi"] += 1
            continue

        # Baris ESDM untuk simbol yang sama di wilayah yang sama; nama yang cocok diutamakan.
        cands = [e for r in rows for e in by_symbol.get((region_of[r["source_id"]], r["symbol_orig"]), [])]
        wanted = {norm(r["name_orig"]) for r in rows} | {norm(u["formation"])}
        wanted.discard(norm(symbol))
        named = [e for e in cands if {norm(e["name_id"]), norm(e["name_en"])} & (wanted - {""})]
        unnamed = norm(u["formation"]) == norm(symbol) or u["formation"] in SHEET_AS_NAME

        # 2. Nama: isi yang hanya berupa simbol/nama lembar, dan lengkapi anggota formasi.
        u["formation"] = fix_typos(u["formation"])
        old_name = u["formation"]
        ids: Counter = Counter()
        for e in cands:
            if e["name_id"] and norm(e["name_id"]) not in NO_NAME | {norm(symbol)}:
                ids[(e["name_id"], e["name_en"])] += int(e["polygons"])
        best, n_best = ids.most_common(1)[0] if ids else (("", ""), 0)
        name_en = ""
        if unnamed:
            if best[0] and n_best >= 0.8 * sum(ids.values()):
                u["formation"], name_en = best
                u["formation"] = fix_typos(u["formation"])
                named = [e for e in cands if (e["name_id"], e["name_en"]) == best]
                stats["nama diisi dari ESDM"] += 1
            else:
                u["formation"] = f"Satuan {symbol} (nama tidak tercantum)"
                u["lith_detail"] = "tidak tercantum pada data sumber"
                stats["nama tidak tersedia"] += 1
        elif uid in SOURCE_NAME_WINS:
            u["formation"] = SOURCE_NAME_WINS[uid]
        elif (member := next((fix_typos(r["name_orig"]) for r in rows if int(r["source_id"]) >= 9), "")) \
                and MEMBER.search(member) and not MEMBER.search(old_name):
            if not tokens(member) & tokens(old_name):
                u["formation"] = f"{member}, {to_id(old_name)}"
                stats["nama anggota dilengkapi"] += 1

        # 3. Litologi: hanya bila nama menyebut batuannya secara eksplisit.
        lith = lith_from_names(u["formation"].split(",")[0], name_en)
        if u["formation"] != old_name and lith != "siliciclastic" and lith != u["lith_class"]:
            u.update(lith_class=lith, lith_detail=DETAIL[lith])
            stats["litologi mengikuti nama"] += 1
        if uid == "QD":
            u.update(formation="Diorit Kuarsa Batubesi", lith_class="plutonic_felsic", lith_detail="diorit kuarsa")

        # 4. Umur.
        pool = named or (cands if len({e["age"] for e in cands}) == 1 else [])
        ages: Counter = Counter()
        for e in pool:
            if e["age"]:
                ages[e["age"]] += int(e["polygons"])
        term = ages.most_common(1)[0][0] if ages else None
        top, base, label, conflict = resolve_age(symbol, term, region_of[rows[0]["source_id"]] if rows else "", u["formation"])
        cur = (float(u["age_top_ma"] or 0), float(u["age_base_ma"] or 538.8))
        # Sub-kala yang sudah lebih rinci dan masih di dalam hasil baru tetap dipertahankan.
        finer = u["age_top_ma"] and top - 1e-6 <= cur[0] and cur[1] <= base + 0.02 and cur != (0.0, 538.8) and not conflict
        finer = finer and not symbol.startswith(COMPOUND) and not (label == UNKNOWN and symbol in ROCK_ABBR)
        if re.match(r"^(TML|TMM|TMU)(_|$)", uid):
            finer = True
        if not finer:
            if cur != (top, base):
                stats["umur dikoreksi"] += 1
            u.update(age_top_ma=str(top), age_base_ma=str(base), interval_top=label, interval_base=label,
                     color_hex=UNKNOWN_COLOR if label == UNKNOWN else "")
        stats["konflik umur"] += conflict
        u["confidence"] = "flagged" if conflict else "auto"
        shown = u["interval_top"] if u["interval_top"] == u["interval_base"] else f"{u['interval_base']}–{u['interval_top']}"
        if conflict:
            u["description"] = f"[AUTO][KONFLIK] {u['formation']} — simbol peta {symbol}: {label}; atribut layanan ESDM: {term}. Umur perlu diperiksa pada lembar asli."
        elif term:
            u["description"] = f"[AUTO] {u['formation']} — umur sumber: {term}"
        else:
            u["description"] = f"[AUTO] {u['formation']} — umur sumber: tidak tercatat" + ("" if shown == UNKNOWN else f" (dari simbol {symbol}: {shown})")

    save("units.csv", unit_fields, units)
    save("crosswalk.csv", cw_fields, crosswalk)
    print(f"{len(units)} unit. " + "; ".join(f"{k}: {v}" for k, v in sorted(stats.items())))


if __name__ == "__main__":
    main()
