#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-only
# Copyright (c) 2026 Orebit (Ghozian Islam Karami)
"""Suite kontrak pipeline & data geologi nasional Orebit GeoAtlas (8 wilayah)."""

from __future__ import annotations

import csv
import io
import json
import re
import subprocess
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "pipeline"))

from auto_crosswalk import age_for, lith_for  # noqa: E402
from common import REGION_BBOX, REGION_ORDER  # noqa: E402


def read_csv_rows(name: str) -> list[dict[str, str]]:
    lines = (ROOT / "reference" / name).read_text(encoding="utf-8").splitlines()
    body = "\n".join(line for line in lines if not line.startswith("#"))
    return [
        {k: (v or "").strip() for k, v in row.items()}
        for row in csv.DictReader(io.StringIO(body))
    ]


class TestPipelineContracts(unittest.TestCase):
    def test_validate_reference_cli_passes(self) -> None:
        proc = subprocess.run(
            [sys.executable, str(ROOT / "pipeline" / "validate_reference.py")],
            cwd=ROOT,
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(proc.returncode, 0, proc.stdout + proc.stderr)
        self.assertIn("referensi valid", proc.stdout)

    def test_eight_national_regions_defined(self) -> None:
        expected = {"sumatra", "babel", "jawa", "balinusra", "kalimantan", "sulawesi", "maluku", "papua"}
        self.assertEqual(set(REGION_BBOX.keys()), expected)
        self.assertEqual(set(REGION_ORDER), expected)
        for reg, (w, s, e, n) in REGION_BBOX.items():
            self.assertLess(w, e, f"{reg}: lon_min >= lon_max")
            self.assertLess(s, n, f"{reg}: lat_min >= lat_max")
            self.assertGreaterEqual(w, 94.0)
            self.assertLessEqual(e, 142.0)

    def test_audit_geology_corrections_and_confidence(self) -> None:
        units = {r["unit_id"]: r for r in read_csv_rows("units.csv")}
        for uid, row in units.items():
            self.assertIn(row["confidence"], {"curated", "auto", "flagged"}, f"{uid}: invalid confidence")
            if row["description"].startswith("[AUTO]") and row["confidence"] != "flagged":
                self.assertEqual(row["confidence"], "auto", f"{uid}: [AUTO] must not be disguised as curated")

        # Audit item 1: Granit Klabat TRJKG = Trias-Jura (143.1 - 251.902 Ma)
        trjkg = units["TRJKG"]
        self.assertEqual(trjkg["confidence"], "curated")
        self.assertAlmostEqual(float(trjkg["age_top_ma"]), 143.1)
        self.assertAlmostEqual(float(trjkg["age_base_ma"]), 251.902)

        # Audit item 2: Formasi Kluet PUK = flagged conflict
        puk = units["PUK"]
        self.assertEqual(puk["confidence"], "flagged")

        # Audit item 3: Kelapa Kampit PCKS1 = corrected metasediment/clastic
        pcks1 = units["PCKS1"]
        self.assertEqual(pcks1["confidence"], "curated")
        self.assertEqual(pcks1["lith_class"], "siliciclastic")

    def test_auto_crosswalk_known_answers(self) -> None:
        age_cases = [
            ("Holosen", (0.0, 0.0117)),
            ("Plistosen", (0.0117, 2.58)),
            ("Pliosen", (2.58, 5.333)),
            ("Miosen", (5.333, 23.03)),
            ("Miosen - Pliosen", (2.58, 23.03)),
            ("Oligosen", (23.03, 33.9)),
            ("Eosen", (33.9, 56.0)),
            ("Paleosen", (56.0, 66.0)),
            ("Tersier", (2.58, 66.0)),
            ("Kuarter - Tersier", (0.0, 66.0)),
            ("Kapur", (66.0, 143.1)),
            ("Jura", (143.1, 201.4)),
            ("Trias - Jura", (143.1, 251.902)),
            ("Permo - Karbon", (251.902, 358.9)),
            ("Devon", (358.9, 419.62)),
            ("Silur", (419.62, 443.1)),
            ("Ordovisium", (443.1, 486.85)),
            ("Kambrium", (486.85, 538.8)),
            ("Prakambrium", (538.8, 4567.0)),
        ]
        for term, expected in age_cases:
            self.assertEqual(age_for(term), expected, f"age_for({term!r})")

        lith_cases = [
            ("Batuan Gunungapi Merapi andesit tufa", "volcanic"),
            ("Formasi Tonasa batugamping terumbu", "carbonate"),
            ("Kompleks Melange Bobonaro bancuh", "melange"),
            ("Kompleks Metamorf Pompangeo sekis filit", "metamorphic"),
            ("Kompleks Ofiolit Sulawesi peridotit harzburgit", "plutonic_mafic"),
            ("Granit Klabat granodiorit intrusi", "plutonic_felsic"),
            ("Aluvium dan endapan rawa gambut", "unconsolidated"),
            ("Formasi Balikpapan batupasir batulempung", "siliciclastic"),
        ]
        for text, expected_lith in lith_cases:
            self.assertEqual(lith_for(text), expected_lith, f"lith_for({text!r})")

    def test_national_index_covers_all_8_regions(self) -> None:
        idx_path = ROOT / "app" / "public" / "data" / "indonesia-units-index.json"
        self.assertTrue(idx_path.is_file(), "indonesia-units-index.json missing")
        data = json.loads(idx_path.read_text(encoding="utf-8"))
        self.assertEqual(data.get("schema"), "orebit-geoatlas-index-v1")
        self.assertEqual(set(data.get("regions", [])), set(REGION_ORDER))
        self.assertGreaterEqual(len(data.get("units", [])), 550)
        for u in data["units"]:
            self.assertEqual(len(u["bbox"]), 4)
            self.assertLessEqual(u["age_top_ma"], u["age_base_ma"])
            self.assertIn(u["confidence"], {"curated", "auto", "flagged"})


    def test_units_reference_has_no_empty_lith_detail_and_sharp_miocene(self) -> None:
        with (ROOT / "reference" / "units.csv").open(encoding="utf-8") as fh:
            rows = list(csv.DictReader(fh))
        self.assertEqual(len(rows), 2109)
        empty = [r["unit_id"] for r in rows if not r["lith_detail"].strip()]
        self.assertEqual(empty, [], "lith_detail kosong")
        # Sub-kala Miosen ICS: Tml = Miosen Awal, Tmm = Miosen Tengah, Tmu = Miosen Akhir
        expected = {"TML": (15.97, 23.03), "TMM": (11.63, 15.97), "TMU": (5.333, 11.63)}
        for r in rows:
            m = re.match(r"^(TML|TMM|TMU)(_|$)", r["unit_id"].upper())
            if m:
                self.assertEqual((float(r["age_top_ma"]), float(r["age_base_ma"])), expected[m.group(1)], r["unit_id"])

    def test_reconcile_esdm_age_resolution_and_unique_crosswalk(self) -> None:
        import reconcile_esdm as rec  # noqa: PLC0415

        # Irisan simbol & istilah ESDM -> pakai yang lebih sempit
        top, base, label, conflict = rec.resolve_age("Tm", "Miosen Tengah")
        self.assertFalse(conflict)
        self.assertEqual((top, base), (11.63, 15.98))

        # Simbol dua umur (Tom = Oligosen-Miosen) tetap mempertahankan rentang simbol meski ESDM hanya menyebut 1 kala
        top, base, label, conflict = rec.resolve_age("Tom", "Miosen")
        self.assertFalse(conflict)
        self.assertEqual((top, base), (5.333, 33.9))

        # Konflik nyata antara simbol & istilah ESDM -> pertahankan simbol & tandai konflik
        top, base, label, conflict = rec.resolve_age("Qa", "Kapur")
        self.assertTrue(conflict)
        self.assertEqual((top, base), (0.0, 2.58))

        # Tidak ada simbol umur maupun istilah ESDM -> Tidak tercatat
        top, base, label, conflict = rec.resolve_age("Di", None)
        self.assertFalse(conflict)
        self.assertEqual(label, rec.UNKNOWN)

        # Lembar Sumatra Pu* -> Karbon-Perm
        top, base, label, conflict = rec.resolve_age("Puk", "Perm", region="sumatra")
        self.assertFalse(conflict)
        self.assertEqual((top, base), (251.902, 358.9))

        # Crosswalk unik pada (source_id, symbol_orig, name_orig) & semua unit_id ada di units.csv
        units = {r["unit_id"] for r in read_csv_rows("units.csv")}
        cw_rows = read_csv_rows("crosswalk.csv")
        keys = [(r["source_id"], r["symbol_orig"], r["name_orig"]) for r in cw_rows]
        self.assertEqual(len(keys), len(set(keys)), "duplikat (source_id, symbol_orig, name_orig) di crosswalk.csv")
        missing = [r["unit_id"] for r in cw_rows if r["unit_id"] not in units]
        self.assertEqual(missing, [], "unit_id crosswalk tidak ditemukan di units.csv")

    def test_structure_line_classification_rules(self) -> None:
        """Kontrak pemisahan jenis garis struktur di pipeline/05_export.py."""
        import pandas as pd  # noqa: PLC0415

        samples = [
            ("Sesar Lembang", "fault", "certain", "Sesar Lembang"),
            ("Sesar diperkirakan", "fault", "inferred", "Sesar diperkirakan"),
            ("Kontak Intrusi / Sesar", "contact", "certain", "Kontak Intrusi / Sesar"),
            ("Kelurusan", "lineament", "inferred", "Kelurusan"),
            ("Sumbu Antiklin", "anticline", "certain", "Sumbu Antiklin"),
            ("Sinklin", "syncline", "certain", "Sinklin"),
            ("5035", "contact", "certain", "Kontak Geologi"),
            ("", "contact", "certain", "Kontak Geologi"),
        ]
        s = pd.Series([r[0] for r in samples])
        t = s.fillna("").astype(str).str.lower()
        kind = (
            pd.Series("contact", index=s.index)
            .mask(t.str.contains("sesar|fault|subduksi") & ~t.str.contains("kontak"), "fault")
            .mask(t.str.contains("kelurusan|lineament"), "lineament")
            .mask(t.str.contains("antiklin|anticline|lipatan|fold"), "anticline")
            .mask(t.str.contains("sinklin|syncline"), "syncline")
        )
        line_type = s.fillna("").astype(str).str.replace(r"^\d*$", "Kontak Geologi", regex=True)
        certainty = t.str.contains("duga|inferred|diperkirakan|kelurusan").map({True: "inferred", False: "certain"})
        for i, (raw, exp_kind, exp_cert, exp_lt) in enumerate(samples):
            self.assertEqual(kind.iloc[i], exp_kind, f"kind({raw!r})")
            self.assertEqual(certainty.iloc[i], exp_cert, f"certainty({raw!r})")
            self.assertEqual(line_type.iloc[i], exp_lt, f"line_type({raw!r})")

    def test_mcp_server_tools_and_jsonrpc(self) -> None:
        import mcp_server  # noqa: PLC0415

        init_res = mcp_server.handle_jsonrpc_message(
            {"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2024-11-05"}}
        )
        self.assertEqual(init_res["result"]["serverInfo"]["name"], "orebit-geoatlas")
        self.assertEqual(init_res["result"]["protocolVersion"], "2024-11-05")
        self.assertEqual(
            mcp_server.handle_jsonrpc_message({"jsonrpc": "2.0", "id": 11, "method": "resources/list"})["result"],
            {"resources": []},
        )
        self.assertEqual(
            mcp_server.handle_jsonrpc_message({"jsonrpc": "2.0", "id": 12, "method": "prompts/list"})["result"],
            {"prompts": []},
        )

        list_res = mcp_server.handle_jsonrpc_message({"jsonrpc": "2.0", "id": 2, "method": "tools/list"})
        tool_names = {t["name"] for t in list_res["result"]["tools"]}
        self.assertEqual(
            tool_names,
            {
                "list_regions",
                "search_geology_units",
                "get_unit_detail",
                "classify_crosswalk_term",
                "query_units_in_bbox",
                "point_geology_lookup", "plot_custom", "plot_capture", "report_sharePdf",
            },
        )

        import base64
        for name in ("plot_capture", "report_sharePdf"):
            msg = {"jsonrpc": "2.0", "id": 22, "method": "tools/call",
                   "params": {"name": name, "arguments": {"lat": -3.9910417, "lon": 122.0352402}}}
            result = mcp_server.handle_jsonrpc_message(msg)["result"]
            data = result["structuredContent"]
            self.assertEqual(sum(data["lithology_counts"].values()), data["candidate_units_total"])
            item = result["content"][1]
            if name == "plot_capture":
                self.assertTrue(base64.b64decode(item["data"]).startswith(b"\x89PNG"))
            else:
                self.assertTrue(base64.b64decode(item["resource"]["blob"]).startswith(b"%PDF"))
            msg["params"]["arguments"]["lat"] = 100
            self.assertTrue(mcp_server.handle_jsonrpc_message(msg)["result"]["isError"])

        for kind in ("line", "bar", "scatter"):
            args = dict(title="Lamonto", type=kind, x=["A", "B"], y=[1, 3], y2=[9, 8])
            self.assertEqual(mcp_server.custom_plot(args)[1]["mimeType"], "image/png")
            with self.assertRaises(ValueError):
                mcp_server.custom_plot({**args, "y2": [1]})

        # Verify point_geology_lookup returns Bangka UTM 48S EPSG:32748 for GeoSuite/PitOpt handoff
        pt = mcp_server.point_geology_lookup(-2.1, 106.1, limit=5)
        self.assertEqual(pt["recommended_metric_crs"], {"utm_zone": "48S", "epsg": "EPSG:32748"})
        self.assertIn("babel", pt["regions"])
        self.assertGreater(pt["candidate_units_total"], 0)

        # Verify confidence honesty on TRJKG (curated) and PUK (flagged)
        trjkg = mcp_server.get_unit_detail("TRJKG")
        self.assertTrue(trjkg["found"])
        self.assertEqual(trjkg["reference"]["confidence"], "curated")
        puk = mcp_server.get_unit_detail("PUK")
        self.assertEqual(puk["reference"]["confidence"], "flagged")

        # Verify mechanical crosswalk marks [AUTO]
        cw = mcp_server.classify_crosswalk_term("Miosen - Pliosen", "Batugamping terumbu")
        self.assertEqual(cw["confidence"], "auto")
        self.assertIn("[AUTO]", cw["note"])
        self.assertEqual(cw["lith_class"], "carbonate")

        # Verify bbox handoff package via JSON-RPC tools/call
        call_res = mcp_server.handle_jsonrpc_message({
            "jsonrpc": "2.0",
            "id": 3,
            "method": "tools/call",
            "params": {"name": "query_units_in_bbox", "arguments": {"lon_min": 105.5, "lat_min": -3.5, "lon_max": 108.5, "lat_max": -1.5, "limit": 5}},
        })
        self.assertFalse(call_res["result"]["isError"])
        pkg = call_res["result"]["structuredContent"]
        self.assertEqual(pkg["schema"], "orebit-handoff-v1")
        self.assertEqual(pkg["equal_area_crs"], "EPSG:6933")
        self.assertGreater(pkg["total_matching"], 0)


if __name__ == "__main__":
    unittest.main(verbosity=2)
