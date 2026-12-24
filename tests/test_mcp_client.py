#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-only
# Copyright (c) 2026 Orebit (Ghozian Islam Karami)
"""End-to-end stdio JSON-RPC MCP client tests for Orebit GeoAtlas (WP-138 / ATL-01)."""

from __future__ import annotations

import json
import subprocess
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


class StdioMCPClient:
    """Minimal real MCP stdio client talking JSON-RPC 2.0 to `python3 -m pipeline.mcp_server`."""

    def __init__(self) -> None:
        self._proc: subprocess.Popen[str] | None = None
        self._next_id = 1

    def __enter__(self) -> StdioMCPClient:
        self._proc = subprocess.Popen(
            [sys.executable, "-m", "pipeline.mcp_server"],
            cwd=str(ROOT),
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
        )
        return self

    def __exit__(self, exc_type, exc, tb) -> None:
        if self._proc is None:
            return
        try:
            if self._proc.stdin and not self._proc.stdin.closed:
                self._proc.stdin.close()
            self._proc.wait(timeout=10)
        finally:
            if self._proc.poll() is None:
                self._proc.kill()
                self._proc.wait(timeout=5)
            if self._proc.stdout and not self._proc.stdout.closed:
                self._proc.stdout.close()
            if self._proc.stderr and not self._proc.stderr.closed:
                self._proc.stderr.close()

    def request(self, method: str, params: dict | None = None) -> dict:
        assert self._proc is not None and self._proc.stdin is not None and self._proc.stdout is not None
        req_id = self._next_id
        self._next_id += 1
        payload: dict = {"jsonrpc": "2.0", "id": req_id, "method": method}
        if params is not None:
            payload["params"] = params
        self._proc.stdin.write(json.dumps(payload) + "\n")
        self._proc.stdin.flush()
        line = self._proc.stdout.readline()
        if not line:
            stderr = self._proc.stderr.read() if self._proc.stderr else ""
            raise RuntimeError(f"MCP server closed stdout unexpectedly; stderr={stderr!r}")
        resp = json.loads(line)
        assert resp.get("id") == req_id, f"Mismatched JSON-RPC id: {resp}"
        return resp

    def notify(self, method: str, params: dict | None = None) -> None:
        assert self._proc is not None and self._proc.stdin is not None
        payload: dict = {"jsonrpc": "2.0", "method": method}
        if params is not None:
            payload["params"] = params
        self._proc.stdin.write(json.dumps(payload) + "\n")
        self._proc.stdin.flush()

    def call_tool(self, name: str, arguments: object) -> dict:
        return self.request("tools/call", {"name": name, "arguments": arguments})


class TestGeoAtlasMCPClient(unittest.TestCase):
    def test_stdio_handshake_and_tool_listing(self) -> None:
        with StdioMCPClient() as client:
            init = client.request(
                "initialize",
                {"protocolVersion": "2025-03-26", "capabilities": {}, "clientInfo": {"name": "test-client", "version": "1.0"}},
            )
            self.assertEqual(init["result"]["serverInfo"]["name"], "orebit-geoatlas")
            self.assertEqual(init["result"]["protocolVersion"], "2025-03-26")
            client.notify("notifications/initialized")

            tools_resp = client.request("tools/list")
            tools = {t["name"]: t for t in tools_resp["result"]["tools"]}
            self.assertIn("search_geology_units", tools)
            self.assertIn("point_geology_lookup", tools)
            self.assertIn("query_units_in_bbox", tools)
            self.assertEqual(tools["point_geology_lookup"]["inputSchema"]["required"], ["lat", "lon"])

    def test_mcp_page_search_examples_return_useful_results(self) -> None:
        with StdioMCPClient() as client:
            client.request("initialize", {"protocolVersion": "2025-03-26"})

            # Real Sulawesi bedrock keywords referenced on orebit.id/mcp.html
            for term in ("ultramafic", "ultramafik", "peridotit"):
                resp = client.call_tool("search_geology_units", {"query": term, "region": "sulawesi"})
                self.assertIn("result", resp, resp)
                self.assertFalse(resp["result"]["isError"], resp)
                data = resp["result"]["structuredContent"]
                self.assertGreater(data["count"], 0, f"Expected Sulawesi hits for {term!r}")
                self.assertTrue(all(u["region"] == "sulawesi" for u in data["units"]))

            # Weathering/commodity query 'laterite' must NOT equate laterite with ultramafic without explanation
            lat_resp = client.call_tool("search_geology_units", {"query": "laterite", "region": "sulawesi"})
            self.assertFalse(lat_resp["result"]["isError"])
            lat_data = lat_resp["result"]["structuredContent"]
            self.assertEqual(lat_data["count"], 0)
            self.assertEqual(lat_data["units"], [])
            self.assertIn("available_terms", lat_data)
            self.assertIn("suggested_terms", lat_data)
            self.assertIn("hint", lat_data)
            self.assertIn("note", lat_data)

            combined_msg = f"{lat_data['note']} {lat_data['hint']}".lower()
            self.assertIn("bedrock", combined_msg)
            self.assertIn("laterit", combined_msg)
            self.assertTrue(
                "ultramafic" in combined_msg or "ultramafik" in combined_msg,
                f"Expected ultramafic/ultramafik guidance in: {combined_msg!r}",
            )
            self.assertTrue(
                "not" in combined_msg or "bukan" in combined_msg,
                f"Expected explicit distinction between laterite and bedrock in: {combined_msg!r}",
            )

            # Every suggested term must be a REAL term in the Sulawesi dataset (>0 hits)
            self.assertGreater(len(lat_data["suggested_terms"]), 0)
            self.assertIn("ultramafik", lat_data["suggested_terms"])
            for term in lat_data["suggested_terms"]:
                follow = client.call_tool("search_geology_units", {"query": term, "region": "sulawesi"})
                self.assertGreater(
                    follow["result"]["structuredContent"]["count"],
                    0,
                    f"Suggested term {term!r} returned 0 hits in sulawesi",
                )

            # Available terms must reflect real Sulawesi lith_classes and keywords
            avail = lat_data["available_terms"]
            self.assertIn("plutonic_mafic", avail["lith_classes"])
            self.assertGreater(len(avail["lithology_keywords"]), 0)
            self.assertGreater(len(avail["sample_formations"]), 0)

            # Indonesian weathering / commodity and English bedrock spellings also get real guidance
            for q, expected_suggestion in (("laterit", "ultramafik"), ("nikel", "ultramafik"), ("peridotite", "peridotit")):
                r = client.call_tool("search_geology_units", {"query": q, "region": "sulawesi"})
                d = r["result"]["structuredContent"]
                self.assertEqual(d["count"], 0)
                self.assertIn(expected_suggestion, d["suggested_terms"], f"query={q!r}: {d}")
                self.assertIn("available_terms", d)

            # Generic unknown term still returns available_terms and hint
            unk = client.call_tool("search_geology_units", {"query": "xyznotarock", "region": "babel"})
            unk_data = unk["result"]["structuredContent"]
            self.assertEqual(unk_data["count"], 0)
            self.assertIn("available_terms", unk_data)
            self.assertGreater(len(unk_data["available_terms"]["lith_classes"]), 0)
            self.assertIn("hint", unk_data)

            # Region-filtered miss that matches another region points out matching regions
            other_reg = client.call_tool("search_geology_units", {"query": "Ranggam", "region": "papua"})
            other_data = other_reg["result"]["structuredContent"]
            self.assertEqual(other_data["count"], 0)
            self.assertIn("babel", other_data.get("hint", "").lower() + " " + other_data.get("note", "").lower())

    def test_missing_and_invalid_required_arguments_return_jsonrpc_32602(self) -> None:
        with StdioMCPClient() as client:
            client.request("initialize", {"protocolVersion": "2025-03-26"})

            # Missing 'lon' on point_geology_lookup -> JSON-RPC -32602 with arg name, type/shape, example
            resp = client.call_tool("point_geology_lookup", {"lat": -4.18})
            self.assertIn("error", resp, f"Expected JSON-RPC error, got: {resp}")
            self.assertEqual(resp["error"]["code"], -32602)
            msg = resp["error"]["message"]
            self.assertNotEqual(msg.strip(), "'lon'")
            self.assertIn("lon", msg)
            self.assertIn("number", msg.lower())
            self.assertTrue("95" in msg and "141" in msg, f"Expected WGS84 lon range in message: {msg!r}")
            self.assertIn("example", msg.lower())

            # Missing 'lon' on plot_capture -> -32602
            plot_resp = client.call_tool("plot_capture", {"lat": -4.18})
            self.assertIn("error", plot_resp, plot_resp)
            self.assertEqual(plot_resp["error"]["code"], -32602)
            self.assertIn("lon", plot_resp["error"]["message"])
            self.assertIn("number", plot_resp["error"]["message"].lower())

            # Missing 'lon_min' on query_units_in_bbox -> -32602
            bbox_resp = client.call_tool(
                "query_units_in_bbox",
                {"lat_min": -4.6, "lon_max": 122.2, "lat_max": -3.8},
            )
            self.assertIn("error", bbox_resp, bbox_resp)
            self.assertEqual(bbox_resp["error"]["code"], -32602)
            self.assertIn("lon_min", bbox_resp["error"]["message"])
            self.assertIn("number", bbox_resp["error"]["message"].lower())

            # Wrong type for required arg ('lon' as string) -> -32602
            bad_type = client.call_tool("point_geology_lookup", {"lat": -4.18, "lon": "121.65"})
            self.assertIn("error", bad_type, bad_type)
            self.assertEqual(bad_type["error"]["code"], -32602)
            self.assertIn("lon", bad_type["error"]["message"])
            self.assertIn("number", bad_type["error"]["message"].lower())

            # Missing 'query' on search_geology_units -> -32602
            no_query = client.call_tool("search_geology_units", {})
            self.assertIn("error", no_query, no_query)
            self.assertEqual(no_query["error"]["code"], -32602)
            self.assertIn("query", no_query["error"]["message"])
            self.assertIn("string", no_query["error"]["message"].lower())

            # Non-object arguments -> -32602
            non_obj = client.call_tool("point_geology_lookup", ["bad"])
            self.assertIn("error", non_obj, non_obj)
            self.assertEqual(non_obj["error"]["code"], -32602)

    def test_out_of_coverage_and_in_coverage_coordinates(self) -> None:
        with StdioMCPClient() as client:
            client.request("initialize", {"protocolVersion": "2025-03-26"})

            # Outside Indonesia: Tokyo and London
            for label, lat, lon in (("Tokyo", 35.68, 139.69), ("London", 51.5, -0.1)):
                resp = client.call_tool("point_geology_lookup", {"lat": lat, "lon": lon})
                self.assertFalse(resp["result"]["isError"], f"{label}: {resp}")
                data = resp["result"]["structuredContent"]
                self.assertIs(data["in_coverage"], False, f"{label}: expected in_coverage=False")
                self.assertEqual(data["regions"], [])
                self.assertEqual(data["candidate_units_total"], 0)
                note = data.get("coverage_note", "")
                self.assertTrue(note, f"{label}: expected non-empty coverage_note")
                self.assertIn("indonesia", note.lower())
                self.assertIn("95", note)
                self.assertIn("141", note)

            # Outside Indonesia bbox (Tokyo area)
            bbox_out = client.call_tool(
                "query_units_in_bbox",
                {"lon_min": 139.0, "lat_min": 35.0, "lon_max": 140.0, "lat_max": 36.0},
            )
            self.assertFalse(bbox_out["result"]["isError"])
            bbox_out_data = bbox_out["result"]["structuredContent"]
            self.assertIs(bbox_out_data["in_coverage"], False)
            self.assertEqual(bbox_out_data["total_matching"], 0)
            self.assertIn("indonesia", bbox_out_data.get("coverage_note", "").lower())

            # Inside Indonesia: Pomalaa (-4.18, 121.65)
            pomalaa = client.call_tool("point_geology_lookup", {"lat": -4.18, "lon": 121.65})
            self.assertFalse(pomalaa["result"]["isError"])
            p_data = pomalaa["result"]["structuredContent"]
            self.assertIs(p_data["in_coverage"], True)
            self.assertIn("sulawesi", p_data["regions"])
            self.assertGreater(p_data["candidate_units_total"], 0)
            self.assertEqual(p_data["recommended_metric_crs"], {"utm_zone": "51S", "epsg": "EPSG:32751"})

            # Inside Indonesia bbox: Pomalaa area
            bbox_in = client.call_tool(
                "query_units_in_bbox",
                {"lon_min": 121.2, "lat_min": -4.5, "lon_max": 122.0, "lat_max": -3.9},
            )
            self.assertFalse(bbox_in["result"]["isError"])
            bbox_in_data = bbox_in["result"]["structuredContent"]
            self.assertIs(bbox_in_data["in_coverage"], True)
            self.assertIn("sulawesi", bbox_in_data["regions"])
            self.assertGreater(bbox_in_data["total_matching"], 0)


if __name__ == "__main__":
    unittest.main(verbosity=2)
