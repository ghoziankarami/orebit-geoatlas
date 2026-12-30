#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-only
# Copyright (c) 2026 Orebit (Ghozian Islam Karami)
"""Playwright E2E UI/UX verification for Orebit GeoAtlas (Desktop 1366x768 & Mobile 375x812, ID & EN)."""

from __future__ import annotations

import functools
import http.server
import json
import re
import threading
import unittest
import zipfile
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / "app" / "dist"

# Membaca seluruh isi IndexedDB foto + localStorage waypoint/lintasan; foto dibandingkan lewat SHA-256 bytenya.
SNAPSHOT_JS = """async () => {
  const wps = JSON.parse(localStorage.getItem('geoatlas.waypoints.v1') || '[]');
  const transect = (JSON.parse(localStorage.getItem('geoatlas.session.v1') || '{}')).transect ?? null;
  const db = await new Promise((res, rej) => { const r = indexedDB.open('geoatlas-photos'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  let rows = [];
  if (db.objectStoreNames.contains('photos')) {
    rows = await new Promise((res, rej) => { const q = db.transaction('photos').objectStore('photos').getAll(); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
  }
  db.close();
  const photos = [];
  for (const r of rows) {
    const h = new Uint8Array(await crypto.subtle.digest('SHA-256', await r.blob.arrayBuffer()));
    photos.push({ id: r.id, wpId: r.wpId, caption: r.caption, azimuth: r.azimuth, takenAt: r.takenAt, w: r.w, h: r.h, bytes: r.bytes, sha256: Array.from(h, (b) => b.toString(16).padStart(2, '0')).join('') });
  }
  photos.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return { wps, transect, photos };
}"""


THUMBS_OK_JS = "[...document.querySelectorAll('#wpPhotoGrid img')].every(i => i.complete && i.naturalWidth > 0)"


def add_wp(page, x: int, y: int, name: str, kind: str = "outcrop", note: str = "", strike: str = "", dip: str = "", photos: list[Path] | None = None) -> None:
    """Menambah satu waypoint lewat UI: tempatkan di peta, isi panel, lalu simpan."""
    page.locator("#wpBtn").click()
    page.mouse.click(x, y)
    page.locator("#wpPanel").wait_for(state="visible")
    page.locator("#wpName").fill(name)
    page.locator(f'#wpKind button[data-kind="{kind}"]').click()
    if kind == "structure":
        page.locator("#wpStrike").fill(strike)
        page.locator("#wpDip").fill(dip)
    if note:
        page.locator("#wpNote").fill(note)
    for i, f in enumerate(photos or [], start=1):
        page.locator("#wpPhotoGal").set_input_files([str(f)])
        page.wait_for_function(f"document.querySelectorAll('#wpPhotoGrid li.wp-photo').length === {i}")
    page.wait_for_function(THUMBS_OK_JS)
    page.locator("#wpSave").click()
    page.locator("#wpPanel").wait_for(state="hidden")


def write_png(path: Path, w: int, h: int, rgb: tuple[int, int, int]) -> None:
    import struct
    import zlib

    def chunk(tag: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    raw = (b"\x00" + bytes(rgb) * w) * h
    ihdr = struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)
    path.write_bytes(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(raw, 1)) + chunk(b"IEND", b""))


def boxes_overlap(a: dict, b: dict, margin: float = 0.0) -> bool:
    return not (
        a["x"] + a["width"] <= b["x"] + margin
        or b["x"] + b["width"] <= a["x"] + margin
        or a["y"] + a["height"] <= b["y"] + margin
        or b["y"] + b["height"] <= a["y"] + margin
    )


def attach_error_guards(page, *, allow_offline_disconnect: bool = False) -> tuple[list[str], list[str]]:
    """Rekam pageerror dan console.error (kecuali ERR_INTERNET_DISCONNECTED saat uji offline sengaja)."""
    page_errors: list[str] = []
    console_errors: list[str] = []
    page.on("pageerror", lambda err: page_errors.append(str(err)))

    def on_console(msg) -> None:
        if msg.type != "error":
            return
        text = msg.text or ""
        if allow_offline_disconnect and "ERR_INTERNET_DISCONNECTED" in text:
            return
        console_errors.append(text)

    page.on("console", on_console)
    return page_errors, console_errors


MIN_STYLE_JSON = json.dumps(
    {"version": 8, "sources": {}, "layers": [{"id": "bg", "type": "background", "paint": {"background-color": "#e8edf0"}}]}
)


def route_external_hermetic(context, base_origin: str) -> None:
    """Layani origin lokal apa adanya dan tiru host eksternal agar uji E2E hermetik tanpa flake jaringan."""
    origin = base_origin.rstrip("/")

    def handler(route) -> None:
        url = route.request.url
        if url.startswith(origin):
            return route.continue_()
        if "tiles.openfreemap.org/styles/" in url:
            return route.fulfill(status=200, content_type="application/json", body=MIN_STYLE_JSON)
        if "crossref.org" in url or "macrostrat.org/api" in url:
            return route.fulfill(status=200, content_type="application/json", body="{}")
        if url.endswith(".css") or "fonts.googleapis.com" in url:
            return route.fulfill(status=200, content_type="text/css", body="")
        return route.fulfill(status=204, body=b"")

    context.route("**/*", handler)


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, format, *args):  # noqa: A002
        pass


class AssetHTTPServer(http.server.ThreadingHTTPServer):
    # The default backlog of 5 drops asset requests when a page loads many at once.
    request_queue_size = 128


class TestBrowserUIUX(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        assert DIST.is_dir(), f"Missing {DIST}; run npm run build first"
        handler = functools.partial(QuietHandler, directory=str(DIST))
        cls.httpd = AssetHTTPServer(("127.0.0.1", 0), handler)
        cls.port = cls.httpd.server_address[1]
        cls.thread = threading.Thread(target=cls.httpd.serve_forever, daemon=True)
        cls.thread.start()
        cls.base_url = f"http://127.0.0.1:{cls.port}/"
        cls.app_url = cls.base_url + "app/"

    @classmethod
    def tearDownClass(cls) -> None:
        cls.httpd.shutdown()
        cls.httpd.server_close()

    def test_desktop_zero_overlap_and_interactions(self) -> None:
        with sync_playwright() as p:
            browser = p.chromium.launch()
            context = browser.new_context(viewport={"width": 1366, "height": 768}, locale="id-ID")
            route_external_hermetic(context, self.base_url)
            page = context.new_page()
            errors: list[str] = []
            page.on("pageerror", lambda err: errors.append(str(err)))

            page.goto(self.app_url, wait_until="domcontentloaded")
            page.wait_for_selector("#regionBar .region-chip", state="attached")

            # 1. Verify 9 region chips (Nasional + 8 regions) are all visible & unclipped inside #panel on desktop
            page.locator("#regionMenu > summary").click()
            chips = page.locator("#regionBar .region-chip")
            self.assertEqual(chips.count(), 9)
            panel_box_init = page.locator("#panel").bounding_box()
            assert panel_box_init
            for i in range(9):
                cb = chips.nth(i).bounding_box()
                assert cb
                self.assertLessEqual(
                    cb["x"] + cb["width"],
                    panel_box_init["x"] + panel_box_init["width"] + 1,
                    f"Region chip {i} clipped on desktop: {cb} vs {panel_box_init}",
                )
            chips.filter(has_text="Papua").click()
            self.assertEqual(chips.filter(has_text="Papua").get_attribute("aria-pressed"), "true")
            self.assertEqual(page.locator("#regionCurrent").inner_text(), "Papua")

            # 1b. Tiap tab muat tanpa gulir panjang: legenda utuh terlihat di 1366x768
            last_row = page.locator("#legend .timescale .legend-btn").last.bounding_box()
            assert last_row
            self.assertLessEqual(last_row["y"] + last_row["height"], panel_box_init["y"] + panel_box_init["height"])
            for tab, pane in (("#tabField", "#paneField"), ("#tabLegend", "#paneLegend")):
                page.locator(tab).click()
                self.assertEqual(page.locator("#panel .panel-pane:visible").count(), 1)
                self.assertTrue(page.locator(pane).is_visible())

            # 2. Verify live national search from zoom 4.2 -> opens detail without overlapping .map-ctrls
            search = page.locator("#searchInput")
            search.fill("TRJkg")
            page.wait_for_selector("#searchResults .search-item")
            page.locator("#searchResults .search-item").first.click()

            detail = page.locator("#detail")
            detail.wait_for(state="visible")
            self.assertIn("Granit Klabat", detail.inner_text())
            self.assertIn("Trias", detail.inner_text())

            box_detail = detail.bounding_box()
            box_ctrls = page.locator("#mapControls").bounding_box()
            box_panel = page.locator("#panel").bounding_box()
            box_foot = page.locator(".map-foot").bounding_box()
            assert box_detail and box_ctrls and box_panel and box_foot
            self.assertFalse(
                boxes_overlap(box_detail, box_ctrls),
                f"Detail overlaps mapControls: {box_detail} vs {box_ctrls}",
            )
            self.assertFalse(
                boxes_overlap(box_detail, box_panel),
                f"Detail overlaps left panel: {box_detail} vs {box_panel}",
            )
            self.assertFalse(
                boxes_overlap(box_detail, box_foot),
                f"Detail overlaps map-foot: {box_detail} vs {box_foot}",
            )

            # Close detail with Escape
            page.keyboard.press("Escape")
            self.assertTrue(detail.is_hidden())

            # 3. Verify Era Preset Chips & Reset Filter
            page.locator("#ageMenu > summary").click()
            page.locator("#eraBar .era-chip[data-era='cenozoic']").click()
            self.assertFalse(page.locator("#activeFilterBar").is_hidden())
            self.assertIn("0–66", page.locator("#ageReadout").inner_text())
            page.locator("#resetFiltersBtn").click()
            self.assertTrue(page.locator("#activeFilterBar").is_hidden())

            # 4. Verify Interactive Stratigraphic Column & Lithology Legend
            page.locator("#legend .timescale .legend-btn").first.click()
            self.assertEqual(
                page.locator("#legend .timescale .legend-btn").first.get_attribute("aria-pressed"),
                "true",
            )
            page.locator("#resetFiltersBtn").click()

            page.locator("#t-modeLith").click()
            page.locator("#legend .liths .legend-btn").first.click()
            self.assertEqual(
                page.locator("#legend .liths .legend-btn").first.get_attribute("aria-pressed"),
                "true",
            )
            page.locator("#resetFiltersBtn").click()

            # 5. Transect: drawing keeps the map free (compact bar only), section docks after "View section"
            page.locator("#transectBtn").click()
            transect_panel = page.locator("#transectPanel")
            self.assertTrue(transect_panel.is_hidden(), "section panel must not cover the map while drawing")
            draw_bar = page.locator("#drawBar")
            self.assertTrue(draw_bar.is_visible())
            self.assertTrue(page.locator("#drawDone").is_disabled())
            page.mouse.click(700, 250)
            page.mouse.click(820, 320)
            page.mouse.click(900, 280)
            self.assertIn("3", page.locator("#drawMeta").inner_text())
            page.locator("#drawUndo").click()
            self.assertIn("2", page.locator("#drawMeta").inner_text())
            page.locator("#drawDone").click()
            transect_panel.wait_for(state="visible")
            box_transect = transect_panel.bounding_box()
            assert box_transect
            self.assertFalse(boxes_overlap(box_transect, box_ctrls))
            self.assertFalse(boxes_overlap(box_transect, page.locator("#panel").bounding_box()))
            self.assertIn("km", transect_panel.inner_text())
            page.locator("#transectClose").click()

            # 6. Verify 3D mode (#terrainView) also keeps zero overlap between #detail and #mapControls
            page.locator("#terrainView").click()
            page.locator("#searchInput").fill("TRJkg")
            page.wait_for_selector("#searchResults .search-item")
            page.locator("#searchResults .search-item").first.click()
            detail.wait_for(state="visible")
            box_detail_3d = detail.bounding_box()
            box_ctrls_3d = page.locator("#mapControls").bounding_box()
            assert box_detail_3d and box_ctrls_3d
            self.assertFalse(
                boxes_overlap(box_detail_3d, box_ctrls_3d),
                f"3D Detail overlaps mapControls: {box_detail_3d} vs {box_ctrls_3d}",
            )
            page.keyboard.press("Escape")
            page.locator("#planView").click()

            # 6b. Verify ESDM overlays (WIUP, WIUP×Hutan legend, WIUP×IPPKH, and click-to-inspect at top of detail)
            def mock_esdm(route):
                url = route.request.url
                if "Join_WIUP_vs_IPPKH/MapServer/0/query" in url:
                    return route.fulfill(
                        status=200,
                        content_type="application/json",
                        body=json.dumps({
                            "features": [{
                                "attributes": {
                                    "badan_usah": "PT",
                                    "nama_usaha": "ANEKA TAMBANG TBK",
                                    "komoditas": "EMAS",
                                    "kegiatan": "OPERASI PRODUKSI",
                                    "jenis_izin": "IUP",
                                    "sk_iup": "171/1/IUP/PMDN/2020",
                                    "kode_wiup": "3232012062014075",
                                    "luas_sk": 6047,
                                    "nama_kab": "BOGOR",
                                    "nama_prov": "JAWA BARAT",
                                    "join_count": 1,
                                    "nama_ppkh": "Aneka Tambang, PT",
                                    "no_ppkh": "SK.737/MENLHK/2023",
                                    "luas_ppkh": 520.5,
                                    "jenis_ppkh": "Tambang",
                                    "status": "Aktif",
                                }
                            }]
                        }),
                    )
                if "Patahan_Aktif_Skala_Besar/MapServer/identify" in url:
                    return route.fulfill(
                        status=200,
                        content_type="application/json",
                        body=json.dumps({
                            "results": [{
                                "attributes": {
                                    "namobj": "Patahan Normal Lembang",
                                    "klspthn": "Aktif",
                                    "pjgpthn": "29",
                                    "lokasi": "Bandung Barat",
                                }
                            }]
                        }),
                    )
                return route.fulfill(status=204, body=b"")

            page.route("https://geoportal.esdm.go.id/**", mock_esdm)
            page.locator("#toolsSummary").click()
            # Semua kontrol layer hanya ada di menu kanan, dan menu tidak menabrak panel kiri atau kaki peta
            self.assertEqual(page.locator(".tools-popover #shpLayerList, .tools-popover #esdmLayerList, .tools-popover #geologyToggle").count(), 3)
            self.assertEqual(page.locator("#panel [data-esdm], #panel #shpImportBtn").count(), 0)
            menu_box = page.locator(".tools-popover").bounding_box()
            assert menu_box
            self.assertGreater(menu_box["x"], panel_box_init["x"] + panel_box_init["width"])
            foot_box = page.locator(".map-foot").bounding_box()
            assert foot_box
            self.assertLessEqual(menu_box["y"] + menu_box["height"], foot_box["y"])
            page.locator('#esdmLayerList [data-esdm-group="izin"] > summary').click()
            wiup_cb = page.locator('#esdmLayerList input[data-esdm="wiup"]')
            wiup_cb.wait_for(state="visible")
            wiup_cb.check()
            self.assertEqual(page.locator("#overlayBadge").inner_text().strip(), "1")
            self.assertTrue(page.locator("#esdmAttribution").is_visible())
            # Enabling WIUP×Hutan shows explicit forest-zone color legend
            page.locator('#esdmLayerList input[data-esdm="wiup_hutan"]').check()
            self.assertTrue(page.locator("#esdmLegend").is_visible())
            self.assertIn("Kawasan Konservasi", page.locator("#esdmLegend").inner_text())
            self.assertIn("Hutan Lindung", page.locator("#esdmLegend").inner_text())
            page.locator('#esdmLayerList input[data-esdm="wiup_hutan"]').uncheck()
            # Enable a non-WIUP overlay (Patahan Aktif) too, close popover, click map -> both appear at top of #detail
            page.locator('#esdmLayerList [data-esdm-group="bahaya"] > summary').click()
            page.locator('#esdmLayerList input[data-esdm="patahan"]').check()
            page.keyboard.press("Escape")
            page.mouse.click(700, 380)
            detail.wait_for(state="visible")
            page.wait_for_selector("#detailBody .esdm-results .wiup-card[data-overlay='wiup']")
            first_child_cls = page.locator("#detailBody > *").first.get_attribute("class") or ""
            self.assertIn("esdm-results", first_child_cls, "ESDM overlay results must appear at top of detail drawer")
            detail_txt = page.locator("#detailBody .esdm-results").inner_text()
            self.assertIn("PT ANEKA TAMBANG TBK", detail_txt)
            self.assertIn("SK.737/MENLHK/2023", detail_txt)
            self.assertIn("Patahan Normal Lembang", detail_txt)
            page.keyboard.press("Escape")
            page.locator("#toolsSummary").click()
            page.locator("#esdmClearBtn").click()
            self.assertTrue(page.locator("#overlayBadge").is_hidden())
            self.assertTrue(page.locator("#esdmLegend").is_hidden())
            # 6c. Verify Geology Layer toggle OFF/ON & Opacity slider inside Layers popover, plus Satellite auto-clarity
            geo_pop_cb = page.locator("#geologyToggle")
            self.assertTrue(geo_pop_cb.is_checked())
            geo_pop_cb.uncheck()
            self.assertEqual(page.locator("#opacityValue").inner_text().strip(), "0%")
            self.assertFalse(geo_pop_cb.is_checked())
            geo_pop_cb.check()
            self.assertEqual(page.locator("#opacityValue").inner_text().strip(), "75%")
            page.locator("#t-baseSat").click()
            self.assertEqual((page.locator("#opacityValue").text_content() or "").strip(), "35%")
            page.locator("#toolsSummary").click()
            page.locator("#t-baseLight").click()
            self.assertEqual((page.locator("#opacityValue").text_content() or "").strip(), "75%")
            # 6d. Verify unified search by PT name opens full WIUP cross-layer dossier (IUP + Forest + Geology)
            page.locator("#searchInput").fill("ANEKA TAMBANG")
            page.locator("#searchForm").evaluate("f => f.requestSubmit()")
            wiup_res = page.locator('#searchResults [data-group="esdm"] .search-item').first
            wiup_res.wait_for(state="visible")
            self.assertIn("PT ANEKA TAMBANG TBK", wiup_res.inner_text())
            wiup_res.click()
            page.wait_for_selector("#detailBody .esdm-dossier")
            dossier_txt = page.locator("#detailBody .esdm-dossier").inner_text()
            self.assertIn("PT ANEKA TAMBANG TBK", dossier_txt)
            self.assertIn("SK.737/MENLHK/2023", dossier_txt)
            page.keyboard.press("Escape")
            page.locator("#searchClear").click()
            page.locator("#toolsSummary").click()
            page.locator("#esdmClearBtn").click()
            page.keyboard.press("Escape")
            page.unroute("https://geoportal.esdm.go.id/**", mock_esdm)

            # 7. Verify Live UTM Coordinate bar & Language toggle ID <-> EN
            self.assertIn("mE", page.locator("#coordBar").inner_text())
            page.locator("#langBtn").click()
            self.assertEqual(page.locator("html").get_attribute("lang"), "en")
            self.assertIn("All", page.locator("#eraBar").inner_text())

            self.assertEqual(errors, [], f"Unexpected pageerrors: {errors}")
            browser.close()

    def test_navigation_transect_import_and_about_contracts(self) -> None:
        with sync_playwright() as p:
            browser = p.chromium.launch()
            context = browser.new_context(viewport={"width": 1366, "height": 768}, locale="en-US")
            page = context.new_page()
            page.goto(self.app_url, wait_until="domcontentloaded")
            page.wait_for_selector("#regionBar .region-chip", state="attached")
            # Tombol navigasi kamera & kompas, impor SHP
            for sel in ("#navBack", "#compassNorthBtn", "#shpImportBtn"):
                self.assertEqual(page.locator(sel).count(), 1, sel)
            # Penampang: pemilih VE 1×/2×/5×/10× dan unduh SVG
            self.assertEqual(page.locator("#transectVe option").count(), 4)
            self.assertEqual(page.locator("#transectExportSvg").count(), 1)
            # Dialog Tentang bebas jargon internal
            page.locator("#aboutBtn").click()
            about_text = page.locator("#aboutDialog").inner_text()
            self.assertNotIn("auto_crosswalk", about_text)
            self.assertNotIn("[AUTO]", about_text)
            browser.close()

    def test_waypoints_and_session_persist(self) -> None:
        with sync_playwright() as p:
            browser = p.chromium.launch()
            context = browser.new_context(viewport={"width": 1366, "height": 768}, locale="id-ID")
            route_external_hermetic(context, self.base_url)
            page = context.new_page()
            errors: list[str] = []
            page.on("pageerror", lambda err: errors.append(str(err)))
            page.goto(self.app_url + "#map=9/-0.95/119.9", wait_until="domcontentloaded")
            page.wait_for_selector("#regionBar .region-chip", state="attached")
            # Tanpa GPS: tombol masuk mode tempatkan, ketukan peta membuat WP-001 dan membuka editor
            page.locator("#wpBtn").click()
            self.assertEqual(page.locator("#wpBtn").get_attribute("aria-pressed"), "true")
            page.mouse.click(800, 400)
            panel = page.locator("#wpPanel")
            panel.wait_for(state="visible")
            self.assertEqual(page.locator("#wpName").input_value(), "WP-001")
            page.locator("#wpName").fill("Singkapan 1")
            page.locator("#wpNote").fill("andesit")
            # Jenis Struktur memunculkan isian strike/dip
            self.assertTrue(page.locator("#wpStruct").is_hidden())
            page.locator('#wpKind button[data-kind="structure"]').click()
            self.assertTrue(page.locator("#wpStruct").is_visible())
            page.locator("#wpStructType").select_option("bedding")
            page.locator("#wpStrike").fill("30")
            page.locator("#wpDip").fill("45")
            page.locator("#wpSave").click()
            self.assertTrue(panel.is_hidden())
            self.assertEqual(page.locator("#wpCount").inner_text(), "1")
            self.assertIn("030/45", page.locator("#wpList").inner_text())
            page.locator("#tabField").click()
            with page.expect_download() as dl:
                page.locator("#wpExportGpx").click()
            self.assertTrue(dl.value.suggested_filename.endswith(".gpx"))
            # Lintasan tersimpan juga
            page.locator("#transectBtn").click()
            page.mouse.click(700, 396)
            page.mouse.click(900, 404)
            page.locator("#drawDone").click()
            page.locator("#transectPanel").wait_for(state="visible")
            # Waypoint dekat lintasan terproyeksi ke penampang (tabel + label di SVG)
            wp_list = page.locator(".transect-wp-list")
            wp_list.wait_for(state="visible")
            self.assertIn("Singkapan 1", wp_list.inner_text())
            self.assertIn("030/45", wp_list.inner_text())
            self.assertIn("Singkapan 1", page.locator(".transect-section svg").inner_html())
            with page.expect_download() as dl2:
                page.locator("#transectExport").click()
            self.assertTrue(dl2.value.suggested_filename.endswith(".png"))
            page.evaluate("window.dispatchEvent(new Event('pagehide'))")
            # Buka ulang tanpa hash: sesi (tampilan) dan waypoint pulih
            page.goto(self.app_url, wait_until="domcontentloaded")
            page.wait_for_selector("#regionBar .region-chip", state="attached")
            self.assertIn("map=", page.evaluate("location.hash"))
            self.assertEqual(page.locator("#wpCount").inner_text(), "1")
            self.assertIn("Singkapan 1", page.locator("#wpList").inner_text())
            session = page.evaluate("JSON.parse(localStorage.getItem('geoatlas.session.v1'))")
            self.assertEqual(len(session["transect"]), 2)
            self.assertEqual(errors, [], f"Unexpected pageerrors: {errors}")
            browser.close()

    def test_waypoint_field_photos(self) -> None:
        """FLD-01: foto per waypoint dikompres (<=1600 px), tetap ada setelah reload, hapus butuh konfirmasi, dip 0-90 divalidasi."""
        import tempfile

        tmp = Path(tempfile.mkdtemp(prefix="geoatlas-photo-"))
        big = tmp / "big-4000x3000.png"
        small = tmp / "small-300x200.png"
        write_png(big, 4000, 3000, (255, 128, 0))
        write_png(small, 300, 200, (0, 128, 255))
        stored_js = (
            "new Promise((res, rej) => { const r = indexedDB.open('geoatlas-photos');"
            " r.onerror = () => rej(r.error);"
            " r.onsuccess = () => { const db = r.result; const q = db.transaction('photos').objectStore('photos').getAll();"
            " q.onsuccess = () => { db.close(); res(q.result.map(x => ({ id: x.id, wpId: x.wpId, w: x.w, h: x.h, caption: x.caption, azimuth: x.azimuth }))); };"
            " q.onerror = () => rej(q.error); }; })"
        )
        thumbs_loaded_js = "[...document.querySelectorAll('#wpPhotoGrid img')].every(i => i.complete && i.naturalWidth > 0)"

        with sync_playwright() as p:
            browser = p.chromium.launch()
            context = browser.new_context(viewport={"width": 1366, "height": 768}, locale="id-ID")
            route_external_hermetic(context, self.base_url)
            page = context.new_page()
            errors: list[str] = []
            page.on("pageerror", lambda err: errors.append(str(err)))
            page.goto(self.app_url + "#map=9/-0.95/119.9", wait_until="domcontentloaded")
            page.wait_for_selector("#regionBar .region-chip", state="attached")
            page.locator("#wpBtn").click()
            page.mouse.click(800, 400)
            page.locator("#wpPanel").wait_for(state="visible")
            page.locator("#wpName").fill("Foto 1")

            # Dua foto (satu 4000x3000) dari galeri
            page.locator("#wpPhotoGal").set_input_files([str(big), str(small)])
            page.wait_for_function("document.querySelectorAll('#wpPhotoGrid li.wp-photo').length === 2")
            page.wait_for_function(thumbs_loaded_js)
            records = page.evaluate(stored_js)
            self.assertEqual(len(records), 2)
            self.assertTrue(all(max(r["w"], r["h"]) <= 1600 for r in records), records)
            self.assertIn((1600, 1200), [(r["w"], r["h"]) for r in records])

            # M2: batch kedua tidak merender ulang grid; keterangan yang sedang diketik tetap ada
            first = page.locator("#wpPhotoGrid li.wp-photo").nth(0)
            first.locator('input[data-k="caption"]').fill("Sedang diketik")
            page.locator("#wpPhotoGal").set_input_files([str(small)])
            page.wait_for_function("document.querySelectorAll('#wpPhotoGrid li.wp-photo').length === 3")
            self.assertEqual(page.locator("#wpPhotoGrid li.wp-photo").nth(0).locator('input[data-k="caption"]').input_value(), "Sedang diketik")
            page.wait_for_function(thumbs_loaded_js)
            # Keterangan dan arah foto disimpan saat isian kehilangan fokus
            first.locator('input[data-k="caption"]').fill("Singkapan utara")
            first.locator('input[data-k="az"]').fill("90")
            first.locator('input[data-k="az"]').press("Tab")
            page.locator("#wpSave").click()
            page.locator("#wpPanel").wait_for(state="hidden")
            self.assertEqual(page.locator("#wpCount").inner_text(), "1")
            self.assertGreaterEqual(page.locator("#wpList .wp-cam").count(), 1)

            # Reload: tiga thumbnail, keterangan, dan arah tetap ada
            page.goto(self.app_url, wait_until="domcontentloaded")
            page.wait_for_selector("#regionBar .region-chip", state="attached")
            page.locator("#tabField").click()
            page.locator("#wpList .wp-item").first.click()
            page.locator("#wpPanel").wait_for(state="visible")
            page.wait_for_function("document.querySelectorAll('#wpPhotoGrid li.wp-photo').length === 3")
            page.wait_for_function(thumbs_loaded_js)
            self.assertEqual(page.locator("#wpPhotoGrid li.wp-photo").nth(0).locator('input[data-k="caption"]').input_value(), "Singkapan utara")
            self.assertEqual(page.locator("#wpPhotoGrid li.wp-photo").nth(0).locator('input[data-k="az"]').input_value(), "90")

            # Dip 120 ditolak dengan pesan; setelah diperbaiki baru tersimpan
            page.locator('#wpKind button[data-kind="structure"]').click()
            page.locator("#wpStrike").fill("30")
            page.locator("#wpDip").fill("120")
            page.locator("#wpSave").click()
            self.assertTrue(page.locator("#wpPanel").is_visible())
            self.assertTrue(page.locator("#wpDipErr").is_visible())
            self.assertIn("0–90", page.locator("#wpDipErr").inner_text())
            page.locator("#wpDip").fill("45")
            page.locator("#wpSave").click()
            page.locator("#wpPanel").wait_for(state="hidden")
            self.assertIn("030/45", page.locator("#wpList").inner_text())

            # L1: strike 400 ditolak dengan pesan; M1: isian tak terbaca (badInput) ditolak dan nilai lama tidak tertimpa
            page.locator("#tabField").click()
            page.locator("#wpList .wp-item").first.click()
            page.locator("#wpPanel").wait_for(state="visible")
            page.locator("#wpStrike").fill("400")
            page.locator("#wpDip").fill("45")
            page.locator("#wpSave").click()
            self.assertTrue(page.locator("#wpPanel").is_visible())
            self.assertTrue(page.locator("#wpStrikeErr").is_visible())
            self.assertIn("0–360", page.locator("#wpStrikeErr").inner_text())
            page.locator("#wpStrike").fill("")
            page.locator("#wpStrike").press_sequentially("e")
            page.locator("#wpSave").click()
            self.assertTrue(page.locator("#wpPanel").is_visible())
            self.assertTrue(page.locator("#wpStrikeErr").is_visible())
            page.locator("#wpStrike").fill("30")
            page.locator("#wpDip").fill("")
            page.locator("#wpDip").press_sequentially("e")
            page.locator("#wpSave").click()
            self.assertTrue(page.locator("#wpPanel").is_visible())
            self.assertTrue(page.locator("#wpDipErr").is_visible())
            # Tutup tanpa simpan lalu buka lagi: nilai lama 030/45 harus masih ada
            page.locator("#wpClose").click()
            page.locator("#tabField").click()
            page.locator("#wpList .wp-item").first.click()
            page.locator("#wpPanel").wait_for(state="visible")
            self.assertEqual(page.locator("#wpStrike").input_value(), "30")
            self.assertEqual(page.locator("#wpDip").input_value(), "45")
            self.assertIn("030/45", page.locator("#wpList").inner_text())

            # Hapus waypoint: dibatalkan di dialog -> data tetap; dikonfirmasi -> foto ikut terhapus
            page.locator("#wpClose").click()
            page.locator("#tabField").click()
            page.locator("#wpList .wp-item").first.click()
            page.locator("#wpPanel").wait_for(state="visible")
            page.once("dialog", lambda d: d.dismiss())
            page.locator("#wpDelete").click()
            page.wait_for_timeout(300)
            self.assertTrue(page.locator("#wpPanel").is_visible())
            self.assertEqual(len(page.evaluate(stored_js)), 3)
            page.once("dialog", lambda d: d.accept())
            page.locator("#wpDelete").click()
            page.locator("#wpPanel").wait_for(state="hidden")
            self.assertEqual(page.locator("#wpCount").inner_text(), "0")
            self.assertEqual(page.evaluate(stored_js), [])
            self.assertEqual(errors, [], f"Unexpected pageerrors: {errors}")
            browser.close()

    def test_field_package_round_trip(self) -> None:
        """FLD-02/FLD-03: ekspor paket -> hapus semua -> impor memulihkan waypoint, foto (byte sama), dan lintasan identik;
        impor ulang tidak menggandakan; GPX/CSV pihak ketiga terbaca; berkas rusak dan skema asing ditolak tanpa mengubah data."""
        import json
        import subprocess
        import tempfile
        import xml.etree.ElementTree as ET
        import zipfile

        tmp = Path(tempfile.mkdtemp(prefix="geoatlas-pkg-"))
        big = tmp / "big-4000x3000.png"
        small = tmp / "small-300x200.png"
        write_png(big, 4000, 3000, (255, 128, 0))
        write_png(small, 300, 200, (0, 128, 255))
        fixtures = ROOT / "tests" / "fixtures"

        with sync_playwright() as p:
            browser = p.chromium.launch()
            context = browser.new_context(viewport={"width": 1366, "height": 768}, locale="id-ID", accept_downloads=True)
            route_external_hermetic(context, self.base_url)
            page = context.new_page()
            errors: list[str] = []
            dialogs: list[str] = []
            page.on("pageerror", lambda err: errors.append(str(err)))
            def on_dialog(dlg) -> None:
                # Konfirmasi "Hapus semua" disetujui dan tidak dihitung; dialog lain dicatat sebagai tidak diharapkan.
                if "Hapus semua" in dlg.message:
                    dlg.accept()
                    return
                dialogs.append(dlg.message)
                dlg.dismiss()

            page.on("dialog", on_dialog)

            page.goto(self.app_url + "#map=9/-0.95/119.9", wait_until="domcontentloaded")
            page.wait_for_selector("#regionBar .region-chip", state="attached")
            add_wp(page, 800, 400, "S-1", kind="structure", strike="30", dip="45", photos=[big, small])
            add_wp(page, 600, 300, "O-2", note="Catatan, dengan koma")
            add_wp(page, 700, 500, "P-3", kind="sample")
            self.assertEqual(page.locator("#wpCount").inner_text(), "3")

            # Lintasan dipasang lewat sesi lalu app dibuka ulang, supaya ikut terekspor
            page.evaluate("localStorage.setItem('geoatlas.session.v1', JSON.stringify({transect:[{lng:119.8,lat:-0.9},{lng:119.9,lat:-0.95}]}))")
            page.goto(self.app_url, wait_until="domcontentloaded")
            page.wait_for_selector("#regionBar .region-chip", state="attached")
            # Lintasan dipulihkan di style.load bersama toast "sesi dipulihkan"; tunggu teksnya (menetap setelah toast hilang) agar ekspor tidak mendahului pemulihan
            page.wait_for_function("document.getElementById('toast').textContent.includes('dipulihkan')")
            snap1 = page.evaluate(SNAPSHOT_JS)
            self.assertEqual(len(snap1["wps"]), 3)
            self.assertEqual(len(snap1["photos"]), 2)
            self.assertIsNotNone(snap1["transect"])

            # Ekspor: zip valid, GeoJSON/GPX terbaca, lalu tanda cadangan hilang
            self.assertIn("wp-due", page.locator("#wpExportPkg").get_attribute("class") or "")
            page.locator("#tabField").click()
            with page.expect_download() as dl:
                page.locator("#wpExportPkg").click()
            self.assertRegex(dl.value.suggested_filename, r"^orebit-lapangan-\d{4}-\d{2}-\d{2}\.zip$")
            pkg = tmp / "pkg.zip"
            dl.value.save_as(str(pkg))
            unzip = subprocess.run(["unzip", "-t", str(pkg)], capture_output=True, text=True)
            self.assertEqual(unzip.returncode, 0, unzip.stdout + unzip.stderr)
            with zipfile.ZipFile(pkg) as zf:
                gj = json.loads(zf.read("waypoints.geojson"))
                self.assertEqual(len(gj["features"]), 3)
                self.assertTrue(all(f["geometry"]["type"] == "Point" for f in gj["features"]))
                gpx = ET.fromstring(zf.read("waypoints.gpx"))
                ns = {"g": "http://www.topografix.com/GPX/1/1"}
                self.assertEqual(len(gpx.findall("g:wpt", ns)), 3)
                links = [ln.get("href") for ln in gpx.iter("{http://www.topografix.com/GPX/1/1}link")]
                self.assertEqual(sorted(links), ["photos/S-1_1.jpg", "photos/S-1_2.jpg"])
            self.assertNotIn("wp-due", page.locator("#wpExportPkg").get_attribute("class") or "")

            page.locator("#tabField").click()
            with page.expect_download() as kdl:
                page.locator("#wpExportKmz").click()
            kmz = tmp / "pkg.kmz"
            kdl.value.save_as(str(kmz))
            self.assertEqual(subprocess.run(["unzip", "-t", str(kmz)], capture_output=True).returncode, 0)

            # Hapus semua (dikonfirmasi), lalu impor paket: data harus kembali identik
            page.locator("#tabField").click()
            page.locator("#wpClearAll").click()
            page.wait_for_function("document.getElementById('wpCount').textContent === '0'")
            page.evaluate("localStorage.removeItem('geoatlas.session.v1')")
            page.goto(self.app_url, wait_until="domcontentloaded")
            page.wait_for_selector("#regionBar .region-chip", state="attached")
            self.assertEqual(page.evaluate(SNAPSHOT_JS)["photos"], [])

            page.locator("#wpImportFile").set_input_files(str(pkg))
            page.wait_for_function("document.getElementById('wpCount').textContent === '3'")
            snap2 = page.evaluate(SNAPSHOT_JS)
            self.assertEqual(snap2["wps"], snap1["wps"], "waypoints differ after round-trip")
            self.assertEqual(snap2["photos"], snap1["photos"], "photo metadata or bytes differ after round-trip")
            self.assertEqual(snap2["transect"], snap1["transect"], "transect differs after round-trip")

            # Impor kedua: tidak menggandakan dan tidak meminta konfirmasi (tidak ada yang diganti)
            page.locator("#wpImportFile").set_input_files(str(pkg))
            page.wait_for_function("document.getElementById('toast').textContent.includes('0 ditambah')")
            self.assertEqual(page.locator("#wpCount").inner_text(), "3")
            self.assertEqual(page.evaluate(SNAPSHOT_JS), snap1)
            self.assertEqual(dialogs, [], "re-import must not ask to overwrite anything")

            # GPX gaya Garmin dan CSV gaya Avenza: 3 + 2 titik; impor ulang tidak menggandakan
            page.locator("#wpImportFile").set_input_files(str(fixtures / "garmin-style-waypoints.gpx"))
            page.wait_for_function("document.getElementById('wpCount').textContent === '6'")
            page.locator("#wpImportFile").set_input_files(str(fixtures / "avenza-style-points.csv"))
            page.wait_for_function("document.getElementById('wpCount').textContent === '8'")
            page.locator("#wpImportFile").set_input_files(str(fixtures / "garmin-style-waypoints.gpx"))
            page.wait_for_function("document.getElementById('toast').textContent.includes('0 ditambah')")
            self.assertEqual(page.locator("#wpCount").inner_text(), "8", "re-importing GPX must not duplicate points")

            # Berkas rusak (satu byte foto diubah): pesan, data tidak berubah
            before_bad = page.evaluate(SNAPSHOT_JS)
            raw = bytearray(pkg.read_bytes())
            jpeg_at = raw.find(b"\xff\xd8\xff")
            self.assertGreater(jpeg_at, 0)
            raw[jpeg_at + 40] ^= 0xFF
            bad = tmp / "rusak.zip"
            bad.write_bytes(bytes(raw))
            page.locator("#wpImportFile").set_input_files(str(bad))
            page.wait_for_function("document.getElementById('toast').textContent.includes('rusak')")
            self.assertEqual(page.evaluate(SNAPSHOT_JS), before_bad, "corrupt package must not change data")

            # Skema tidak dikenal: ditolak dengan pesan, data tidak berubah
            alien = tmp / "skema-lain.zip"
            with zipfile.ZipFile(pkg) as src, zipfile.ZipFile(alien, "w", zipfile.ZIP_STORED) as dst:
                for info in src.infolist():
                    data = src.read(info.filename)
                    if info.filename == "project.json":
                        data = data.replace(b"orebit-geoatlas-field-v1", b"orebit-geoatlas-field-v0")
                    dst.writestr(info.filename, data)
            page.locator("#wpImportFile").set_input_files(str(alien))
            page.wait_for_function("document.getElementById('toast').textContent.includes('tidak dikenali')")
            self.assertEqual(page.evaluate(SNAPSHOT_JS), before_bad)

            self.assertEqual(dialogs, [], f"unexpected dialogs: {dialogs}")
            self.assertEqual(errors, [], f"Unexpected pageerrors: {errors}")
            browser.close()

    def test_field_package_conflicts(self) -> None:
        """Revisi WP-30 (H1/T1): edit keterangan/foto menaikkan updatedAt dan ikut ekspor; paket lama dengan isi berbeda
        menjadi konflik yang harus dikonfirmasi (dan konfirmasi ditolak tidak mengubah apa pun); lintasan berbeda meminta konfirmasi."""
        import json
        import tempfile
        import zipfile

        tmp = Path(tempfile.mkdtemp(prefix="geoatlas-conflict-"))
        photo = tmp / "foto.png"
        write_png(photo, 800, 600, (200, 60, 20))

        with sync_playwright() as p:
            browser = p.chromium.launch()
            context = browser.new_context(viewport={"width": 1366, "height": 768}, locale="id-ID", accept_downloads=True)
            route_external_hermetic(context, self.base_url)
            page = context.new_page()
            errors: list[str] = []
            dialogs: list[str] = []
            policy = {"accept": False}
            page.on("pageerror", lambda err: errors.append(str(err)))

            def on_dialog(dlg) -> None:
                if "Hapus semua" in dlg.message:
                    dlg.accept()
                    return
                dialogs.append(dlg.message)
                if policy["accept"]:
                    dlg.accept()
                else:
                    dlg.dismiss()

            page.on("dialog", on_dialog)

            def export(name: str) -> Path:
                page.locator("#tabField").click()
                with page.expect_download() as dl:
                    page.locator("#wpExportPkg").click()
                out = tmp / name
                dl.value.save_as(str(out))
                return out

            def package_updated_at(path: Path) -> dict[str, str]:
                project = json.loads(zipfile.ZipFile(path).read("project.json"))
                return {w["name"]: w["updatedAt"] for w in project["waypoints"]}

            def import_file(path: Path, expect_dialogs: int, marker: str) -> None:
                """Penanda selesai = toast yang memuat `marker`. Toast dikosongkan dulu agar tidak terbaca dari langkah sebelumnya.
                Dialog dicatat saat konfirmasi muncul (sebelum toast), jadi jumlahnya dicek setelah toast."""
                page.evaluate("document.getElementById('toast').textContent = ''")
                page.locator("#wpImportFile").set_input_files(str(path))
                page.wait_for_function(f"document.getElementById('toast').textContent.includes({json.dumps(marker)})")
                self.assertEqual(len(dialogs), expect_dialogs, f"dialogs after toast {marker!r}: {dialogs}")

            page.goto(self.app_url + "#map=9/-0.95/119.9", wait_until="domcontentloaded")
            page.wait_for_selector("#regionBar .region-chip", state="attached")
            add_wp(page, 800, 400, "S-1", kind="structure", strike="30", dip="45", photos=[photo])
            add_wp(page, 600, 300, "O-2", note="Awal")
            page.evaluate("localStorage.setItem('geoatlas.session.v1', JSON.stringify({transect:[{lng:119.8,lat:-0.9},{lng:119.9,lat:-0.95}]}))")
            page.goto(self.app_url, wait_until="domcontentloaded")
            page.wait_for_selector("#regionBar .region-chip", state="attached")
            page.wait_for_function("document.getElementById('toast').textContent.includes('dipulihkan')")  # lintasan sudah dipulihkan

            pkg_a = export("a.zip")  # paket lama

            # Edit keterangan O-2 dan keterangan foto S-1 (tanpa mengubah teks waypoint lain)
            page.locator("#tabField").click()
            page.locator("#wpList .wp-item", has_text="O-2").click()
            page.locator("#wpPanel").wait_for(state="visible")
            page.locator("#wpNote").fill("Diubah")
            page.locator("#wpSave").click()
            page.locator("#wpPanel").wait_for(state="hidden")
            page.locator("#tabField").click()
            page.locator("#wpList .wp-item", has_text="S-1").click()
            page.locator("#wpPanel").wait_for(state="visible")
            page.wait_for_function("document.querySelectorAll('#wpPhotoGrid li.wp-photo').length === 1")
            caption = page.locator('#wpPhotoGrid li.wp-photo input[data-k="caption"]').first
            caption.fill("Keterangan baru")
            caption.press("Tab")
            page.wait_for_timeout(300)
            page.locator("#wpSave").click()
            page.locator("#wpPanel").wait_for(state="hidden")

            pkg_b = export("b.zip")  # paket setelah edit
            old = package_updated_at(pkg_a)
            new = package_updated_at(pkg_b)
            self.assertGreater(new["O-2"], old["O-2"], "editing a note must raise updatedAt")
            self.assertGreater(new["S-1"], old["S-1"], "editing a photo caption must raise updatedAt")

            # Paket lama (isi berbeda, updatedAt lebih tua) = konflik. Konfirmasi ditolak: tidak ada yang berubah.
            before = page.evaluate(SNAPSHOT_JS)
            import_file(pkg_a, expect_dialogs=1, marker="dibatalkan")
            self.assertIn("berbeda", dialogs[-1])
            self.assertIn("akan dihapus", dialogs[-1], "confirmation must say local photos not in the file are deleted")
            self.assertEqual(page.evaluate(SNAPSHOT_JS), before, "declined confirmation must not apply anything")

            # Paket yang sama dengan isi lokal: dilewati tanpa konfirmasi
            policy["accept"] = True
            import_file(pkg_b, expect_dialogs=1, marker="0 ditambah")
            self.assertEqual(page.evaluate(SNAPSHOT_JS), before)

            # Lintasan berbeda meminta konfirmasi (waypoint tidak berubah)
            project_zip = zipfile.ZipFile(pkg_b)
            pkg_c = tmp / "c.zip"
            with zipfile.ZipFile(pkg_c, "w", zipfile.ZIP_STORED) as dst:
                for info in project_zip.infolist():
                    data = project_zip.read(info.filename)
                    if info.filename == "project.json":
                        project = json.loads(data)
                        project["transect"] = [{"lng": 120.0, "lat": -1.0}]
                        data = json.dumps(project).encode("utf-8")
                    dst.writestr(info.filename, data)
            policy["accept"] = False
            before_tr = page.evaluate(SNAPSHOT_JS)
            import_file(pkg_c, expect_dialogs=2, marker="dibatalkan")
            self.assertIn("Lintasan", dialogs[-1])
            self.assertEqual(page.evaluate(SNAPSHOT_JS), before_tr, "declined transect confirmation must keep the transect")
            policy["accept"] = True
            import_file(pkg_c, expect_dialogs=3, marker="Impor selesai")
            self.assertEqual(page.evaluate(SNAPSHOT_JS)["transect"], [{"lng": 120.0, "lat": -1.0}])

            self.assertEqual(errors, [], f"Unexpected pageerrors: {errors}")
            browser.close()

    def test_landing_page_and_legacy_redirects(self) -> None:
        with sync_playwright() as p:
            browser = p.chromium.launch()
            for vp in ({"width": 375, "height": 812}, {"width": 1366, "height": 768}):
                page = browser.new_context(viewport=vp, locale="id-ID").new_page()
                errors: list[str] = []
                page.on("pageerror", lambda err: errors.append(str(err)))
                page.goto(self.base_url, wait_until="domcontentloaded")
                self.assertIn("Peta geologi Indonesia", page.locator("h1").inner_text())
                self.assertEqual(page.locator('a.btn.primary[href="/app/"]').count() >= 2, True)
                self.assertEqual(page.locator('video source[src="/media/geoatlas-howto.mp4"]').count(), 1)
                self.assertGreaterEqual(page.locator('a[href^="https://github.com/ghoziankarami/orebit-geoatlas"]').count(), 1)
                # Canonical Orebit MCP guide lives at orebit.id/mcp (no duplicate copy-paste box on GeoAtlas landing)
                self.assertGreaterEqual(page.locator('a[href="https://orebit.id/mcp"]').count(), 2)
                self.assertEqual(page.locator("#mcpCode").count(), 0)
                scroll_w = page.evaluate("document.documentElement.scrollWidth")
                self.assertLessEqual(scroll_w, vp["width"], f"landing overflows at {vp}: {scroll_w}")
                compare = page.locator(".sulawesi input")
                compare.press("Home")
                self.assertEqual(page.locator(".map-play").get_attribute("aria-pressed"), "false")
                self.assertEqual(page.locator(".sulawesi").evaluate("e => e.style.getPropertyValue('--split')"), "0%")
                compare.press("End")
                self.assertEqual(compare.input_value(), "100")
                if not page.locator("#langBtn").is_visible():
                    page.locator(".ob-burger").click()
                page.locator("#langBtn").click()
                self.assertIn("from desktop GIS to the field", page.locator("h1").inner_text())
                self.assertEqual(errors, [], f"landing pageerrors: {errors}")
                page.context.close()
            # Old shared links and the installed app icon land on the map, keeping the view
            page = browser.new_page()
            page.goto(self.base_url + "#map=9/-0.95/119.9", wait_until="domcontentloaded")
            page.wait_for_url(re.compile(r"/app/#map=9/-0\.95/119\.9$"), wait_until="commit")
            page.goto(self.base_url + "?source=pwa", wait_until="domcontentloaded")
            page.wait_for_url(re.compile(r"/app/\?source=pwa"), wait_until="commit")
            page.wait_for_selector("#searchInput")
            browser.close()

    def test_mobile_bottom_sheet_3_snap_and_no_overflow(self) -> None:
        with sync_playwright() as p:
            browser = p.chromium.launch()
            context = browser.new_context(viewport={"width": 375, "height": 812}, locale="id-ID")
            page = context.new_page()
            errors: list[str] = []
            page.on("pageerror", lambda err: errors.append(str(err)))

            page.goto(self.app_url, wait_until="domcontentloaded")
            page.wait_for_selector("#searchInput")

            # Peek state must keep search unclipped inside #panel
            panel_box = page.locator("#panel").bounding_box()
            search_box = page.locator("#searchInput").bounding_box()
            assert panel_box and search_box
            self.assertEqual(page.locator("#panel").get_attribute("data-snap"), "peek")
            self.assertGreaterEqual(search_box["height"], 44, f"search below touch target: {search_box}")
            self.assertLessEqual(
                search_box["y"] + search_box["height"],
                panel_box["y"] + panel_box["height"] + 1,
                f"search clipped at bottom in peek: {search_box} vs {panel_box}",
            )

            # Peek = handle + search only (map-app pattern); region chips live in half/full
            self.assertFalse(page.locator("#regionBar").is_visible(), "regionBar should be hidden in peek")
            self.assertFalse(page.locator("#zoomIn").is_visible(), "zoom buttons hidden on mobile (pinch)")
            fab = page.locator("#locateBtn").bounding_box()
            assert fab
            self.assertGreaterEqual(fab["width"], 48, f"GPS FAB below 48px touch target: {fab}")
            self.assertLessEqual(fab["y"] + fab["height"], panel_box["y"], f"GPS FAB overlaps sheet: {fab}")

            # Handle tap cycles peek -> half -> full -> peek
            page.locator("#sheetHandle").click()
            self.assertEqual(page.locator("#panel").get_attribute("data-snap"), "half")
            page.locator("#regionMenu > summary").click()
            reg_half = page.locator("#regionBar").bounding_box()
            assert reg_half
            self.assertGreaterEqual(reg_half["height"], 30, f"regionBar squashed in half: {reg_half}")

            page.locator("#sheetHandle").click()
            self.assertEqual(page.locator("#panel").get_attribute("data-snap"), "full")
            page.locator("#sheetHandle").click()
            self.assertEqual(page.locator("#panel").get_attribute("data-snap"), "peek")

            # Transect draw mode: compact bar only, panel opens after "View section"
            page.wait_for_function("document.getElementById('panel').getBoundingClientRect().height < 160")
            page.locator("#transectBtn").click()
            self.assertTrue(page.locator("#drawBar").is_visible())
            self.assertTrue(page.locator("#drawGps").is_visible(), "GPS point button must be visible while drawing")
            self.assertTrue(page.locator("#transectPanel").is_hidden())
            page.mouse.click(120, 200)
            page.mouse.click(260, 330)
            page.locator("#drawDone").click()
            page.locator("#transectPanel").wait_for(state="visible")
            self.assertTrue(page.locator("#drawBar").is_hidden())
            self.assertIn("km", page.locator("#transectPanel").inner_text())
            page.locator("#transectClose").click()

            # Open detail on mobile and verify zero overlap with .map-foot
            page.locator("#searchInput").fill("TRJkg")
            page.wait_for_selector("#searchResults .search-item")
            page.locator("#searchResults .search-item").first.click()
            detail = page.locator("#detail")
            detail.wait_for(state="visible")
            m_detail = detail.bounding_box()
            m_foot = page.locator(".map-foot").bounding_box()
            assert m_detail
            # Footer (koordinat/GPS) disembunyikan selama detail terbuka; bila tampil, tidak boleh bertumpuk.
            self.assertTrue(
                m_foot is None or not boxes_overlap(m_detail, m_foot),
                f"Mobile detail overlaps map-foot: {m_detail} vs {m_foot}",
            )

            # Check no horizontal overflow
            scroll_w = page.evaluate("document.documentElement.scrollWidth")
            self.assertLessEqual(scroll_w, 375, f"Horizontal overflow on mobile: {scroll_w}")

            self.assertEqual(errors, [], f"Unexpected mobile pageerrors: {errors}")
            browser.close()

    def test_new_user_journey_desktop_and_pixel7_id_en(self) -> None:
        """TEST-05: Pengguna baru (Desktop 1366x768 + Pixel 7 412x839, ID & EN):
        landing -> Buka peta/Open map -> cari 'Klabat' -> klik hasil -> detail tampil tanpa console.error/pageerror."""
        pixel7_ua = (
            "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) "
            "Chrome/126.0.0.0 Mobile Safari/537.36"
        )
        cases = [
            ("desktop-id", {"width": 1366, "height": 768}, "id-ID", None, "Buka peta", "Trias"),
            ("desktop-en", {"width": 1366, "height": 768}, "en-US", None, "Open map", "Triassic"),
            ("pixel7-id", {"width": 412, "height": 839}, "id-ID", pixel7_ua, "Buka peta", "Trias"),
            ("pixel7-en", {"width": 412, "height": 839}, "en-US", pixel7_ua, "Open map", "Triassic"),
        ]
        with sync_playwright() as p:
            browser = p.chromium.launch()
            for label, vp, locale, ua, cta_text, expected_age in cases:
                with self.subTest(case=label):
                    ctx_args = {"viewport": vp, "locale": locale}
                    if ua:
                        ctx_args["user_agent"] = ua
                    context = browser.new_context(**ctx_args)
                    route_external_hermetic(context, self.base_url)
                    page = context.new_page()
                    page_errors, console_errors = attach_error_guards(page)

                    page.goto(self.base_url, wait_until="domcontentloaded")
                    cta = page.locator("header a.ob-cta[href='/app/']")
                    self.assertIn(cta_text, cta.inner_text())
                    cta.click()

                    page.wait_for_url(re.compile(r"/app/$"), wait_until="domcontentloaded")
                    page.wait_for_selector("#regionBar .region-chip", state="attached")
                    page.locator("#searchInput").fill("Klabat")
                    page.wait_for_selector("#searchResults .search-item")
                    page.locator("#searchResults .search-item").first.click()

                    detail = page.locator("#detail")
                    detail.wait_for(state="visible")
                    text = detail.inner_text()
                    self.assertIn("Granit Klabat", text)
                    self.assertIn(expected_age, text)

                    if vp["width"] >= 1000:
                        box_detail = detail.bounding_box()
                        box_ctrls = page.locator("#mapControls").bounding_box()
                        assert box_detail and box_ctrls
                        self.assertFalse(boxes_overlap(box_detail, box_ctrls))
                    else:
                        scroll_w = page.evaluate("document.documentElement.scrollWidth")
                        self.assertLessEqual(scroll_w, vp["width"], f"overflow at {label}: {scroll_w}")

                    self.assertEqual(page_errors, [], f"{label} pageerrors: {page_errors}")
                    self.assertEqual(console_errors, [], f"{label} console.errors: {console_errors}")
                    context.close()
            browser.close()

    def test_pixel7_photo_field_package_round_trip(self) -> None:
        """TEST-05: Perjalanan lapangan di Pixel 7 (412x839, EN): waypoint + 2 foto -> Paket Lapangan .zip -> Hapus semua -> impor -> identik."""
        import shutil
        import tempfile
        import zipfile

        tmp = Path(tempfile.mkdtemp(prefix="geoatlas-pixel7-pkg-"))
        p1 = tmp / "outcrop-1.png"
        p2 = tmp / "outcrop-2.png"
        write_png(p1, 1200, 900, (190, 95, 30))
        write_png(p2, 640, 480, (40, 120, 180))
        pixel7_ua = (
            "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) "
            "Chrome/126.0.0.0 Mobile Safari/537.36"
        )

        try:
            with sync_playwright() as p:
                browser = p.chromium.launch()
                context = browser.new_context(
                    viewport={"width": 412, "height": 839},
                    user_agent=pixel7_ua,
                    locale="en-US",
                    accept_downloads=True,
                )
                route_external_hermetic(context, self.base_url)
                page = context.new_page()
                page_errors, console_errors = attach_error_guards(page)

                def on_dialog(dlg) -> None:
                    dlg.accept()

                page.on("dialog", on_dialog)
                page.goto(self.app_url + "#map=9/-0.95/119.9", wait_until="domcontentloaded")
                page.wait_for_selector("#searchInput")
                add_wp(page, 200, 260, "PX-1", kind="structure", strike="045", dip="35", note="Pixel 7 outcrop", photos=[p1, p2])

                # Buka sheet penuh (peek -> half -> full) agar kontrol Paket Lapangan terlihat
                page.locator("#sheetHandle").click()
                page.locator("#sheetHandle").click()
                self.assertEqual(page.locator("#panel").get_attribute("data-snap"), "full")
                self.assertEqual(page.locator("#wpCount").inner_text(), "1")
                snap1 = page.evaluate(SNAPSHOT_JS)
                self.assertEqual(len(snap1["photos"]), 2)

                page.locator("#tabField").click()
                with page.expect_download() as dl:
                    page.locator("#wpExportPkg").click()
                pkg = tmp / "pixel7-pkg.zip"
                dl.value.save_as(str(pkg))
                with zipfile.ZipFile(pkg) as zf:
                    photo_files = [n for n in zf.namelist() if n.startswith("photos/")]
                    self.assertEqual(len(photo_files), 2)

                page.locator("#tabField").click()
                page.locator("#wpClearAll").click()
                page.wait_for_function("document.getElementById('wpCount').textContent === '0'")
                page.goto(self.app_url, wait_until="domcontentloaded")
                page.wait_for_selector("#searchInput")
                self.assertEqual(page.evaluate(SNAPSHOT_JS)["photos"], [])

                page.locator("#sheetHandle").click()
                page.locator("#sheetHandle").click()
                page.locator("#wpImportFile").set_input_files(str(pkg))
                page.wait_for_function("document.getElementById('wpCount').textContent === '1'")
                snap2 = page.evaluate(SNAPSHOT_JS)
                self.assertEqual(snap2["wps"], snap1["wps"])
                self.assertEqual(snap2["photos"], snap1["photos"])

                scroll_w = page.evaluate("document.documentElement.scrollWidth")
                self.assertLessEqual(scroll_w, 412)
                self.assertEqual(page_errors, [], f"Pixel 7 pageerrors: {page_errors}")
                self.assertEqual(console_errors, [], f"Pixel 7 console.errors: {console_errors}")
                browser.close()
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

    def test_mobile_install_ux_375_en(self) -> None:
        """TEST-05: UX pemasangan iOS Safari, LinkedIn in-app, dan mode standalone pada viewport 375x812 (EN)."""
        ios_ua = (
            "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 "
            "(KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1"
        )
        linkedin_ua = (
            "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 "
            "(KHTML, like Gecko) Mobile/15E148 LinkedInApp"
        )
        standalone_script = """
        (() => {
          const real = window.matchMedia.bind(window);
          window.matchMedia = (q) => q.includes("display-mode: standalone")
            ? { matches: true, media: q, onchange: null, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent() { return false; } }
            : real(q);
        })();
        """
        with sync_playwright() as p:
            browser = p.chromium.launch()
            # 1. iPhone Safari (EN, 375x812)
            ctx_ios = browser.new_context(viewport={"width": 375, "height": 812}, user_agent=ios_ua, locale="en-US")
            route_external_hermetic(ctx_ios, self.base_url)
            page = ctx_ios.new_page()
            perr, cerr = attach_error_guards(page)
            page.goto(self.app_url, wait_until="load")
            page.wait_for_selector("#installChip:not([hidden])", state="visible")
            page.locator("#installChip").click()
            self.assertTrue(page.locator("#installSheet").is_visible())
            steps_text = page.locator("#installSteps").inner_text()
            self.assertIn("Share", steps_text)
            self.assertIn("Add to Home Screen", steps_text)
            self.assertEqual(perr, [])
            self.assertEqual(cerr, [])
            ctx_ios.close()

            # 2. LinkedIn in-app browser (EN, 375x812)
            ctx_li = browser.new_context(viewport={"width": 375, "height": 812}, user_agent=linkedin_ua, locale="en-US")
            route_external_hermetic(ctx_li, self.base_url)
            page = ctx_li.new_page()
            perr, cerr = attach_error_guards(page)
            page.goto(self.app_url, wait_until="load")
            page.wait_for_selector("#inAppBanner", state="visible")
            self.assertIn("Chrome/Safari", page.locator("#inAppText").inner_text())
            self.assertTrue(page.locator("#inAppCopy").is_visible())
            self.assertFalse(page.locator("#installChip").is_visible())
            self.assertEqual(perr, [])
            self.assertEqual(cerr, [])
            ctx_li.close()

            # 3. Standalone hides both chip & banner
            for ua in (ios_ua, linkedin_ua):
                ctx_st = browser.new_context(viewport={"width": 375, "height": 812}, user_agent=ua, locale="en-US")
                route_external_hermetic(ctx_st, self.base_url)
                ctx_st.add_init_script(standalone_script)
                page = ctx_st.new_page()
                perr, cerr = attach_error_guards(page)
                page.goto(self.app_url, wait_until="load")
                page.wait_for_timeout(200)
                self.assertFalse(page.locator("#installChip").is_visible())
                self.assertFalse(page.locator("#inAppBanner").is_visible())
                self.assertEqual(perr, [])
                self.assertEqual(cerr, [])
                ctx_st.close()
            browser.close()

    def test_my_layers_and_overlays_survive_reload(self) -> None:
        """Layer impor dan overlay ESDM: terlihat di daftar, bertahan setelah reload, bisa disembunyikan dan dihapus."""
        geojson = {
            "type": "FeatureCollection",
            "features": [{
                "type": "Feature",
                "properties": {"BLOK": "Blok Uji"},
                "geometry": {"type": "Polygon", "coordinates": [[[107.5, -7.0], [107.7, -7.0], [107.7, -6.8], [107.5, -6.8], [107.5, -7.0]]]},
            }],
        }
        with sync_playwright() as p:
            browser = p.chromium.launch()
            for size in ({"width": 1366, "height": 768}, {"width": 375, "height": 812}):
                with self.subTest(viewport=size):
                    context = browser.new_context(viewport=size, locale="id-ID")
                    route_external_hermetic(context, self.base_url)
                    page = context.new_page()
                    perr, _ = attach_error_guards(page)
                    page.on("dialog", lambda d: d.accept())
                    page.goto(self.app_url, wait_until="domcontentloaded")
                    page.wait_for_selector("#regionBar .region-chip", state="attached")

                    page.locator("#shpFileInput").set_input_files(
                        {"name": "blok.geojson", "mimeType": "application/json", "buffer": json.dumps(geojson).encode()}
                    )
                    page.locator("#toolsSummary").click()
                    row = page.locator("#shpLayerList .my-layer")
                    row.wait_for(state="visible")
                    self.assertIn("blok.geojson", row.inner_text())
                    page.locator('#esdmLayerList [data-esdm-group="izin"] > summary').click()
                    page.locator('#esdmLayerList input[data-esdm="ppkh"]').check()
                    slider = page.locator('#esdmLayerList input[data-esdm-op="ppkh"]')
                    slider.fill("40")
                    slider.dispatch_event("change")
                    self.assertEqual(page.locator("#overlayBadge").inner_text().strip(), "2")

                    page.reload(wait_until="domcontentloaded")
                    page.locator("#toolsSummary").click()
                    row.wait_for(state="visible")
                    self.assertIn("blok.geojson", row.inner_text())
                    self.assertTrue(page.locator("#shpAccount").get_attribute("href").endswith("/akun/#proyek"))
                    with page.expect_download() as backup:
                        page.locator("#shpBackup").click()
                    with zipfile.ZipFile(backup.value.path()) as archive:
                        saved = json.loads(archive.read("1-blok.geojson"))
                        self.assertEqual(saved["features"][0]["properties"]["BLOK"], "Blok Uji")
                    self.assertTrue(page.locator('#esdmLayerList input[data-esdm="ppkh"]').is_checked())
                    self.assertEqual(slider.input_value(), "40")
                    self.assertEqual(page.locator("#overlayBadge").inner_text().strip(), "2")

                    row.locator('input[data-act="toggle"]').uncheck()
                    self.assertEqual(page.locator("#overlayBadge").inner_text().strip(), "1")
                    row.locator('[data-act="delete"]').click()
                    self.assertEqual(row.count(), 0)
                    # Transaksi hapus harus selesai di IndexedDB sebelum halaman dimuat ulang
                    page.wait_for_function(
                        """() => new Promise((res) => {
                          const q = indexedDB.open("geoatlas-layers");
                          q.onsuccess = () => {
                            const c = q.result.transaction("layers").objectStore("layers").count();
                            c.onsuccess = () => { q.result.close(); res(c.result === 0); };
                          };
                        })""",
                        timeout=5000,
                    )

                    page.reload(wait_until="domcontentloaded")
                    page.locator("#toolsSummary").click()
                    page.locator("#shpLayerList .opacity-hint").wait_for(state="visible")
                    self.assertEqual(row.count(), 0, "layer yang dihapus tidak boleh kembali")
                    self.assertEqual(perr, [])
                    context.close()
            browser.close()

    def test_corrupt_storage_and_blocked_indexeddb(self) -> None:
        """TEST-05: localStorage rusak & IndexedDB diblokir tidak menjatuhkan aplikasi; pencarian & waypoint dasar tetap jalan."""
        with sync_playwright() as p:
            browser = p.chromium.launch()
            context = browser.new_context(viewport={"width": 1366, "height": 768}, locale="id-ID")
            route_external_hermetic(context, self.base_url)
            context.add_init_script(
                """
                localStorage.setItem('geoatlas.waypoints.v1', '{rusak-json');
                localStorage.setItem('geoatlas.session.v1', 'not-json');
                localStorage.setItem('geoatlas.offline.v1', '[bad');
                localStorage.setItem('geoatlas.ui.v1', '{bad');
                localStorage.setItem('geoatlas.backup.v1', 'bad');
                localStorage.setItem('geoatlas.lang', 'invalid');
                Object.defineProperty(window, 'indexedDB', {
                  configurable: true,
                  get() { throw new DOMException('Blocked by policy', 'SecurityError'); },
                });
                """
            )
            page = context.new_page()
            perr, cerr = attach_error_guards(page)

            page.goto(self.app_url, wait_until="domcontentloaded")
            page.wait_for_selector("#regionBar .region-chip", state="attached")
            self.assertEqual(page.locator("#regionBar .region-chip").count(), 9)

            page.locator("#searchInput").fill("Klabat")
            page.wait_for_selector("#searchResults .search-item")
            page.locator("#searchResults .search-item").first.click()
            page.locator("#detail").wait_for(state="visible")
            self.assertIn("Granit Klabat", page.locator("#detail").inner_text())
            page.keyboard.press("Escape")

            # Menambah waypoint tanpa foto tetap berhasil meski IndexedDB diblokir
            add_wp(page, 800, 400, "No-IDB-1", note="Aman tanpa IndexedDB")
            self.assertEqual(page.locator("#wpCount").inner_text(), "1")

            self.assertEqual(perr, [], f"Unexpected pageerrors with corrupt storage: {perr}")
            self.assertEqual(cerr, [], f"Unexpected console.errors with corrupt storage: {cerr}")
            browser.close()

    def test_ai_chat_drawer_zero_overlap_and_tool_loop(self) -> None:
        """AI Chat: tanpa centang consent, tersimpan otomatis setelah reload/preset switch, bebas tabrakan desktop 1366x768 & mobile 375x812."""
        received: list[dict] = []
        auth_headers: list[str] = []

        class MockOpenAIHandler(http.server.BaseHTTPRequestHandler):
            def log_message(self, *_args):
                return

            def _cors(self):
                self.send_header("Access-Control-Allow-Origin", "*")
                self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization")
                self.send_header("Access-Control-Allow-Methods", "POST, OPTIONS")

            def do_OPTIONS(self):
                self.send_response(204)
                self._cors()
                self.end_headers()

            def do_POST(self):
                length = int(self.headers.get("Content-Length", "0"))
                body = json.loads(self.rfile.read(length).decode("utf-8"))
                auth_headers.append(self.headers.get("Authorization", ""))
                received.append(body)
                if len(received) == 1:
                    resp = {
                        "choices": [{
                            "message": {
                                "role": "assistant",
                                "content": None,
                                "tool_calls": [{
                                    "id": "call_1",
                                    "type": "function",
                                    "function": {
                                        "name": "units_search",
                                        "arguments": json.dumps({"query": "Klabat", "limit": 3}),
                                    },
                                }],
                            }
                        }]
                    }
                else:
                    resp = {
                        "choices": [{
                            "message": {
                                "role": "assistant",
                                "content": "**Granit Klabat** (`TRJkg`) berumur Trias Akhir–Jura Awal di wilayah `babel`.",
                            }
                        }]
                    }
                raw = json.dumps(resp).encode("utf-8")
                self.send_response(200)
                self._cors()
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)

        mock_srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), MockOpenAIHandler)
        mock_port = mock_srv.server_address[1]
        mock_thread = threading.Thread(target=mock_srv.serve_forever, daemon=True)
        mock_thread.start()
        try:
            with sync_playwright() as p:
                browser = p.chromium.launch()
                # 1. Desktop 1366x768: zero overlap, zero consent checkbox, tool loop & persistence across reload
                context = browser.new_context(viewport={"width": 1366, "height": 768}, locale="id-ID")
                route_external_hermetic(context, self.base_url)
                context.route(f"http://127.0.0.1:{mock_port}/**", lambda route: route.continue_())
                page = context.new_page()
                perr, cerr = attach_error_guards(page)

                page.goto(self.app_url, wait_until="domcontentloaded")
                page.wait_for_selector("#aiChatBtn")
                self.assertEqual(len(received), 0, "Zero network calls before user sends a message")

                page.locator("#aiChatBtn").click()
                page.locator("#aiChatPanel").wait_for(state="visible")
                self.assertEqual(page.locator("#aiChatConsent").count(), 0, "Confusing consent checkbox must not exist")

                # Verifikasi Zero Overlap di desktop 1366x768
                chat_box = page.locator("#aiChatPanel").bounding_box()
                ctrls_box = page.locator("#mapControls").bounding_box()
                panel_box = page.locator("#panel").bounding_box()
                foot_box = page.locator(".map-foot").bounding_box()
                assert chat_box and ctrls_box and panel_box and foot_box
                self.assertFalse(boxes_overlap(chat_box, ctrls_box), f"AI chat overlaps mapControls: {chat_box} vs {ctrls_box}")
                self.assertFalse(boxes_overlap(chat_box, panel_box), f"AI chat overlaps left panel: {chat_box} vs {panel_box}")
                self.assertFalse(boxes_overlap(chat_box, foot_box), f"AI chat overlaps map-foot: {chat_box} vs {foot_box}")

                self.assertGreater(page.locator("#aiChatBtn").bounding_box()["x"], 1366 / 2)
                self.assertFalse(page.locator("#aiChatEndpoint").is_visible())
                page.locator(".ai-chat-advanced summary").click()
                # OpenRouter tanpa API key TIDAK boleh dianggap Terhubung
                page.locator('.ai-chat-preset-btn[data-preset="openrouter"]').click()
                self.assertTrue(page.locator("#aiChatSend").is_disabled(), "OpenRouter without API key must stay disabled")

                # Isi kunci API OpenRouter -> langsung Terhubung & tersimpan, lalu uji pindah preset & kembali ke OpenRouter
                page.locator("#aiChatApiKey").fill("sk-or-v1-persisted-key")
                self.assertFalse(page.locator("#aiChatSend").is_disabled())
                page.locator('.ai-chat-preset-btn[data-preset="ollama"]').click()
                self.assertEqual(page.locator("#aiChatApiKey").input_value(), "")
                page.locator('.ai-chat-preset-btn[data-preset="openrouter"]').click()
                self.assertEqual(page.locator("#aiChatApiKey").input_value(), "sk-or-v1-persisted-key")

                # Arahkan ke mock server + kunci tersimpan, reload halaman, pastikan tetap Terhubung & pengaturan otomatis tertutup
                page.locator("#aiChatEndpoint").fill(f"http://127.0.0.1:{mock_port}/v1/chat/completions")
                self.assertEqual(page.locator("#aiChatApiKey").input_value(), "")
                page.locator("#aiChatApiKey").fill("sk-or-v1-persisted-key")
                page.locator("#aiChatModel").fill("mock-geo-model")
                page.reload(wait_until="domcontentloaded")
                page.wait_for_selector("#aiChatBtn.is-active")
                page.locator("#aiChatBtn").click()
                page.locator("#aiChatPanel").wait_for(state="visible")
                self.assertFalse(page.locator("#aiChatPanel details.ai-chat-config").evaluate("d => d.open"))
                self.assertFalse(page.locator("#aiChatSend").is_disabled())

                # Kirim pertanyaan langsung tanpa centang apa pun & verifikasi 2-turn tool loop + Bearer header
                page.locator(".ai-chat-chip-btn").first.click()
                self.assertTrue(page.locator("#aiChatPrompt").input_value())
                self.assertEqual(received, [])
                page.locator("#aiChatPrompt").fill("Cari Granit Klabat")
                page.locator("#aiChatSend").click()
                page.wait_for_selector('.ai-chat-msg[data-chat-role="tool-result"]')
                page.wait_for_selector('.ai-chat-msg[data-chat-role="model"] strong')
                self.assertEqual(len(received), 2, "Expected 2 turns: tool call + final model response")
                self.assertEqual(auth_headers[0], "Bearer sk-or-v1-persisted-key")
                self.assertIn("Granit Klabat", page.locator("#aiChatMessages").inner_text())
                self.assertIn("units.search", page.locator('.ai-chat-msg[data-chat-role="tool-result"]').inner_text())
                self.assertEqual(perr, [], f"Unexpected desktop pageerrors: {perr}")
                self.assertEqual(cerr, [], f"Unexpected desktop console.errors: {cerr}")
                context.close()

                # 2. Mobile 375x812: tombol #aiChatMobileBtn di peek, header & input 100% utuh di layar, kontrol belakang tersembunyi
                m_ctx = browser.new_context(viewport={"width": 375, "height": 812}, locale="id-ID")
                route_external_hermetic(m_ctx, self.base_url)
                m_page = m_ctx.new_page()
                m_perr, m_cerr = attach_error_guards(m_page)
                m_page.goto(self.app_url, wait_until="domcontentloaded")
                m_page.wait_for_selector("#aiChatMobileBtn", state="visible")
                # 1-tap mode chip di peek: Umur <-> Litologi
                self.assertEqual(m_page.locator("#mobileModeChip").inner_text(), "Umur")
                m_page.locator("#mobileModeChip").click()
                self.assertEqual(m_page.locator("#mobileModeChip").inner_text(), "Litologi")
                m_page.locator("#mobileModeChip").click()
                self.assertEqual(m_page.locator("#mobileModeChip").inner_text(), "Umur")

                m_page.locator("#aiChatMobileBtn").click()
                m_page.locator("#aiChatPanel").wait_for(state="visible")

                head_box = m_page.locator("#aiChatPanel .ai-chat-head").bounding_box()
                close_box = m_page.locator("#aiChatClose").bounding_box()
                form_box = m_page.locator("#aiChatPanel .ai-chat-form").bounding_box()
                assert head_box and close_box and form_box
                self.assertGreaterEqual(head_box["y"], 0, f"Mobile AI Chat header clipped at top: {head_box}")
                self.assertGreaterEqual(close_box["width"], 40, f"Mobile close button too small: {close_box}")
                self.assertLessEqual(form_box["y"] + form_box["height"], 812, f"Mobile compose bar clipped at bottom: {form_box}")
                self.assertFalse(m_page.locator("#mapControls").is_visible(), "mapControls must hide behind mobile AI Chat")
                self.assertFalse(m_page.locator(".map-foot").is_visible(), "map-foot must hide behind mobile AI Chat")
                self.assertLessEqual(m_page.evaluate("document.documentElement.scrollWidth"), 375)

                for width, height in [(320, 568), (740, 360), (844, 390), (375, 812)]:
                    m_page.set_viewport_size({"width": width, "height": height})
                    send = m_page.locator("#aiChatSend").bounding_box()
                    messages = m_page.locator("#aiChatMessages").bounding_box()
                    assert send and messages
                    self.assertLessEqual(send["y"] + send["height"], height)
                    self.assertLessEqual(send["x"] + send["width"], width)
                    self.assertGreater(messages["height"], 40)

                # Minimize AI Chat di mobile -> bar mengecil (<60px), kontrol peta & FAB kembali terlihat tanpa overlap!
                m_page.locator("#aiChatMin").click()
                min_box = m_page.locator("#aiChatPanel").bounding_box()
                fab_box = m_page.locator("#locateBtn").bounding_box()
                assert min_box and fab_box
                self.assertLessEqual(min_box["height"], 60, f"Minimized AI Chat too tall: {min_box}")
                self.assertTrue(m_page.locator("#toolsSummary").is_visible(), "mapControls must reappear when AI Chat is minimized")
                self.assertFalse(boxes_overlap(min_box, fab_box), f"Minimized AI Chat overlaps FAB: {min_box} vs {fab_box}")
                m_page.locator("#aiChatMin").click()
                self.assertFalse(m_page.locator("#mapControls").is_visible())

                m_page.locator("#aiChatClose").click()
                m_page.locator("#aiChatPanel").wait_for(state="hidden")
                self.assertTrue(m_page.locator("#toolsSummary").is_visible(), "mapControls restored after closing AI Chat")
                self.assertEqual(m_perr, [], f"Unexpected mobile pageerrors: {m_perr}")
                self.assertEqual(m_cerr, [], f"Unexpected mobile console.errors: {m_cerr}")
                m_ctx.close()
                browser.close()
        finally:
            mock_srv.shutdown()
            mock_srv.server_close()

    def test_playstore_field_mode_isolated(self) -> None:
        """Play Store Field Mode (?mode=field): 4-tab field nav, quick-capture, zero overlap, desktop /app/ untouched."""
        with sync_playwright() as p:
            browser = p.chromium.launch()
            # 1. Standard desktop /app/ MUST NOT enable field mode
            d_ctx = browser.new_context(viewport={"width": 1366, "height": 768}, locale="id-ID")
            route_external_hermetic(d_ctx, self.base_url)
            d_page = d_ctx.new_page()
            d_perr, d_cerr = attach_error_guards(d_page)
            d_page.goto(self.app_url, wait_until="domcontentloaded")
            d_page.wait_for_selector("#panel", state="visible")
            self.assertFalse(d_page.evaluate("document.documentElement.classList.contains('is-field-mode')"))
            self.assertEqual(d_page.locator("#fieldNav").count(), 0)
            self.assertEqual(d_perr, [])
            self.assertEqual(d_cerr, [])
            d_ctx.close()

            # 2. Mobile 390x844 with ?mode=field: 4-tab nav active, #panel hidden, quick-capture creates waypoint
            m_ctx = browser.new_context(viewport={"width": 390, "height": 844}, locale="id-ID")
            route_external_hermetic(m_ctx, self.base_url)
            m_page = m_ctx.new_page()
            m_perr, m_cerr = attach_error_guards(m_page)
            m_page.goto(self.app_url + "?mode=field", wait_until="domcontentloaded")
            m_page.wait_for_selector("#fieldNav", state="visible")
            self.assertTrue(m_page.evaluate("document.documentElement.classList.contains('is-field-mode')"))
            self.assertFalse(m_page.locator("#panel").is_visible(), "Standard bottom sheet must hide in field mode")

            nav_box = m_page.locator("#fieldNav").bounding_box()
            foot_box = m_page.locator(".map-foot").bounding_box()
            loc_box = m_page.locator("#locateBtn").bounding_box()
            assert nav_box and foot_box and loc_box
            self.assertFalse(boxes_overlap(nav_box, foot_box), f"fieldNav overlaps map-foot: {nav_box} vs {foot_box}")
            self.assertFalse(boxes_overlap(nav_box, loc_box), f"fieldNav overlaps locateBtn: {nav_box} vs {loc_box}")
            self.assertLessEqual(m_page.evaluate("document.documentElement.scrollWidth"), 390)

            # Open + Catat sheet and tap Singkapan -> creates waypoint and opens #wpPanel without overlapping #fieldNav
            m_page.locator('#fieldNav button[data-ftab="capture"]').click()
            m_page.wait_for_selector("#fieldSheet", state="visible")
            sheet_box = m_page.locator("#fieldSheet").bounding_box()
            assert sheet_box
            self.assertFalse(boxes_overlap(nav_box, sheet_box), f"fieldSheet overlaps fieldNav: {sheet_box} vs {nav_box}")
            m_page.locator('#fieldSheet button[data-cap="outcrop"]').click()
            m_page.wait_for_selector("#wpPanel", state="visible")
            wp_box = m_page.locator("#wpPanel").bounding_box()
            assert wp_box
            self.assertFalse(boxes_overlap(nav_box, wp_box), f"wpPanel overlaps fieldNav: {wp_box} vs {nav_box}")
            m_page.locator("#wpSave").click()
            m_page.locator("#wpPanel").wait_for(state="hidden")

            # Data sheet shows the recorded waypoint; Offline sheet opens cleanly
            m_page.locator('#fieldNav button[data-ftab="data"]').click()
            m_page.wait_for_selector(".field-wp-list li", state="visible")
            self.assertEqual(m_page.locator(".field-wp-list li").count(), 1)
            m_page.locator('#fieldNav button[data-ftab="offline"]').click()
            m_page.wait_for_selector("#fieldSaveOfflineBtn", state="visible")

            self.assertEqual(m_perr, [], f"Unexpected field-mode pageerrors: {m_perr}")
            self.assertEqual(m_cerr, [], f"Unexpected field-mode console.errors: {m_cerr}")
            m_ctx.close()
            browser.close()

    def test_wp16_shp_zip_crs_cpg_roundtrip(self) -> None:
        """Real binary SHP ZIP (.shp/.shx/.dbf/.prj/.cpg) preserves UTM->WGS84 CRS & Windows-1252 text across export/reimport."""
        import io
        import struct

        # Point geometry: UTM Zone 48S (Easting 790000, Northing 9230000 -> ~107.624E, -6.959S, West Java)
        rec_content = struct.pack("<i2d", 1, 790000.0, 9230000.0)
        shp_len_words = (100 + 8 + len(rec_content)) // 2
        shp = (
            struct.pack(">7i", 9994, 0, 0, 0, 0, 0, shp_len_words)
            + struct.pack("<2i8d", 1000, 1, 790000.0, 9230000.0, 790000.0, 9230000.0, 0.0, 0.0, 0.0, 0.0)
            + struct.pack(">2i", 1, len(rec_content) // 2)
            + rec_content
        )
        shx = (
            struct.pack(">7i", 9994, 0, 0, 0, 0, 0, (100 + 8) // 2)
            + struct.pack("<2i8d", 1000, 1, 790000.0, 9230000.0, 790000.0, 9230000.0, 0.0, 0.0, 0.0, 0.0)
            + struct.pack(">2i", 50, len(rec_content) // 2)
        )
        val_bytes = "Gamping — Café".encode("cp1252").ljust(24, b" ")
        dbf_hdr = struct.pack("<4BIHH20x", 3, 26, 12, 30, 1, 65, 25)
        dbf_field = b"NAMA".ljust(11, b"\x00") + b"C" + b"\x00" * 4 + bytes([24, 0]) + b"\x00" * 14
        dbf = dbf_hdr + dbf_field + b"\x0d" + b" " + val_bytes + b"\x1a"
        prj = (
            'PROJCS["WGS_1984_UTM_Zone_48S",GEOGCS["GCS_WGS_1984",'
            'DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],'
            'PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]],'
            'PROJECTION["Transverse_Mercator"],PARAMETER["False_Easting",500000.0],'
            'PARAMETER["False_Northing",10000000.0],PARAMETER["Central_Meridian",105.0],'
            'PARAMETER["Scale_Factor",0.9996],PARAMETER["Latitude_Of_Origin",0.0],UNIT["Meter",1.0]]'
        )
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
            zf.writestr("sampel.shp", shp)
            zf.writestr("sampel.shx", shx)
            zf.writestr("sampel.dbf", dbf)
            zf.writestr("sampel.prj", prj)
            zf.writestr("sampel.cpg", "Windows-1252")
        zip_bytes = buf.getvalue()

        with sync_playwright() as pw:
            browser = pw.chromium.launch(headless=True)
            ctx = browser.new_context(viewport={"width": 1280, "height": 800}, locale="id-ID")
            route_external_hermetic(ctx, self.base_url)
            page = ctx.new_page()
            perr, _ = attach_error_guards(page)
            page.on("dialog", lambda d: d.accept())
            page.goto(self.app_url, wait_until="domcontentloaded")
            page.wait_for_selector("#regionBar .region-chip", state="attached")
            page.locator("#shpFileInput").set_input_files(
                {"name": "sampel_utm48s.zip", "mimeType": "application/zip", "buffer": zip_bytes}
            )
            page.locator("#toolsSummary").click()
            row = page.locator("#shpLayerList .my-layer")
            row.wait_for(state="visible")
            self.assertIn("sampel_utm48s.shp", row.inner_text())
            self.assertIn(".cpg", page.locator("#shpFileInput").get_attribute("accept") or "")
            with page.expect_download() as dl:
                page.locator("#shpBackup").click()
            exported_zip = dl.value.path().read_bytes()
            with zipfile.ZipFile(io.BytesIO(exported_zip)) as zf:
                gj = json.loads(zf.read("1-sampel_utm48s.geojson").decode("utf-8"))
            feat = gj["features"][0]
            lng, lat = feat["geometry"]["coordinates"]
            self.assertTrue(107.4 < lng < 107.9 and -7.2 < lat < -6.7, (lng, lat))
            self.assertEqual(feat["properties"]["NAMA"], "Gamping — Café")
            # Clear & re-import exported GeoJSON archive
            row.locator('[data-act="delete"]').click()
            page.wait_for_function("document.querySelectorAll('#shpLayerList .my-layer').length === 0")
            page.locator("#shpFileInput").set_input_files(
                {"name": "geoatlas.zip", "mimeType": "application/zip", "buffer": exported_zip}
            )
            row.wait_for(state="visible")
            row.locator('[data-act="delete"]').click()
            page.wait_for_function("document.querySelectorAll('#shpLayerList .my-layer').length === 0")

            # Verify additional .cpg labels: ANSI 1252, 88591, 1251
            for slug, cpg_label, text_val, enc in (
                ("ansi1252", "ANSI 1252", "Gamping — Café", "cp1252"),
                ("c88591", "88591", "Zona Café", "latin-1"),
                ("c1251", "1251", "Порода", "cp1251"),
            ):
                vb = text_val.encode(enc).ljust(24, b" ")
                dbf_v = dbf_hdr + dbf_field + b"\x0d" + b" " + vb + b"\x1a"
                zbuf = io.BytesIO()
                with zipfile.ZipFile(zbuf, "w", zipfile.ZIP_DEFLATED) as zf:
                    zf.writestr(f"{slug}.shp", shp)
                    zf.writestr(f"{slug}.shx", shx)
                    zf.writestr(f"{slug}.dbf", dbf_v)
                    zf.writestr(f"{slug}.prj", prj)
                    zf.writestr(f"{slug}.cpg", cpg_label)
                page.locator("#shpFileInput").set_input_files(
                    {"name": f"{slug}.zip", "mimeType": "application/zip", "buffer": zbuf.getvalue()}
                )
                row.wait_for(state="visible")
                self.assertIn(f"{slug}.shp", row.inner_text())
                with page.expect_download() as dl2:
                    page.locator("#shpBackup").click()
                with zipfile.ZipFile(io.BytesIO(dl2.value.path().read_bytes())) as zf:
                    gj2 = json.loads(zf.read(f"1-{slug}.geojson").decode("utf-8"))
                self.assertEqual(gj2["features"][0]["properties"]["NAMA"], text_val, (cpg_label, gj2))
                row.locator('[data-act="delete"]').click()
                page.wait_for_function("document.querySelectorAll('#shpLayerList .my-layer').length === 0")

            self.assertEqual(perr, [])
            ctx.close()
            browser.close()


if __name__ == "__main__":
    unittest.main(verbosity=2)
