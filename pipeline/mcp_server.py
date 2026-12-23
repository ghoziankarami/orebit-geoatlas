#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-only
# Copyright (c) 2026 Orebit (Ghozian Islam Karami)
"""Headless MCP server for Orebit GeoAtlas (`python3 -m pipeline.mcp_server`).

Provides deterministic Indonesian 8-region geological map intelligence,
stratigraphic/lithology crosswalk classification, confidence-honest unit lookup
(`curated` / `auto` / `flagged`), and bounding-box exploration handoffs for
Orebit GeoSuite and Orebit PitOpt.

The JSON-RPC transport and queries use the standard library. PNG and PDF use Matplotlib.
"""
from __future__ import annotations

import base64
from collections import Counter
import csv
import io
import json
import math
import re
import sys
from pathlib import Path

PIPE_DIR = Path(__file__).resolve().parent
if str(PIPE_DIR) not in sys.path:
    sys.path.insert(0, str(PIPE_DIR))

from auto_crosswalk import age_for, lith_for  # noqa: E402
from common import EQUAL_AREA_CRS, REF, REGION_BBOX, REGION_ORDER, ROOT  # noqa: E402

MCP_PROTOCOL_VERSION = "2025-03-26"
SERVER_NAME = "orebit-geoatlas"
SERVER_VERSION = "1.1.0"

# Installed wheel ships both data files in ./data; a checkout reads them from the repo.
_PACKAGED = PIPE_DIR / "data"
UNITS_CSV = _PACKAGED / "units.csv" if _PACKAGED.is_dir() else REF / "units.csv"
INDEX_JSON = (
    _PACKAGED / "indonesia-units-index.json"
    if _PACKAGED.is_dir()
    else ROOT / "app" / "public" / "data" / "indonesia-units-index.json"
)

_INDEX_CACHE: list[dict] | None = None
_UNITS_CSV_CACHE: dict[str, dict[str, str]] | None = None

INDONESIA_BBOX: tuple[float, float, float, float] = (
    min(b[0] for b in REGION_BBOX.values()),
    min(b[1] for b in REGION_BBOX.values()),
    max(b[2] for b in REGION_BBOX.values()),
    max(b[3] for b in REGION_BBOX.values()),
)

_WEATHERING_LATERITE_TERMS = frozenset({
    "laterite", "laterit", "nikel", "nickel", "saprolite", "saprolit",
    "limonite", "limonit", "garnierite", "garnierit",
})
_MAFIC_ENGLISH_TERMS = frozenset({
    "peridotite", "serpentinite", "ophiolite", "dunite", "harzburgite", "gabbro",
})
_ENGLISH_ROCK_MAP: dict[str, tuple[str, ...]] = {
    "limestone": ("batugamping", "gamping", "carbonate"),
    "sandstone": ("batupasir", "siliciclastic"),
    "mudstone": ("batulempung", "siliciclastic"),
    "claystone": ("batulempung", "lempung", "siliciclastic"),
    "shale": ("serpih", "batulempung", "siliciclastic"),
    "granite": ("granit", "granodiorit", "plutonic_felsic"),
    "andesite": ("andesit", "volcanic"),
    "alluvium": ("aluvium", "unconsolidated"),
    "schist": ("sekis", "metamorphic"),
    "tuff": ("tufa", "volcanic"),
}
_COMMODITY_BEDROCK_MAP: dict[str, tuple[str, ...]] = {
    "bauksit": ("plutonic_felsic", "granit", "volcanic"),
    "bauxite": ("plutonic_felsic", "granit", "volcanic"),
    "timah": ("granit", "plutonic_felsic", "aluvium"),
    "tin": ("granit", "plutonic_felsic", "aluvium"),
    "emas": ("volcanic", "andesit", "diorit", "plutonic_felsic"),
    "gold": ("volcanic", "andesit", "diorit", "plutonic_felsic"),
    "tembaga": ("volcanic", "andesit", "diorit", "plutonic_felsic"),
    "copper": ("volcanic", "andesit", "diorit", "plutonic_felsic"),
    "batubara": ("siliciclastic", "batupasir", "batulempung"),
    "coal": ("siliciclastic", "batupasir", "batulempung"),
}


def _coverage_summary() -> str:
    w, s, e, n = INDONESIA_BBOX
    return (
        f"WGS84 approx. lat {s:.1f} to +{n:.1f}, lon {w:.1f} to {e:.1f} "
        f"across {len(REGION_ORDER)} Indonesian archipelago regions: {', '.join(REGION_ORDER)}"
    )


def _score_unit_match(u: dict, needle: str) -> int:
    uid = str(u.get("unit_id") or "").lower()
    sym = str(u.get("symbol") or "").lower()
    form = str(u.get("formation") or "").lower()
    lith = f"{u.get('lith_class', '')} {u.get('lith_detail', '')}".lower()
    desc = str(u.get("description") or "").lower()
    score = 0
    if uid == needle or sym == needle:
        score = 100
    elif form == needle:
        score = 95
    elif sym.startswith(needle) or uid.startswith(needle):
        score = 80
    elif form.startswith(needle):
        score = 75
    elif needle in form:
        score = 60
    elif needle in sym or needle in uid:
        score = 55
    elif needle in lith or needle in desc:
        score = 40
    if score > 0 and u.get("confidence") == "curated":
        score += 5
    return score


def _available_terms_for_units(units: list[dict]) -> dict:
    lith_classes = sorted({str(u.get("lith_class") or "").strip() for u in units if str(u.get("lith_class") or "").strip()})
    kw_counts: Counter[str] = Counter()
    for u in units:
        for raw_tok in re.split(r"[,;/()]+", str(u.get("lith_detail") or "").lower()):
            tok = raw_tok.strip()
            if len(tok) >= 4:
                kw_counts[tok] += 1
    lithology_keywords = [k for k, _ in kw_counts.most_common(12)]
    seen_forms: set[str] = set()
    sample_formations: list[str] = []
    for u in sorted(units, key=lambda item: -float(item.get("area_km2") or 0.0)):
        form = str(u.get("formation") or "").strip()
        if form and form not in seen_forms:
            seen_forms.add(form)
            sample_formations.append(form)
            if len(sample_formations) >= 8:
                break
    return {
        "lith_classes": lith_classes,
        "lithology_keywords": lithology_keywords,
        "sample_formations": sample_formations,
    }


def _empty_search_guidance(
    query: str,
    needle: str,
    scoped_units: list[dict],
    reg_filter: str,
    conf_filter: str,
) -> dict:
    available_terms = _available_terms_for_units(scoped_units)

    def existing(candidates: tuple[str, ...]) -> list[str]:
        found: list[str] = []
        for term in candidates:
            if term not in found and any(_score_unit_match(u, term.lower()) > 0 for u in scoped_units):
                found.append(term)
        return found

    scope_label = f"region '{reg_filter}'" if reg_filter else "the national index"
    suggested: list[str] = []
    note = ""
    hint = ""

    if needle in _WEATHERING_LATERITE_TERMS or any(t in needle for t in ("laterit", "nikel", "nickel", "saprolit", "limonit")):
        suggested = existing(("ultramafic", "ultramafik", "peridotit", "serpentinit", "ofiolit", "plutonic_mafic"))
        note = (
            "GeoAtlas maps regional bedrock formations (1:250,000 PSG/P3G map sheets), not weathered "
            "laterite soil profiles or nickel ore deposits directly. Laterite is not equivalent to "
            "ultramafic bedrock: it is a tropical weathering profile that can develop over ultramafic "
            "or mafic protoliths."
        )
        if suggested:
            hint = (
                f"To inspect potential host bedrock in {scope_label}, search real terms present in the data: "
                f"{', '.join(suggested)}."
            )
        else:
            fallback_terms = available_terms["lith_classes"][:5] or available_terms["lithology_keywords"][:5]
            hint = (
                f"No ultramafic/mafic host terms matched in {scope_label}. "
                f"Available terms in this scope include: {', '.join(fallback_terms)}."
            )
    elif needle in _MAFIC_ENGLISH_TERMS:
        suggested = existing(("peridotit", "serpentinit", "ultramafik", "ultramafic", "ofiolit", "dunit", "harzburgit", "gabro", "plutonic_mafic"))
        note = (
            "GeoAtlas unit descriptions mostly follow Indonesian PSG/P3G geological spelling "
            "(e.g. 'peridotit', 'serpentinit', 'ofiolit', 'ultramafik') alongside English lith_class codes "
            "(e.g. 'plutonic_mafic')."
        )
        if suggested:
            hint = f"Try real bedrock terms present in {scope_label}: {', '.join(suggested)}."
        else:
            hint = f"Try available terms in {scope_label}: {', '.join(available_terms['lith_classes'][:6])}."
    elif needle in _ENGLISH_ROCK_MAP:
        suggested = existing(_ENGLISH_ROCK_MAP[needle])
        note = (
            "GeoAtlas unit descriptions mainly use Indonesian rock terminology alongside standardized "
            "English lith_class values."
        )
        if suggested:
            hint = f"Try real terms present in {scope_label}: {', '.join(suggested)}."
        else:
            hint = f"Try available terms in {scope_label}: {', '.join(available_terms['lith_classes'][:6])}."
    elif needle in _COMMODITY_BEDROCK_MAP:
        suggested = existing(_COMMODITY_BEDROCK_MAP[needle])
        note = (
            f"GeoAtlas maps regional bedrock and stratigraphic units rather than mineral commodities "
            f"('{query}') directly. Do not equate a bedrock formation with an ore deposit without field "
            f"and assay verification."
        )
        if suggested:
            hint = f"To inspect associated bedrock classes in {scope_label}, try: {', '.join(suggested)}."
        else:
            hint = f"Try available terms in {scope_label}: {', '.join(available_terms['lith_classes'][:6])}."

    # Check whether matches exist outside the active region/confidence filter
    other_regions: list[str] = []
    if reg_filter or conf_filter:
        other_regions = sorted({
            str(u.get("region") or "").strip()
            for u in _load_national_index()
            if _score_unit_match(u, needle) > 0 and str(u.get("region") or "").strip()
        })

    if not note:
        note = (
            f"No geological units matched '{query}' in {scope_label}. Searches match unit_id, symbol, "
            f"formation name, lith_class, lith_detail, and description present in the GeoAtlas index."
        )
    if other_regions:
        extra = f" Matches for '{query}' exist in region(s): {', '.join(other_regions)} (omit or change the region/confidence filter)."
        hint = (hint + extra).strip()
    if not suggested:
        suggested = list(dict.fromkeys(available_terms["lith_classes"][:5] + available_terms["lithology_keywords"][:5]))
    if not hint:
        hint = (
            f"Try real terms present in {scope_label} such as lith_class values "
            f"({', '.join(available_terms['lith_classes'][:6])}) or lithology keywords "
            f"({', '.join(available_terms['lithology_keywords'][:6])})."
        )

    return {
        "available_terms": available_terms,
        "suggested_terms": suggested,
        "hint": hint,
        "note": note,
    }


def _load_national_index() -> list[dict]:
    global _INDEX_CACHE
    if _INDEX_CACHE is None:
        if INDEX_JSON.is_file():
            doc = json.loads(INDEX_JSON.read_text(encoding="utf-8"))
            _INDEX_CACHE = list(doc.get("units") or [])
        else:
            _INDEX_CACHE = []
    return _INDEX_CACHE


def _load_units_csv() -> dict[str, dict[str, str]]:
    global _UNITS_CSV_CACHE
    if _UNITS_CSV_CACHE is None:
        lines = UNITS_CSV.read_text(encoding="utf-8").splitlines()
        body = "\n".join(ln for ln in lines if not ln.startswith("#"))
        _UNITS_CSV_CACHE = {
            (row.get("unit_id") or "").strip(): {k: (v or "").strip() for k, v in row.items()}
            for row in csv.DictReader(io.StringIO(body))
            if (row.get("unit_id") or "").strip()
        }
    return _UNITS_CSV_CACHE


def list_regions() -> dict:
    """List Indonesia's 8 national geological regions, WGS84 bounding boxes, and Equal-Area CRS."""
    return {
        "schema": "orebit-geoatlas-regions-v1",
        "equal_area_crs": EQUAL_AREA_CRS,
        "regions": [
            {
                "id": reg,
                "bbox": list(REGION_BBOX[reg]),
            }
            for reg in REGION_ORDER
        ],
    }


def search_geology_units(query: str, region: str = "", confidence: str = "", limit: int = 15) -> dict:
    """Search Indonesian geological formations across all 8 national regions with explicit confidence."""
    needle = (query or "").strip().lower()
    if len(needle) < 2:
        raise ValueError("query must be at least 2 characters")
    reg_filter = (region or "").strip().lower()
    if reg_filter and reg_filter not in REGION_BBOX:
        raise ValueError(f"Unknown region {region!r}; expected one of {', '.join(REGION_ORDER)}")
    conf_filter = (confidence or "").strip().lower()
    if conf_filter and conf_filter not in {"curated", "auto", "flagged"}:
        raise ValueError("confidence must be 'curated', 'auto', 'flagged', or empty")
    lim = max(1, min(50, int(limit)))

    scoped_units: list[dict] = []
    scored: list[tuple[int, float, dict]] = []
    for u in _load_national_index():
        if reg_filter and str(u.get("region") or "").lower() != reg_filter:
            continue
        if conf_filter and str(u.get("confidence") or "").lower() != conf_filter:
            continue
        scoped_units.append(u)
        score = _score_unit_match(u, needle)
        if score > 0:
            scored.append((score, float(u.get("area_km2") or 0.0), u))

    scored.sort(key=lambda t: (-t[0], -t[1]))
    hits = [t[2] for t in scored[:lim]]
    result: dict = {
        "query": query,
        "region": reg_filter or None,
        "confidence": conf_filter or None,
        "count": len(hits),
        "units": hits,
    }
    if not hits:
        result.update(_empty_search_guidance(query, needle, scoped_units, reg_filter, conf_filter))
    return result


def get_unit_detail(unit_id: str) -> dict:
    """Return full reference metadata and audit confidence (`curated`/`auto`/`flagged`) for a unit_id."""
    key = (unit_id or "").strip()
    if not key:
        raise ValueError("unit_id is required")
    units_csv = _load_units_csv()
    ref_row = units_csv.get(key) or units_csv.get(key.upper())
    idx_matches = [u for u in _load_national_index() if str(u.get("unit_id") or "").upper() == key.upper()]
    if not ref_row and not idx_matches:
        return {"found": False, "unit_id": key}
    return {
        "found": True,
        "unit_id": ref_row["unit_id"] if ref_row else idx_matches[0]["unit_id"],
        "reference": ref_row,
        "index_occurrences": idx_matches,
    }


def classify_crosswalk_term(age_text: str = "", lith_text: str = "") -> dict:
    """Deterministically map Indonesian/English map-sheet age and lithology descriptions (marked auto)."""
    top_ma, base_ma = age_for(age_text) if age_text else (None, None)
    lith_cls = lith_for(lith_text) if lith_text else None
    return {
        "age_text": age_text,
        "age_top_ma": top_ma,
        "age_base_ma": base_ma,
        "lith_text": lith_text,
        "lith_class": lith_cls,
        "confidence": "auto",
        "note": "[AUTO] Mechanical crosswalk classification; requires geologist review before 'curated' upgrade.",
    }


def _utm_info_for_lonlat(lon: float, lat: float) -> dict:
    zone = max(1, min(60, int((lon + 180.0) // 6.0) + 1))
    hemi = "N" if lat >= 0 else "S"
    epsg = (32600 + zone) if lat >= 0 else (32700 + zone)
    return {"utm_zone": f"{zone}{hemi}", "epsg": f"EPSG:{epsg}"}


def _contains_point(unit, lat, lon):
    b = unit.get("bbox")
    return isinstance(b, list) and len(b) == 4 and b[0] <= lon <= b[2] and b[1] <= lat <= b[3]


def point_geology_lookup(lat: float, lon: float, limit: int = 15) -> dict:
    """Lookup candidate geological formations, archipelago region, and recommended UTM CRS (for GeoSuite/PitOpt) at a WGS84 (lat, lon) coordinate."""
    la, lo = float(lat), float(lon)
    if not (-90.0 <= la <= 90.0 and -180.0 <= lo <= 180.0):
        raise ValueError("Invalid coordinates: lat must be [-90, 90] and lon must be [-180, 180]")
    lim = max(1, min(50, int(limit)))
    matched_regions = [
        reg for reg in REGION_ORDER
        if REGION_BBOX[reg][0] <= lo <= REGION_BBOX[reg][2] and REGION_BBOX[reg][1] <= la <= REGION_BBOX[reg][3]
    ]
    hits = []
    for u in _load_national_index():
        if _contains_point(u, la, lo):
            hits.append(u)
    hits.sort(key=lambda u: float(u.get("area_km2") or 1e12))
    in_coverage = bool(matched_regions or hits)
    res: dict = {
        "schema": "orebit-point-handoff-v1",
        "source_app": SERVER_NAME,
        "coordinate": {"lat": la, "lon": lo},
        "in_coverage": in_coverage,
        "recommended_metric_crs": _utm_info_for_lonlat(lo, la),
        "equal_area_crs": EQUAL_AREA_CRS,
        "regions": matched_regions,
        "candidate_units_total": len(hits),
        "lithology_counts": dict(Counter(u.get("lith_class") or "unknown" for u in hits)),
        "candidate_units": hits[:lim],
    }
    if not in_coverage:
        res["coverage_note"] = (
            f"Coordinate (lat={la:.4f}, lon={lo:.4f}) is outside Orebit GeoAtlas Indonesia data coverage "
            f"({_coverage_summary()}). Zero candidates means this coordinate lies outside Indonesia coverage."
        )
    elif not hits:
        res["coverage_note"] = (
            f"Coordinate lies within Indonesian region bounding box ({', '.join(matched_regions)}) but "
            f"intersects no mapped onshore geology unit bounding boxes (likely offshore/ocean)."
        )
    return res


def query_units_in_bbox(
    lon_min: float,
    lat_min: float,
    lon_max: float,
    lat_max: float,
    limit: int = 25,
) -> dict:
    """Return geological formations intersecting a WGS84 bounding box for GeoSuite / PitOpt handoff."""
    w, s, e, n = float(lon_min), float(lat_min), float(lon_max), float(lat_max)
    if not (-180.0 <= w <= 180.0 and -180.0 <= e <= 180.0 and -90.0 <= s <= 90.0 and -90.0 <= n <= 90.0):
        raise ValueError("Invalid bbox: lon must be [-180, 180] and lat must be [-90, 90]")
    if w > e or s > n:
        raise ValueError("Invalid bbox: lon_min must be <= lon_max and lat_min <= lat_max")
    lim = max(1, min(100, int(limit)))
    matched_regions = [
        reg for reg in REGION_ORDER
        if REGION_BBOX[reg][0] <= e and REGION_BBOX[reg][2] >= w
        and REGION_BBOX[reg][1] <= n and REGION_BBOX[reg][3] >= s
    ]
    matches = []
    for u in _load_national_index():
        b = u.get("bbox")
        if isinstance(b, list) and len(b) == 4:
            if b[0] <= e and b[2] >= w and b[1] <= n and b[3] >= s:
                matches.append(u)
    matches.sort(key=lambda u: -float(u.get("area_km2") or 0.0))
    in_coverage = bool(matched_regions or matches)
    res: dict = {
        "schema": "orebit-handoff-v1",
        "source_app": SERVER_NAME,
        "crs": "EPSG:4326",
        "in_coverage": in_coverage,
        "equal_area_crs": EQUAL_AREA_CRS,
        "recommended_metric_crs": _utm_info_for_lonlat((w + e) / 2.0, (s + n) / 2.0),
        "regions": matched_regions,
        "bbox": [w, s, e, n],
        "total_matching": len(matches),
        "units": matches[:lim],
    }
    if not in_coverage:
        res["coverage_note"] = (
            f"Bounding box [{w:.4f}, {s:.4f}, {e:.4f}, {n:.4f}] is outside Orebit GeoAtlas Indonesia data coverage "
            f"({_coverage_summary()}). Zero matches means this bounding box lies outside Indonesia coverage."
        )
    return res


def point_figure(args: dict, pdf: bool) -> tuple[dict, dict]:
    """Summarize all candidate bounding boxes, including those beyond the lookup page."""
    from matplotlib.figure import Figure

    if set(args) != {"lat", "lon"}:
        raise ValueError("Specify only lat and lon")
    if not INDEX_JSON.is_file():
        raise FileNotFoundError("GeoAtlas national index is unavailable")
    for key in ("lat", "lon"):
        if type(args.get(key)) not in (int, float):
            raise ValueError(f"{key} must be a WGS84 number")
    point = point_geology_lookup(args["lat"], args["lon"])
    lat, lon = args["lat"], args["lon"]
    counts = Counter(point["lithology_counts"])
    total = point["candidate_units_total"]
    rows = counts.most_common(6)
    if len(counts) > 6:
        rows.append(("Other", total - sum(n for _, n in rows)))
    fig = Figure(figsize=(11, 6.2), facecolor="#f9faf6")
    ax = fig.add_axes([.23, .22, .68, .56])
    fig.text(.05, .9, "Orebit GeoAtlas   /   Regional screening", fontsize=20, color="#102f37")
    fig.text(.05, .83, f"WGS84   {lat:.6f}, {lon:.6f}    |    {point['recommended_metric_crs']['epsg']}    |    {total} candidate units", fontsize=13)
    if rows:
        bars = ax.barh([n for n, _ in rows], [v for _, v in rows], color="#08665a")
        ax.bar_label(bars, padding=5)
        ax.invert_yaxis()
        ax.set_xticks([])
        ax.spines[:].set_visible(False)
    else:
        ax.axis("off")
        if not point["in_coverage"]:
            ax.text(.05, .5, f"Outside GeoAtlas Indonesia coverage ({_coverage_summary()}).", wrap=True)
        else:
            ax.text(.1, .5, "No matching unit bounding boxes in the index.")
    fig.text(.05, .11, "Counts by lithology class use bounding boxes. Verify the actual polygon on the map.", fontsize=12)
    fig.text(.05, .05, "Source: GeoAtlas national unit index  /  Geological Agency of Indonesia, GeoMap")
    return {**point, "scope": "bounding-box candidates only"}, _attachment(fig, pdf)


def _attachment(fig, pdf=False):
    buf = io.BytesIO()
    fig.savefig(buf, format="pdf" if pdf else "png", dpi=100)
    data = base64.b64encode(buf.getvalue()).decode("ascii")
    attachment = ({"type": "resource", "resource": {"uri": "orebit://geoatlas/point.pdf",
                   "mimeType": "application/pdf", "blob": data}} if pdf else
                  {"type": "image", "mimeType": "image/png", "data": data})
    return attachment


def custom_plot(args):
    """Render an Orebit line, bar or scatter plot from supplied values, optionally with a second Y axis."""
    from matplotlib.figure import Figure

    kind, x = args["type"], args["x"]
    if not isinstance(args.get("title"), str) or not args["title"].strip():
        raise ValueError("Missing chart title")
    if kind not in ("line", "bar", "scatter") or not isinstance(x, list) or not 1 <= len(x) <= 500:
        raise ValueError("Choose line, bar or scatter and provide 1–500 x values")
    for label in ("title", "xLabel", "yLabel", "y2Label"):
        value = args.get(label, "")
        if not isinstance(value, str) or len(value) > 120:
            raise ValueError(f"Invalid {label}")
    def finite(v):
        return type(v) in (int, float) and math.isfinite(v)
    for key in (["y", "y2"] if "y2" in args else ["y"]):
        series = args[key]
        if not isinstance(series, list) or len(series) != len(x) or not all(map(finite, series)):
            raise ValueError(f"{key} must contain one finite number per x")
    fig = Figure(figsize=(8.2, 4.6), layout="constrained")
    ax = fig.subplots()
    if not all(map(finite, x)):
        if not all(isinstance(v, str) and len(v) <= 60 for v in x):
            raise ValueError("Use all numeric x values or all short labels")
        step = max(1, math.ceil(len(x) / 10))
        ax.set_xticks(range(0, len(x), step), x[::step], rotation=25, parse_math=False)
        x = range(len(x))
    ax.set_title(args["title"], parse_math=False)
    ax.set_xlabel(args.get("xLabel", ""), parse_math=False)
    ax.set_ylabel(args.get("yLabel", ""), color="#08665a", parse_math=False)
    if kind == "line":
        ax.plot(x, args["y"], marker=".", color="#08665a")
    else:
        (ax.bar if kind == "bar" else ax.scatter)(x, args["y"], color="#08665a")
    if "y2" in args:
        right = ax.twinx()
        right.plot(x, args["y2"], color="#985322", marker=".")
        right.set_ylabel(args.get("y2Label", ""), color="#985322", parse_math=False)
    return {"title": args["title"], "type": kind, "points": len(x)}, _attachment(fig)


TOOL_SPECS = [
    {
        "name": "plot_custom",
        "description": custom_plot.__doc__,
        "inputSchema": {"type": "object", "properties": {
            "type": {"type": "string", "enum": ["line", "bar", "scatter"], "description": "Chart type: line, bar, or scatter."},
            "x": {"type": "array", "maxItems": 500, "items": {"type": ["string", "number"]}, "description": "1-500 category labels or numeric x values."},
            **{k: {"type": "array", "items": {"type": "number"}, "description": "Numeric series matching x length."} for k in ("y", "y2")},
            **{k: {"type": "string", "maxLength": 120, "description": f"Text label ({k}, max 120 chars)."} for k in ("title", "xLabel", "yLabel", "y2Label")},
        }, "required": ["title", "type", "x", "y"]},
        "example": {"title": "Lamonto", "type": "bar", "x": ["siliciclastic", "carbonate"], "y": [15, 3]},
        "fn": custom_plot,
    },
    *[{
        "name": name,
        "description": f"Return a {fmt} lithology count chart for WGS84 bounding-box candidates, not confirmed intersections.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "lat": {"type": "number", "description": "Latitude WGS84 (-11 to +6 for Indonesia)."},
                "lon": {"type": "number", "description": "Longitude WGS84 (95 to 141 for Indonesia)."},
            },
            "required": ["lat", "lon"],
            "additionalProperties": False,
        },
        "example": {"lat": -4.18, "lon": 121.65},
        "fn": lambda a, pdf=fmt == "PDF": point_figure(a, pdf),
    } for name, fmt in (("plot_capture", "PNG"), ("report_sharePdf", "PDF"))],
    {
        "name": "list_regions",
        "description": list_regions.__doc__,
        "inputSchema": {"type": "object", "properties": {}},
        "example": {},
        "fn": lambda _args: list_regions(),
    },
    {
        "name": "search_geology_units",
        "description": search_geology_units.__doc__,
        "inputSchema": {
            "type": "object",
            "properties": {
                "query": {"type": "string", "description": "Formation name, unit symbol, or lithology keyword."},
                "region": {"type": "string", "description": "Optional archipelago region filter."},
                "confidence": {"type": "string", "description": "Optional confidence filter: curated, auto, or flagged."},
                "limit": {"type": "integer", "description": "Max results (1-50, default 15)."},
            },
            "required": ["query"],
        },
        "example": {"query": "ultramafik", "region": "sulawesi"},
        "fn": lambda a: search_geology_units(
            query=str(a.get("query", "")),
            region=str(a.get("region", "")),
            confidence=str(a.get("confidence", "")),
            limit=int(a.get("limit", 15)),
        ),
    },
    {
        "name": "get_unit_detail",
        "description": get_unit_detail.__doc__,
        "inputSchema": {
            "type": "object",
            "properties": {"unit_id": {"type": "string", "description": "Unit ID, e.g. TRJKG, PUK, PCKS1."}},
            "required": ["unit_id"],
        },
        "example": {"unit_id": "TRJKG"},
        "fn": lambda a: get_unit_detail(unit_id=str(a.get("unit_id", ""))),
    },
    {
        "name": "classify_crosswalk_term",
        "description": classify_crosswalk_term.__doc__,
        "inputSchema": {
            "type": "object",
            "properties": {
                "age_text": {"type": "string", "description": "Indonesian or English stratigraphic age string."},
                "lith_text": {"type": "string", "description": "Indonesian or English rock description."},
            },
        },
        "example": {"age_text": "Miosen - Pliosen", "lith_text": "Batugamping terumbu"},
        "fn": lambda a: classify_crosswalk_term(
            age_text=str(a.get("age_text", "")),
            lith_text=str(a.get("lith_text", "")),
        ),
    },
    {
        "name": "query_units_in_bbox",
        "description": query_units_in_bbox.__doc__,
        "inputSchema": {
            "type": "object",
            "properties": {
                "lon_min": {"type": "number", "description": "West WGS84 longitude (95 to 141 for Indonesia)."},
                "lat_min": {"type": "number", "description": "South WGS84 latitude (-11 to +6 for Indonesia)."},
                "lon_max": {"type": "number", "description": "East WGS84 longitude (95 to 141 for Indonesia)."},
                "lat_max": {"type": "number", "description": "North WGS84 latitude (-11 to +6 for Indonesia)."},
                "limit": {"type": "integer", "description": "Max matching units (1-100, default 25)."},
            },
            "required": ["lon_min", "lat_min", "lon_max", "lat_max"],
        },
        "example": {"lon_min": 121.2, "lat_min": -4.5, "lon_max": 122.0, "lat_max": -3.9},
        "fn": lambda a: query_units_in_bbox(
            lon_min=float(a["lon_min"]),
            lat_min=float(a["lat_min"]),
            lon_max=float(a["lon_max"]),
            lat_max=float(a["lat_max"]),
            limit=int(a.get("limit", 25)),
        ),
    },
    {
        "name": "point_geology_lookup",
        "description": point_geology_lookup.__doc__,
        "inputSchema": {
            "type": "object",
            "properties": {
                "lat": {"type": "number", "description": "Latitude WGS84 (-11 to +6 for Indonesia)."},
                "lon": {"type": "number", "description": "Longitude WGS84 (95 to 141 for Indonesia)."},
                "limit": {"type": "integer", "description": "Max candidate units (1-50, default 15)."},
            },
            "required": ["lat", "lon"],
        },
        "example": {"lat": -4.18, "lon": 121.65},
        "fn": lambda a: point_geology_lookup(
            lat=float(a["lat"]),
            lon=float(a["lon"]),
            limit=int(a.get("limit", 15)),
        ),
    },
]


def _matches_schema_type(value: object, expected: str | list[str]) -> bool:
    allowed = expected if isinstance(expected, list) else [expected]
    for kind in allowed:
        if kind == "number" and type(value) in (int, float) and math.isfinite(float(value)):
            return True
        if kind == "integer" and type(value) is int:
            return True
        if kind == "string" and isinstance(value, str):
            return True
        if kind == "array" and isinstance(value, list):
            return True
        if kind == "object" and isinstance(value, dict):
            return True
        if kind == "boolean" and isinstance(value, bool):
            return True
    return False


def _describe_prop(name: str, prop: dict) -> str:
    expected = prop.get("type", "value")
    kind = "/".join(expected) if isinstance(expected, list) else str(expected)
    desc = str(prop.get("description") or "").strip().rstrip(".")
    if prop.get("enum"):
        enum_str = ", ".join(repr(v) for v in prop["enum"])
        desc = f"{desc}; allowed: {enum_str}" if desc else f"allowed: {enum_str}"
    return f"'{name}' ({kind}: {desc})" if desc else f"'{name}' ({kind})"


def _validate_tool_arguments(spec: dict, targs: object) -> dict | None:
    """Validate required fields and JSON Schema types before executing a tool.

    Returns a JSON-RPC -32602 error dict on validation failure, or None if valid.
    """
    tname = spec["name"]
    schema = spec.get("inputSchema") or {}
    props = schema.get("properties") or {}
    required = list(schema.get("required") or [])
    example = spec.get("example")
    example_txt = f" Example arguments: {json.dumps(example, ensure_ascii=False)}" if example is not None else ""

    if not isinstance(targs, dict):
        return {
            "code": -32602,
            "message": f"Invalid arguments for {tname}: expected a JSON object, got {type(targs).__name__}.{example_txt}",
            "data": {"tool": tname, "example": example},
        }

    missing: list[str] = []
    invalid: list[str] = []
    details: list[str] = []

    for key in required:
        prop = props.get(key) or {}
        if key not in targs or targs[key] is None:
            missing.append(key)
            details.append(f"missing required argument {_describe_prop(key, prop)}")
            continue
        expected_type = prop.get("type")
        if expected_type and not _matches_schema_type(targs[key], expected_type):
            invalid.append(key)
            details.append(
                f"invalid type for required argument {_describe_prop(key, prop)} — got {type(targs[key]).__name__}"
            )

    for key, val in targs.items():
        if key in required or val is None or key not in props:
            continue
        prop = props[key]
        expected_type = prop.get("type")
        if expected_type and not _matches_schema_type(val, expected_type):
            invalid.append(key)
            details.append(
                f"invalid type for argument {_describe_prop(key, prop)} — got {type(val).__name__}"
            )

    if details:
        return {
            "code": -32602,
            "message": f"Invalid arguments for {tname}: {'; '.join(details)}.{example_txt}",
            "data": {
                "tool": tname,
                "missing": missing,
                "invalid": invalid,
                "example": example,
            },
        }
    return None


def handle_jsonrpc_message(payload: dict) -> dict | None:
    """Process a single JSON-RPC 2.0 MCP message (used by stdio fallback and contract tests)."""
    if not isinstance(payload, dict) or payload.get("jsonrpc") != "2.0":
        return {"jsonrpc": "2.0", "id": None, "error": {"code": -32600, "message": "Invalid Request"}}
    method = payload.get("method")
    has_id = "id" in payload
    req_id = payload.get("id")
    params = payload.get("params") or {}
    if not has_id:
        return None
    if method == "initialize":
        client_proto = str(params.get("protocolVersion") or "").strip()
        negotiated = client_proto if client_proto in {"2024-11-05", "2025-03-26", "2025-06-18"} else MCP_PROTOCOL_VERSION
        return {
            "jsonrpc": "2.0",
            "id": req_id,
            "result": {
                "protocolVersion": negotiated,
                "capabilities": {"tools": {"listChanged": False}},
                "serverInfo": {"name": SERVER_NAME, "version": SERVER_VERSION},
            },
        }
    if method == "ping":
        return {"jsonrpc": "2.0", "id": req_id, "result": {}}
    if method == "resources/list":
        return {"jsonrpc": "2.0", "id": req_id, "result": {"resources": []}}
    if method == "prompts/list":
        return {"jsonrpc": "2.0", "id": req_id, "result": {"prompts": []}}
    if method == "tools/list":
        return {
            "jsonrpc": "2.0",
            "id": req_id,
            "result": {
                "tools": [
                    {"name": s["name"], "description": s["description"], "inputSchema": s["inputSchema"]}
                    for s in TOOL_SPECS
                ]
            },
        }
    if method == "tools/call":
        tname = params.get("name")
        targs = params.get("arguments")
        if targs is None:
            targs = {}
        spec = next((s for s in TOOL_SPECS if s["name"] == tname), None)
        if spec is None:
            return {"jsonrpc": "2.0", "id": req_id, "error": {"code": -32602, "message": f"Unknown tool: {tname}"}}
        arg_err = _validate_tool_arguments(spec, targs)
        if arg_err is not None:
            return {"jsonrpc": "2.0", "id": req_id, "error": arg_err}
        try:
            res = spec["fn"](targs)
            attachments = []
            if isinstance(res, tuple):
                res, attachment = res
                attachments.append(attachment)
            return {
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {
                    "content": [{"type": "text", "text": json.dumps(res, ensure_ascii=False)}, *attachments],
                    "structuredContent": res,
                    "isError": False,
                },
            }
        except Exception as exc:  # noqa: BLE001
            return {
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {
                    "content": [{"type": "text", "text": str(exc)}],
                    "isError": True,
                },
            }
    return {"jsonrpc": "2.0", "id": req_id, "error": {"code": -32601, "message": f"Method not found: {method}"}}


def serve_stdio() -> None:
    for line in sys.stdin:
        raw = line.strip()
        if not raw:
            continue
        try:
            msg = json.loads(raw)
        except ValueError:
            resp = {"jsonrpc": "2.0", "id": None, "error": {"code": -32700, "message": "Parse error"}}
        else:
            resp = handle_jsonrpc_message(msg)
        if resp is not None:
            sys.stdout.write(json.dumps(resp, ensure_ascii=False) + "\n")
            sys.stdout.flush()


main = serve_stdio  # console script: orebit-geoatlas-mcp


if __name__ == "__main__":
    # Zero-dependency JSON-RPC 2.0 stdio transport works identically across Claude,
    # Codex, Antigravity (agy), Cursor, and Windsurf on Python 3.10+ without pip extras.
    serve_stdio()
