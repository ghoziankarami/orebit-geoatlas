# SPDX-License-Identifier: AGPL-3.0-only
# Copyright (c) 2026 Orebit (Ghozian Islam Karami)
"""Gabungkan poligon dengan crosswalk → unit baku, umur (Ma), litologi, confidence, warna.

Keluaran: 03_units.parquet
"""
import geopandas as gpd
import pandas as pd

from common import out_dir, read_csv, region_arg

region = region_arg()
od = out_dir(region)
u = gpd.read_parquet(od / "02_units.parquet")
cw = read_csv("crosswalk.csv")[["source_id", "symbol_orig", "name_orig", "unit_id"]]
units = read_csv("units.csv")
ics = read_csv("ics_intervals.csv")
ics["top_ma"] = ics.top_ma.astype(float)
ics["base_ma"] = ics.base_ma.astype(float)
ics["width"] = ics.base_ma - ics.top_ma
ics_coarse = ics[ics["rank"] != "epoch"]
lith = read_csv("lithology.csv")[["lith_class", "parent"]]


def ics_color(age_base: float) -> str:
    hit = ics[(ics.top_ma < age_base) & (ics.base_ma >= age_base)]
    if hit.empty:
        return ""
    return hit.sort_values("width").iloc[0].color_hex


def ics_color_coarse(age_base: float) -> str:
    hit = ics_coarse[(ics_coarse.top_ma < age_base) & (ics_coarse.base_ma >= age_base)]
    if hit.empty:
        return ""
    return hit.sort_values("width").iloc[0].color_hex


# Simbol yang sama dapat dipakai dua formasi pada satu sumber, jadi nama ikut menjadi kunci.
# Baris tanpa pasangan nama memakai crosswalk pertama untuk simbolnya; satu poligon tidak boleh tergandakan.
n_src = len(u)
u["name_orig"] = u["name_orig"].fillna("")
u = u.merge(cw.drop_duplicates(["source_id", "symbol_orig", "name_orig"]), on=["source_id", "symbol_orig", "name_orig"], how="left")
by_symbol = cw.drop_duplicates(["source_id", "symbol_orig"]).set_index(["source_id", "symbol_orig"]).unit_id
fallback = pd.Series(by_symbol.reindex(pd.MultiIndex.from_frame(u[["source_id", "symbol_orig"]])).to_numpy(), index=u.index)
u["unit_id"] = u.unit_id.fillna(fallback)
assert len(u) == n_src, "crosswalk menggandakan poligon"
u = u.merge(units, on="unit_id", how="left")
u["age_top_ma"] = pd.to_numeric(u.age_top_ma, errors="coerce")
u["age_base_ma"] = pd.to_numeric(u.age_base_ma, errors="coerce")
u["color_hex"] = [c if isinstance(c, str) and c else (ics_color(b) if pd.notna(b) else "")
                  for c, b in zip(u.color_hex, u.age_base_ma)]
u["color_hex_coarse"] = [ics_color_coarse(b) if pd.notna(b) else "" for b in u.age_base_ma]
u = u.merge(lith, on="lith_class", how="left").rename(columns={"parent": "lith_parent"})
u["lith_parent"] = u.lith_parent.fillna("")
if "confidence" not in u.columns:
    u["confidence"] = "auto"
u["confidence"] = u["confidence"].replace("", "auto").fillna("auto")

unmapped = u.unit_id.isna() | (u.unit_id == "")
print(f"Terpetakan: {(~unmapped).sum():,} / {len(u):,} poligon ({(~unmapped).mean():.1%}).")
if unmapped.any():
    print("Belum dikurasi (tampil abu-abu):", u.loc[unmapped, ["source_id", "symbol_orig"]].drop_duplicates().head(20).to_string(index=False))

u.to_parquet(od / "03_units.parquet")
