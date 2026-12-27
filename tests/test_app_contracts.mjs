// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Orebit (Ghozian Islam Karami)
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { crc32 as zlibCrc32 } from "node:zlib";
import { tmpdir } from "node:os";
import { resolve, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..");
const require = createRequire(import.meta.url);
const ts = require(resolve(ROOT, "app/node_modules/typescript/lib/typescript.js"));

// Minimal browser globals for pure-function imports in Node
if (!globalThis.navigator) globalThis.navigator = { language: "id-ID" };
globalThis.location = { hash: "" };
globalThis.document = { documentElement: { lang: "id" } };
globalThis.importMetaEnv = {};
// Marker MapLibre minimal (dibaca saat modul gps dimuat)
globalThis.maplibregl = { Marker: class { setLngLat() { return this; } addTo() { return this; } remove() { return this; } } };
// Stub localStorage/history untuk modul session (Node tidak punya Web Storage)
if (!globalThis.localStorage) {
  const store = new Map();
  globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
}
if (!globalThis.history) globalThis.history = { replaceState: () => {} };

// GEOATLAS_COMPILE_DIR: simpan hasil kompilasi di folder tetap (dipakai coverage.sh) dan jangan dihapus
const keepDir = Boolean(process.env.GEOATLAS_COMPILE_DIR);
const tempDir = keepDir ? resolve(ROOT, process.env.GEOATLAS_COMPILE_DIR) : mkdtempSync(join(tmpdir(), "geoatlas-contracts-"));
if (keepDir) mkdirSync(tempDir, { recursive: true });
const modulesToCompile = ["config", "i18n", "timescale", "lithology", "layers", "state", "coords", "search", "detail", "transect", "section_model", "section_geology", "shp_import", "gps", "idb", "photos", "waypoints", "zip", "field_package", "install", "session", "offline", "commands", "chat_panel", "esdm_overlays", "field_mode"];

for (const name of modulesToCompile) {
  let src = readFileSync(resolve(ROOT, `app/src/${name}.ts`), "utf-8");
  src = src.replace(/import\.meta\.env/g, "globalThis.importMetaEnv");
  src = src.replace(/import maplibregl from "maplibre-gl";/, "const maplibregl = globalThis.maplibregl ?? {};");
  src = src.replace(/import \{ FetchSource, PMTiles \} from "pmtiles";/, "const FetchSource = class {}; const PMTiles = class {};");
  src = src.replace(/import \{ PMTiles \} from "pmtiles";/, "const PMTiles = class {};");
  src = src.replace(/import \{ VectorTile, type VectorTileFeature \} from "@mapbox\/vector-tile";/, "const VectorTile = class {};");
  src = src.replace(/import Pbf from "pbf";/, "const Pbf = class {};");
  src = src.replace(/from\s+"\.\/([^"]+)"/g, 'from "./$1.mjs"');
  const out = ts.transpileModule(src, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  writeFileSync(join(tempDir, `${name}.mjs`), out, "utf-8");
}

try {
  // Helper DOM & peta palsu (Node tanpa browser): dipakai bagian 9, 17 (detail, GPS, waypoint, pencarian, impor SHP)
  const elStore = new Map();
  const docLs = {};
  const mkEl = (id) => {
    const ls = {};
    return {
      id, innerHTML: "", textContent: "", value: "", hidden: true, disabled: false, checked: false, validity: { badInput: false },
      scrollTop: 0, scrollLeft: 0, style: {}, dataset: {}, title: "", href: "", src: "", className: "", files: null,
      classList: { add() {}, remove() {}, toggle() { return false; }, contains() { return false; } },
      children: [], setAttribute() {}, getAttribute() { return null; }, removeAttribute() {}, toggleAttribute() {},
      append(...n) { this.children.push(...n); }, contains() { return false; }, scrollIntoView() {},
      addEventListener(t, f) { (ls[t] ??= []).push(f); }, removeEventListener() {}, dispatchEvent() { return true; },
      querySelector() { return null; }, querySelectorAll() { return []; }, appendChild(c) { return c; },
      remove() {}, focus() {}, blur() {}, click() {}, select() {}, insertAdjacentHTML() {},
      getBoundingClientRect() { return { left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0 }; },
      __ls: ls,
    };
  };
  const $ = (id) => { if (!elStore.has(id)) elStore.set(id, mkEl(id)); return elStore.get(id); };
  const fakeDocument = () => ({
    documentElement: { lang: "id", style: {} }, body: mkEl("body"),
    getElementById: $, createElement: (tag) => mkEl(tag),
    querySelector: () => null, querySelectorAll: () => [],
    addEventListener(t, f) { (docLs[t] ??= []).push(f); }, removeEventListener() {},
  });
  const mkMap = (layers = [], feats = [], rendered = []) => {
    const calls = [];
    const src = { setData: (...a) => calls.push(["setData", ...a]) };
    const container = $("mapContainer");
    const ret = {
      getLayer: (id) => (layers.includes(id) ? { id } : undefined),
      getSource: () => src,
      getZoom: () => 5,
      getStyle: () => ({ layers: [] }),
      isStyleLoaded: () => true,
      style: { _loaded: true },
      getCanvas: () => ({ clientWidth: 800, clientHeight: 600, style: {} }),
      getCenter: () => ({ lng: 106.8, lat: -6.2 }),
      getContainer: () => container,
      project: () => ({ x: 400, y: 300 }),
      queryRenderedFeatures: () => rendered,
      querySourceFeatures: () => feats,
    };
    const handlers = {};
    return new Proxy({}, {
      get: (_t, k) => {
        if (k === "calls") return calls;
        if (k === "handlers") return handlers;
        if (k === "on") return (ev, fn) => { (handlers[ev] ??= []).push(fn); };
        if (k in ret) return ret[k];
        if (typeof k !== "string") return undefined;
        return (...a) => { calls.push([k, ...a]); return undefined; };
      },
    });
  };

  // 1. Test UTM Coordinate Conversion across Indonesian archipelago
  const { toUtm } = await import(join(tempDir, "coords.mjs"));
  const aceh = toUtm(5.5483, 95.3238);
  assert.equal(aceh.zone, 46);
  assert.equal(aceh.hemisphere, "N");
  assert.equal(aceh.band, "N");

  const jkt = toUtm(-6.2088, 106.8456);
  assert.equal(jkt.zone, 48);
  assert.equal(jkt.hemisphere, "S");
  assert.equal(jkt.band, "M");
  assert.ok(jkt.easting > 690000 && jkt.easting < 720000);
  assert.ok(jkt.northing > 9300000 && jkt.northing < 9330000);

  const jyp = toUtm(-2.5337, 140.7181);
  assert.equal(jyp.zone, 54);
  assert.equal(jyp.hemisphere, "S");

  // 2. Test i18n ID vs EN 100% key parity & non-empty values
  const { dict } = await import(join(tempDir, "i18n.mjs"));
  const idKeys = Object.keys(dict.id).sort();
  const enKeys = Object.keys(dict.en).sort();
  assert.deepEqual(idKeys, enKeys, "i18n ID and EN keys must match 100%");
  for (const k of idKeys) {
    assert.ok(String(dict.id[k]).trim().length > 0, `Empty ID translation for ${k}`);
    assert.ok(String(dict.en[k]).trim().length > 0, `Empty EN translation for ${k}`);
  }

  // 3. Test actual searchNationalIndex() from app/src/search.ts across all 8 regions
  const { searchNationalIndex } = await import(join(tempDir, "search.mjs"));
  const indexRaw = JSON.parse(readFileSync(resolve(ROOT, "app/public/data/indonesia-units-index.json"), "utf-8"));
  const units = indexRaw.units;
  assert.ok(units.length >= 550);

  assert.equal(searchNationalIndex(units, "a").length, 0, "Queries < 2 chars must return []");
  const klabat = searchNationalIndex(units, "TRJkg", 5);
  assert.equal(klabat[0]?.unit_id, "TRJKG", "Exact symbol match must rank first");
  assert.ok(searchNationalIndex(units, "Muara Enim").length >= 1);
  assert.ok(searchNationalIndex(units, "Merapi").some((u) => u.region === "jawa"));
  assert.ok(searchNationalIndex(units, "Tonasa").some((u) => u.region === "sulawesi"));
  assert.ok(searchNationalIndex(units, "Grasberg").some((u) => u.region === "papua"));
  assert.ok(searchNationalIndex(units, "Balikpapan").some((u) => u.region === "kalimantan"));
  assert.ok(searchNationalIndex(units, "Halmahera").some((u) => u.region === "maluku"));
  assert.ok(searchNationalIndex(units, "Rinjani").some((u) => u.region === "balinusra"));

  // 4. Test actual transect math from app/src/transect.ts
  const { haversineKm, bearingDeg, computeTransectStats, samplePointsAlongLine } = await import(join(tempDir, "transect.mjs"));
  const a = { lat: -6.2, lng: 106.8 };
  const b = { lat: -6.9, lng: 107.6 };
  const km = haversineKm(a, b);
  assert.ok(km > 110 && km < 125, `Expected ~118 km, got ${km}`);
  const az = bearingDeg(a, b);
  assert.ok(az > 125 && az < 145, `Expected SE azimuth ~131 deg, got ${az}`);
  const stats = computeTransectStats([a, b]);
  assert.equal(stats.totalKm, km);
  assert.equal(stats.azimuthDeg, az);
  const samples = samplePointsAlongLine([a, b], 10);
  assert.equal(samples.length, 10);

  // 5. Test actual state URL hash roundtrip from app/src/state.ts
  const { readState, serializeState } = await import(join(tempDir, "state.mjs"));
  const initial = {
    mode: "lith",
    ageMin: 2.58,
    ageMax: 66,
    lithFilter: "volcanic",
    confFilter: "curated",
    basemap: "dark",
    region: "jawa",
    lines: false,
    lang: "en",
    topo: true,
    view3d: true,
    geologyOpacity: 60,
  };
  const hash = serializeState(initial, "#map=5/-7.2/110.4");
  const parsed = readState(hash);
  assert.equal(parsed.mode, "lith");
  assert.equal(parsed.ageMin, 2.58);
  assert.equal(parsed.ageMax, 66);
  assert.equal(parsed.lithFilter, "volcanic");
  assert.equal(parsed.confFilter, "curated");
  assert.equal(parsed.basemap, "dark");
  assert.equal(parsed.region, "jawa");
  assert.equal(parsed.lines, false);
  assert.equal(parsed.lang, "en");
  assert.equal(parsed.topo, true);
  assert.equal(parsed.view3d, true);
  assert.equal(parsed.geologyOpacity, 60);
  // Basemap satelit & opasitas 0 (geologi disembunyikan) bertahan di URL
  const sat = readState(serializeState({ ...initial, basemap: "satellite", geologyOpacity: 0 }, "#map=5/-7.2/110.4"));
  assert.equal(sat.basemap, "satellite");
  assert.equal(sat.geologyOpacity, 0);

  // 6. Lingkar akurasi GPS: radius meter -> derajat, tertutup, simetris
  const { accuracyRing } = await import(join(tempDir, "gps.mjs"));
  const ring = accuracyRing(119.87, -0.9, 100, 32);
  assert.equal(ring.length, 33);
  assert.deepEqual(ring[0], ring[32]);
  const dLatM = (ring[8][1] - -0.9) * 111320;
  assert.ok(Math.abs(dLatM - 100) < 0.5, `accuracy ring radius off: ${dLatM}`);

  // 7. Waypoint: penomoran berlanjut, GPX 1.1 valid & ter-escape, CSV ber-header
  const { nextName, toGpx, toCsv } = await import(join(tempDir, "waypoints.mjs"));
  const wps = [
    { id: "a", name: "WP-002", note: 'Singkapan <andesit> & "kekar"', lat: -0.9, lng: 119.87, elevM: 42.4, accM: 8.6, unit: "Formasi Pakuli", symbol: "Qp", time: "2026-11-22T06:00:00.000Z" },
    { id: "b", name: "Sampel A", note: "", lat: -0.91, lng: 119.88, elevM: null, accM: null, unit: "", symbol: "", time: "2026-11-22T06:05:00.000Z" },
  ];
  assert.equal(nextName(wps), "WP-003");
  assert.equal(nextName([]), "WP-001");
  const gpx = toGpx(wps);
  assert.ok(gpx.includes('<gpx version="1.1"') && gpx.includes('xmlns="http://www.topografix.com/GPX/1/1"'));
  assert.ok(gpx.includes('<wpt lat="-0.9000000" lon="119.8700000"><ele>42.4</ele>'));
  assert.ok(gpx.includes("&lt;andesit&gt; &amp; &quot;kekar&quot;"), "GPX must escape XML");
  assert.equal((gpx.match(/<wpt /g) || []).length, 2);
  const csv = toCsv(wps).trim().split("\n");
  assert.equal(csv[0], "name,kind,structure,strike,dip,lat,lon,elev_m,accuracy_m,unit,symbol,note,time");
  assert.equal(csv.length, 3);
  assert.ok(csv[1].includes('"Singkapan <andesit> & ""kekar"""'), "CSV must double quotes");
  const { attitudeText, hasAttitude, kindOf } = await import(join(tempDir, "waypoints.mjs"));
  const st = { ...wps[0], kind: "structure", structType: "bedding", strike: 30, dip: 45 };
  assert.equal(kindOf(wps[0]), "outcrop", "legacy waypoints default to outcrop");
  assert.equal(hasAttitude(st), true);
  assert.equal(attitudeText(st), "030/45");
  assert.equal(hasAttitude({ ...st, kind: "sample" }), false);

  // 7b. Validasi strike/dip (ditolak, bukan dipotong) dan arah foto
  const { parseAttitude, parseAzimuth } = await import(join(tempDir, "waypoints.mjs"));
  assert.deepEqual(parseAttitude("30", "45"), { ok: true, strike: 30, dip: 45 });
  assert.deepEqual(parseAttitude("-30", ""), { ok: false, field: "strike", key: "wpStrikeErr" }, "strike below 0 must be rejected, not wrapped");
  assert.deepEqual(parseAttitude("400", "45"), { ok: false, field: "strike", key: "wpStrikeErr" }, "strike above 360 must be rejected");
  assert.deepEqual(parseAttitude("360", "45"), { ok: true, strike: 0, dip: 45 }, "360 is accepted and stored as 0");
  assert.deepEqual(parseAttitude("0", ""), { ok: true, strike: 0, dip: null });
  assert.deepEqual(parseAttitude("", "90"), { ok: true, strike: null, dip: 90 });
  assert.deepEqual(parseAttitude("30", "120"), { ok: false, field: "dip", key: "wpDipErr" }, "dip above 90 must be rejected");
  assert.deepEqual(parseAttitude("30", "-1"), { ok: false, field: "dip", key: "wpDipErr" });
  assert.deepEqual(parseAttitude("abc", "45"), { ok: false, field: "strike", key: "wpStrikeErr" });
  assert.deepEqual(parseAzimuth(""), { ok: true, value: null });
  assert.deepEqual(parseAzimuth("360"), { ok: true, value: 360 });
  assert.equal(parseAzimuth("361").ok, false);

  // 7c. Foto: ukuran sisi terpanjang <= 1600 px tanpa memperbesar; berkas non-gambar dan > 25 MB ditolak
  const { fitSize, photoFileError, PHOTO_MAX_SRC_BYTES } = await import(join(tempDir, "photos.mjs"));
  assert.deepEqual(fitSize(4000, 3000), { w: 1600, h: 1200 });
  assert.deepEqual(fitSize(3000, 4000), { w: 1200, h: 1600 });
  assert.deepEqual(fitSize(800, 600), { w: 800, h: 600 }, "small images are not upscaled");
  assert.equal(photoFileError({ type: "image/jpeg", size: 1000 }), null);
  assert.equal(photoFileError({ type: "application/pdf", size: 1000 }), "wpPhotoNotImage");
  assert.equal(photoFileError({ type: "image/png", size: PHOTO_MAX_SRC_BYTES + 1 }), "wpPhotoTooLarge");
  assert.ok(toCsv([st]).split("\n")[1].startsWith('"WP-002",structure,bedding,30,45,'));
  assert.ok(toGpx([st]).includes("<type>structure</type>") && toGpx([st]).includes("bedding 030/45"));

  {
  // 8. Penampang: proyeksi waypoint ke garis, arah dip, dan prioritas ukuran lapangan
  const secW = await import(join(tempDir, "section_model.mjs"));
  const wline = [{ lng: 120, lat: 0 }, { lng: 120.01, lat: 0 }]; // ~1.11 km ke timur
  const wprj = secW.projectOntoLine(wline, { lng: 120.005, lat: 0.0009 }); // ~100 m utara, di tengah
  assert.ok(Math.abs(wprj.alongKm - wprj.totalKm / 2) < 0.002, `along ${wprj.alongKm}`);
  assert.ok(Math.abs(wprj.offsetM - 100) < 1, `offset ${wprj.offsetM}`);
  assert.equal(wprj.side, "L", "north of an eastward line is on the left");
  assert.equal(secW.projectOntoLine(wline, { lng: 120.005, lat: -0.0009 }).side, "R");
  // Strike 000 (dip ke timur) pada lintasan ke timur: miring ke A'; strike 180 (dip ke barat): ke A
  assert.equal(secW.dipTowardFromStrike(0, 90), "B");
  assert.equal(secW.dipTowardFromStrike(180, 90), "A");
  const mkS = (label, base, top, lith = "siliciclastic") => ({ elevM: 10, label, symbol: label, color: "#ccc", lithClass: lith, ageBaseMa: base, ageTopMa: top });
  const secSamples = [...Array(10)].map((_, i) => (i < 5 ? mkS("Muda", 5, 2.6) : mkS("Tua", 6, 5.2)));
  const fieldMeas = [{ frac: 0.47, strikeAz: 180, dipDeg: 30, target: "contact", name: "WP-007" }];
  const wm1 = secW.buildSectionModel(secSamples, [], 90, {}, fieldMeas, 0.05);
  assert.equal(wm1.boundaries.length, 1);
  assert.equal(wm1.boundaries[0].trueDipDeg, 30);
  assert.equal(wm1.boundaries[0].assumed, false);
  assert.equal(wm1.boundaries[0].source, "WP-007");
  assert.equal(wm1.boundaries[0].toward, "A");
  assert.ok(Math.abs(wm1.boundaries[0].apparentDipDeg - 30) < 0.01, "strike perpendicular to section: apparent = true dip");
  // Isian manual menang atas ukuran lapangan; ukuran di luar toleransi diabaikan
  const bid = wm1.boundaries[0].id;
  const wm2 = secW.buildSectionModel(secSamples, [], 90, { [bid]: { dipDeg: 70 } }, fieldMeas, 0.05);
  assert.equal(wm2.boundaries[0].trueDipDeg, 70);
  assert.equal(wm2.boundaries[0].source, undefined);
  const wm3 = secW.buildSectionModel(secSamples, [], 90, {}, [{ ...fieldMeas[0], frac: 0.9 }], 0.05);
  assert.equal(wm3.boundaries[0].assumed, true);
  // Ukuran sesar tidak dipakai untuk kontak biasa
  const wm4 = secW.buildSectionModel(secSamples, [], 90, {}, [{ ...fieldMeas[0], target: "fault" }], 0.05);
  assert.equal(wm4.boundaries[0].source, undefined);

  // 8. Impor SHP: reproyeksi UTM 48S ke WGS84 (known answer) dan deteksi .prj
  const shp = await import(join(tempDir, "shp_import.mjs"));
  const [lng0, lat0] = shp.utmToLngLat(500000, 10000000, 48, true);
  assert.ok(Math.abs(lng0 - 105) < 1e-6, `UTM 48S central meridian lng=${lng0}`);
  assert.ok(Math.abs(lat0) < 1e-6, `UTM 48S equator lat=${lat0}`);
  assert.equal(shp.detectPrjSpec('PROJCS["WGS_1984_UTM_Zone_48S"]', 50, false).mode, "utm");
  assert.equal(shp.detectPrjSpec('PROJCS["WGS_1984_UTM_Zone_48S"]', 50, false).zone, 48);
  assert.equal(shp.detectPrjSpec('PROJCS["WGS_1984_UTM_Zone_48S"]', 50, false).isSouth, true);
  assert.equal(shp.detectPrjSpec(null, 50, false).mode, "wgs84");
  }

  // 6. Geological section model: apparent dip, contact classification, projection to depth
  const secm = await import(join(tempDir, "section_model.mjs"));
  const near = (a, b, e = 0.05) => assert.ok(Math.abs(a - b) <= e, `${a} !~ ${b}`);
  near(secm.apparentDip(60, 90, 0), 60);                       // section perpendicular to strike: apparent = true
  near(secm.apparentDip(60, 45, 0), Math.atan(Math.tan(60 * Math.PI / 180) * Math.sin(45 * Math.PI / 180)) * 180 / Math.PI);
  assert.ok(secm.apparentDip(60, 0, 0) <= 1.01, "strike parallel to section -> ~0 apparent dip");
  assert.equal(secm.apparentDip(90, 10, 0), 90);
  const young = { lithClass: "siliciclastic", ageBaseMa: 5, ageTopMa: 2 };
  const oldU = { lithClass: "siliciclastic", ageBaseMa: 40, ageTopMa: 30 };
  assert.equal(secm.classifyContact(young, oldU, false).kind, "unconformity");   // 30 - 5 = 25 Ma hiatus
  assert.equal(secm.classifyContact(young, oldU, false).hiatusMa, 25);
  assert.equal(secm.classifyContact(young, { ...oldU, ageTopMa: 5 }, false).kind, "conformable");
  assert.equal(secm.classifyContact(young, oldU, true).kind, "fault");           // faults only when mapped
  assert.equal(secm.classifyContact({ ...young, lithClass: "plutonic_felsic" }, oldU, false).kind, "intrusive");
  const mk = (label, age) => ({ elevM: 100, label, symbol: label, color: "#ccc", lithClass: "siliciclastic", ageBaseMa: age, ageTopMa: age - 3 });
  const secSamples = [...Array(10).fill(0).map(() => mk("A", 10)), ...Array(10).fill(0).map(() => mk("B", 20))];
  const noFault = secm.buildSectionModel(secSamples, [], 90);
  assert.equal(noFault.boundaries.length, 1);
  assert.notEqual(noFault.boundaries[0].kind, "fault", "age jump alone must not create a fault");
  const withFault = secm.buildSectionModel(secSamples, [{ frac: 0.5, km: 5, type: "Sesar", strikeAz: 0 }], 90);
  assert.equal(withFault.boundaries[0].kind, "fault");
  assert.equal(withFault.boundaries[0].assumed, true);
  near(withFault.boundaries[0].apparentDipDeg, 60);
  const dipped = secm.buildSectionModel(secSamples, [], 90, { [noFault.boundaries[0].id]: { dipDeg: 45, toward: "B" } });
  assert.equal(dipped.boundaries[0].assumed, false);
  const geo = { padL: 0, plotW: 100, pxPerKm: 10, pxPerM: 0.01, yTop: 0, yFloor: 100, surfaceY: () => 0 };
  const lay = secm.layoutSection(dipped, geo, 10);
  const path = lay.boundaries[0].path;
  assert.ok(path[path.length - 1][0] > path[0][0], "dip toward B moves the contact to the right with depth");
  const vert = secm.layoutSection(noFault, geo, 10).boundaries[0].path;
  near(vert[vert.length - 1][0], vert[0][0], 0.01);                            // unknown dip = vertical

  // 9. Paket Lapangan: ZIP store + CRC32, pembaca bersama (CRC wajib cocok), parser pihak ketiga, gabung per id, skema ditolak
  const zipM = await import(join(tempDir, "zip.mjs"));
  const enc = (s) => new TextEncoder().encode(s);
  assert.equal(zipM.crc32(enc("123456789")), 0xcbf43926, "CRC32 check value");
  const { unzipEntries } = await import(join(tempDir, "shp_import.mjs"));
  const fpPhoto = Uint8Array.from({ length: 4096 }, (_, i) => (i * 37) & 0xff);
  const fpZip = zipM.buildZip([{ name: "a/ünï.txt", data: enc("halo") }, { name: "photos/WP-001_1.jpg", data: fpPhoto }], new Date(2026, 10, 23, 10, 30, 0));
  const fpEnts = await unzipEntries(fpZip.buffer);
  assert.equal(new TextDecoder().decode(fpEnts.get("a/ünï.txt")), "halo", "UTF-8 entry name round-trip");
  assert.deepEqual(new Uint8Array(fpEnts.get("photos/WP-001_1.jpg")), fpPhoto, "photo bytes identical after zip round-trip");
  const fpCorrupt = fpZip.slice();
  fpCorrupt[Buffer.from(fpZip).indexOf("halo")] ^= 0xff; // satu byte data rusak
  await assert.rejects(unzipEntries(fpCorrupt.buffer), /CRC mismatch/, "corrupt entry must be rejected, not read silently");

  const fp = await import(join(tempDir, "field_package.mjs"));
  const { mergeWaypoints, parseGpx, parseCsv, parseGeojson, readFieldFile, buildFieldPackage, FieldImportError, FIELD_SCHEMA } = fp;
  const fpBase = (id, time, extra = {}) => ({ id, name: `WP-${id}`, note: "", kind: "outcrop", lat: -0.9, lng: 119.87, elevM: null, accM: null, unit: "", symbol: "", time, ...extra });
  const fixture = (f) => readFileSync(resolve(ROOT, `tests/fixtures/${f}`), "utf-8");

  const gpxIn = parseGpx(fixture("garmin-style-waypoints.gpx"));
  assert.equal(gpxIn.length, 3, "GPX fixture: 3 wpt read");
  assert.equal(gpxIn[0].name, "GRM001");
  assert.equal(gpxIn[0].note, "Singkapan andesit & kekar", "GPX entities decoded");
  assert.equal(gpxIn[0].elevM, 42.5);
  assert.equal(gpxIn[1].name, "GRM002 - batu pasir", "GPX CDATA name");
  assert.equal(gpxIn[2].name, "", "unnamed wpt keeps empty name until merge");
  assert.equal(gpxIn[0].kind, "other", "third-party waypoints are kind other");
  const csvIn = parseCsv(fixture("avenza-style-points.csv"));
  assert.equal(csvIn.length, 2, "CSV fixture: row without coordinates skipped");
  assert.equal(csvIn[0].note, 'Batu gamping, "berlapis"', "CSV quoted field with escaped quotes");
  assert.throws(() => parseCsv("a,b\n1,2"), (e) => e instanceof FieldImportError && e.key === "wpImportErr", "CSV without lat/lon is rejected");
  const gjIn = parseGeojson(JSON.stringify({ type: "FeatureCollection", features: [{ type: "Feature", geometry: { type: "Point", coordinates: [119.86, -0.895] }, properties: { name: "G1" } }, { type: "Feature", geometry: { type: "LineString", coordinates: [[0, 0], [1, 1]] }, properties: {} }] }));
  assert.equal(gjIn.length, 1, "GeoJSON: only Point features");
  assert.equal(gjIn[0].name, "G1");

  // Gabung paket: id sama + time lebih baru menang; isi identik dilewati; id baru ditambahkan
  const fpLocal = [fpBase("a", "2026-11-22T06:00:00.000Z"), fpBase("b", "2026-11-22T06:00:00.000Z")];
  const fpInc = [fpBase("a", "2026-11-22T06:00:00.000Z"), fpBase("b", "2026-11-23T06:00:00.000Z", { note: "baru" }), fpBase("c", "2026-11-22T07:00:00.000Z")];
  const fpPlan = mergeWaypoints(fpLocal, fpInc, "package");
  assert.deepEqual([fpPlan.added, fpPlan.updated, fpPlan.skipped], [1, 1, 1]);
  assert.equal(fpPlan.next.length, 3);
  assert.equal(fpPlan.next.find((w) => w.id === "b").note, "baru");
  assert.deepEqual([...fpPlan.touched].sort(), ["b", "c"]);
  // Isi berbeda dengan id sama: konflik eksplisit (bukan diam-diam memilih salah satu); rencana tetap memuat versi lokal sampai dikonfirmasi
  const fpOlder = mergeWaypoints([fpBase("x", "2026-11-23T00:00:00.000Z", { note: "lokal" })], [fpBase("x", "2026-11-22T00:00:00.000Z", { note: "paket" })], "package");
  assert.deepEqual([fpOlder.updated, fpOlder.conflicts, fpOlder.skipped], [0, 1, 0], "older package version with different content is a conflict");
  assert.equal(fpOlder.replaced[0].note, "lokal", "the local version is kept in the plan until the user confirms");

  // H1: updatedAt menentukan urutan; edit lokal yang lebih baru tidak diam-diam tertimpa paket lama
  const h1Edited = fpBase("e", "2026-11-22T06:00:00.000Z", { note: "diedit", updatedAt: "2026-11-24T10:00:00.000Z" });
  const h1Old = fpBase("e", "2026-11-22T06:00:00.000Z", { note: "lama", updatedAt: "2026-11-22T06:00:00.000Z" });
  assert.deepEqual(mergeWaypoints([h1Edited], [h1Old], "package").conflicts, 1, "older export vs newer device edit is a conflict");
  assert.deepEqual([mergeWaypoints([h1Old], [h1Edited], "package").updated], [1], "newer package version by updatedAt is an update");
  assert.equal(mergeWaypoints([h1Edited], [{ ...h1Edited }], "package").skipped, 1, "identical content is skipped");
  const h1Back = await readFieldFile(new File([(await buildFieldPackage([h1Edited], [], "")).zip], "h1.zip"));
  assert.equal(h1Back.waypoints[0].updatedAt, h1Edited.updatedAt, "updatedAt survives export and import");

  // M4 & T1: dua titik tanpa nama di koordinat sama (keterangan berbeda) tetap dua; dedup hanya terhadap data lokal
  const fpTwin = (note) => fpBase("t" + note, "2026-11-22T06:00:00.000Z", { name: "", lat: -0.85, lng: 119.85, note });
  const twins = mergeWaypoints([], [fpTwin("A"), fpTwin("B")], "external");
  assert.equal(twins.added, 2, "two unnamed points at the same coordinates stay two");
  assert.equal(new Set(twins.next.map((w) => w.name)).size, 2, "each gets its own name");
  assert.equal(mergeWaypoints([], [fpTwin("A"), fpTwin("A")], "external").added, 2, "rows inside one file are not deduplicated against each other");
  const extLocal = mergeWaypoints([{ ...gpxIn[0] }], gpxIn, "external");
  assert.deepEqual([extLocal.added, extLocal.skipped], [2, 1], "point already present locally (name, coords, note, time) is skipped");
  // Impor ulang GPX dari aplikasi sendiri tidak menggandakan: <desc> berisi struktur, catatan, unit, dan akurasi sekaligus
  const ownWps = [
    fpBase("g1", "2026-11-22T06:00:00.000Z", { name: "S-1", kind: "structure", structType: "bedding", strike: 30, dip: 45, accM: 8.6, unit: "Formasi Pakuli", symbol: "Qp", note: "catatan", elevM: 42.4 }),
    fpBase("g2", "2026-11-22T06:05:00.000Z", { name: "", note: "tanpa nama", accM: 3, unit: "Formasi X", symbol: "Y" }),
    fpBase("g3", "2026-11-22T06:06:00.000Z", { name: "O-3", accM: 5, unit: "Formasi Z", note: "" }),
  ];
  const wpM = await import(join(tempDir, "waypoints.mjs"));
  const ownGpx = parseGpx(wpM.toGpx(ownWps));
  const ownRe = mergeWaypoints(ownWps, ownGpx, "external");
  assert.deepEqual([ownRe.added, ownRe.skipped], [0, 3], "re-importing our own GPX must not duplicate any point");
  assert.notEqual(ownGpx[0].note, ownWps[0].note, "sanity: GPX desc is combined, so it differs from the stored note");
  assert.ok(ownGpx[0].note.includes("030/45") && ownGpx[0].note.includes("Formasi Pakuli"), "sanity: desc carries structure and unit");

  // L3: ZIP menolak 65535 entri atau lebih (batas ZIP32 entri)
  const manyEntries = (n) => Array.from({ length: n }, (_, i) => ({ name: `f${i}`, data: new Uint8Array(0) }));
  assert.throws(() => zipM.buildZip(manyEntries(0xffff)), /too many/, "65535 entries rejected");
  assert.ok(zipM.buildZip(manyEntries(0xfffe)).length > 0, "65534 entries allowed");
  // Pihak ketiga: nama+koordinat sama dilewati; nama kosong diberi nomor berikutnya
  const fpExt = mergeWaypoints([fpBase("p", "t", { name: "WP-001" })], [fpBase("q", "t", { name: "WP-001" }), fpBase("r", "t", { name: "", lat: -0.8, lng: 119.9 })], "external");
  assert.deepEqual([fpExt.added, fpExt.skipped], [1, 1]);
  assert.equal(fpExt.next[1].name, "WP-002", "unnamed third-party point gets next number");
  const fpExt2 = mergeWaypoints(fpExt.next, [fpBase("s", "t", { name: "", lat: -0.8, lng: 119.9 })], "external");
  assert.deepEqual([fpExt2.added, fpExt2.skipped], [0, 1], "re-importing an unnamed point at the same coordinates does not duplicate it");

  // Skema tidak dikenal ditolak; paket yang foto atau acuannya rusak ditolak seluruhnya
  const pkgFile = (project, extra = []) => new File([zipM.buildZip([{ name: "project.json", data: enc(JSON.stringify(project)) }, ...extra])], "p.zip", { type: "application/zip" });
  await assert.rejects(readFieldFile(pkgFile({ schema: "orebit-geoatlas-field-v0", waypoints: [], photos: [], transect: [] })), (e) => e instanceof FieldImportError && e.key === "wpImportSchemaErr");
  const fpPhotoMeta = { id: "ph1", wpId: "w1", caption: "", azimuth: null, takenAt: "2026-11-22T06:00:00.000Z", w: 10, h: 10, bytes: 4096, file: "photos/WP-001_1.jpg" };
  const fpGood = {
    schema: FIELD_SCHEMA,
    app_version: "test",
    exported_at: "2026-11-23T00:00:00.000Z",
    view_hash: "",
    waypoints: [fpBase("w1", "2026-11-22T06:00:00.000Z", { kind: "structure", structType: "bedding", strike: 30, dip: 45, photos: ["ph1"] })],
    photos: [fpPhotoMeta],
    transect: [{ lng: 119.8, lat: -0.9 }],
  };
  const fpWithPhoto = [{ name: "photos/WP-001_1.jpg", data: fpPhoto }];
  // M1: akurasi ditolak bila non-finite atau negatif; elevasi menerima semua angka finite (termasuk negatif); tidak ada batas atas
  const m1 = await readFieldFile(pkgFile({ ...fpGood, waypoints: [{ ...fpGood.waypoints[0], accM: 150000, elevM: 12000 }] }, fpWithPhoto));
  assert.deepEqual([m1.waypoints[0].accM, m1.waypoints[0].elevM], [150000, 12000], "no upper bound on accM/elevM");
  await assert.rejects(readFieldFile(pkgFile({ ...fpGood, waypoints: [{ ...fpGood.waypoints[0], accM: -1 }] }, fpWithPhoto)), (e) => e.key === "wpImportErr", "negative accM rejected");
  const belowSea = await readFieldFile(pkgFile({ ...fpGood, waypoints: [{ ...fpGood.waypoints[0], elevM: -5 }] }, fpWithPhoto));
  assert.equal(belowSea.waypoints[0].elevM, -5, "elevation below sea level is valid and must import");
  await assert.rejects(readFieldFile(pkgFile({ ...fpGood, waypoints: [{ ...fpGood.waypoints[0], elevM: "12" }] }, fpWithPhoto)), (e) => e.key === "wpImportErr", "non-numeric elevM rejected");
  const fpRead = await readFieldFile(pkgFile(fpGood, fpWithPhoto));
  assert.equal(fpRead.kind, "package");
  assert.deepEqual(fpRead.waypoints[0], fpGood.waypoints[0], "package waypoint restored field by field");
  assert.equal(fpRead.photos.length, 1);
  assert.equal(fpRead.photos[0].meta.file, undefined, "file path is not kept in photo meta");
  await assert.rejects(readFieldFile(pkgFile(fpGood)), (e) => e.key === "wpImportErr", "missing photo file rejects the whole package");
  await assert.rejects(readFieldFile(pkgFile({ ...fpGood, photos: [{ ...fpPhotoMeta, wpId: "zz" }] }, fpWithPhoto)), (e) => e.key === "wpImportErr", "photo pointing to unknown waypoint rejects");
  await assert.rejects(readFieldFile(pkgFile({ ...fpGood, waypoints: [{ ...fpGood.waypoints[0], kind: "lava" }] }, fpWithPhoto)), (e) => e.key === "wpImportErr", "unknown waypoint kind rejects");
  await assert.rejects(readFieldFile(new File([enc("bukan zip")], "rusak.zip")), (e) => e.key === "wpImportErr", "corrupt zip gives message, not a crash");
  await assert.rejects(readFieldFile(new File([enc("x")], "lain.kml")), (e) => e.key === "wpImportFormatErr");

  // Round-trip ekspor -> impor tanpa foto: setiap field waypoint dan lintasan kembali identik
  const fpRt = [fpBase("s1", "2026-11-22T06:00:00.000Z", { kind: "structure", structType: "fault", strike: 0, dip: 90 }), fpBase("o2", "2026-11-22T06:01:00.000Z", { note: '<b>"q" & x</b> ]]>', elevM: 12.5, accM: 8 })];
  const fpBuilt = await buildFieldPackage(fpRt, [{ lng: 119.8, lat: -0.9 }], "#map=9/-0.9/119.8");
  assert.match(fpBuilt.filename, /^orebit-lapangan-\d{4}-\d{2}-\d{2}\.zip$/);
  const fpBack = await readFieldFile(new File([fpBuilt.zip], fpBuilt.filename));
  assert.deepEqual(fpBack.waypoints, fpRt, "round-trip waypoints identical");
  assert.deepEqual(fpBack.transect, [{ lng: 119.8, lat: -0.9 }], "round-trip transect identical");
  const fpEntsOut = await unzipEntries(fpBuilt.zip.buffer);
  const fpGeo = JSON.parse(new TextDecoder().decode(fpEntsOut.get("waypoints.geojson")));
  assert.equal(fpGeo.features.length, 2);
  assert.ok(fpGeo.features.every((f) => f.geometry.type === "Point"), "GeoJSON: 2 Point features");
  const fpGpxOut = parseGpx(new TextDecoder().decode(fpEntsOut.get("waypoints.gpx")));
  assert.equal(fpGpxOut.length, 2, "exported GPX parses back");
  const fpKmz = await unzipEntries(fpBuilt.kmz.buffer);
  assert.equal(new TextDecoder().decode(fpKmz.get("doc.kml")).split("<Placemark>").length - 1, 2, "KMZ: one Placemark per waypoint");

  // 10. PWA install context: pure UA + standalone classification (>= 8 UAs)
  const { detectInstallContext } = await import(join(tempDir, "install.mjs"));
  const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)";
  const ANDROID = "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36";
  const installCases = [
    [`${IPHONE} Version/17.5 Mobile/15E148 Safari/604.1`, false, "ios-safari"],
    [`${IPHONE} Version/17.5 Mobile/15E148 CriOS/126.0.6478.153 Safari/604.1`, false, "ios-other"],
    [`${IPHONE} Mobile/15E148 FxiOS/127.0 Safari/605.1.15`, false, "ios-other"],
    [`${IPHONE} Mobile/15E148 EdgiOS/126.0 Safari/604.1`, false, "ios-other"],
    [`${IPHONE} Mobile/15E148 LinkedInApp`, false, "in-app"],
    [`${IPHONE} Mobile/15E148 Line/14.0.0`, false, "in-app"],
    [`${ANDROID} [FBAN/MessengerForiOS;FBAV/450]`, false, "in-app"],
    [`${ANDROID.replace("Pixel 7)", "Pixel 7; wv)").replace("Chrome/126.0.0.0 Mobile Safari/537.36", "Version/4.0 Chrome/126.0.0.0 Mobile Safari/537.36")}`, false, "in-app"],
    [`${ANDROID} Instagram 320.0.0.33.109 Android`, false, "in-app"],
    [`${ANDROID} WhatsApp/2.24`, false, "in-app"],
    [ANDROID, false, "prompt"],
    ["Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36", false, "prompt"],
    ["Mozilla/5.0 (X11; Linux x86_64; rv:127.0) Gecko/20100101 Firefox/127.0", false, "unsupported"],
    ["Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15", false, "unsupported"],
    [`${IPHONE} Version/17.5 Mobile/15E148 Safari/604.1`, true, "installed"],
    [ANDROID, true, "installed"],
    [`${IPHONE} Mobile/15E148 LinkedInApp`, true, "installed"],
  ];
  assert.ok(installCases.length >= 8);
  for (const [ua, standalone, expected] of installCases) {
    assert.equal(detectInstallContext(ua, standalone), expected, `UA: ${ua}`);
  }

  // 9. Impor SHP/DBF/ZIP/GeoJSON lewat parseImportedFiles (byte dibangun di memori; KML butuh DOMParser, tidak diuji di Node)
  {
    const { deflateRawSync } = await import("node:zlib");
    const imp = await import(join(tempDir, "shp_import.mjs"));
    const toAb = (b) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
    const fileOf = (name, data) => ({
      name,
      arrayBuffer: async () => toAb(Buffer.from(data)),
      text: async () => Buffer.from(data).toString("utf-8"),
    });
    const shpOf = (shapeType, contents) => {
      const recs = contents.map((c, i) => {
        const h = Buffer.alloc(8);
        h.writeInt32BE(i + 1, 0);
        h.writeInt32BE(c.length / 2, 4);
        return Buffer.concat([h, c]);
      });
      const hdr = Buffer.alloc(100);
      hdr.writeInt32BE(9994, 0);
      hdr.writeInt32BE((100 + recs.reduce((n, r) => n + r.length, 0)) / 2, 24);
      hdr.writeInt32LE(1000, 28);
      hdr.writeInt32LE(shapeType, 32);
      return Buffer.concat([hdr, ...recs]);
    };
    const pointC = (x, y) => {
      const c = Buffer.alloc(20);
      c.writeInt32LE(1, 0);
      c.writeDoubleLE(x, 4);
      c.writeDoubleLE(y, 12);
      return c;
    };
    const nullC = Buffer.alloc(4); // shape type 0 = null
    const partsC = (type, parts, pts) => {
      const base = 44 + parts.length * 4;
      const c = Buffer.alloc(base + pts.length * 16);
      c.writeInt32LE(type, 0);
      c.writeInt32LE(parts.length, 36);
      c.writeInt32LE(pts.length, 40);
      parts.forEach((p, i) => c.writeInt32LE(p, 44 + i * 4));
      pts.forEach(([x, y], i) => {
        c.writeDoubleLE(x, base + i * 16);
        c.writeDoubleLE(y, base + i * 16 + 8);
      });
      return c;
    };
    const multiC = (pts) => {
      const c = Buffer.alloc(40 + pts.length * 16);
      c.writeInt32LE(8, 0);
      c.writeInt32LE(pts.length, 36);
      pts.forEach(([x, y], i) => {
        c.writeDoubleLE(x, 40 + i * 16);
        c.writeDoubleLE(y, 40 + i * 16 + 8);
      });
      return c;
    };
    const dbfOf = (fields, rows) => {
      const headerLen = 32 + fields.length * 32 + 1;
      const recLen = 1 + fields.reduce((n, f) => n + f.len, 0);
      const h = Buffer.alloc(headerLen);
      h[0] = 3;
      h.writeUInt32LE(rows.length, 4);
      h.writeUInt16LE(headerLen, 8);
      h.writeUInt16LE(recLen, 10);
      fields.forEach((f, i) => {
        const o = 32 + i * 32;
        h.write(f.name, o, "latin1");
        h.write(f.type, o + 11, "latin1");
        h[o + 16] = f.len;
      });
      h[headerLen - 1] = 0x0d;
      const recs = rows.map((r) => {
        const b = Buffer.alloc(recLen, 0x20);
        let o = 1;
        for (const f of fields) {
          Buffer.from(String(r[f.name] ?? ""), "utf-8").copy(b, o, 0, f.len);
          o += f.len;
        }
        return b;
      });
      return Buffer.concat([h, ...recs]);
    };
    const zipOf = (entries) => {
      const locals = [];
      const centrals = [];
      let off = 0;
      for (const e of entries) {
        const raw = e.method === 8 ? deflateRawSync(e.data) : e.data;
        const nameB = Buffer.from(e.name, "utf-8");
        const lh = Buffer.alloc(30);
        lh.writeUInt32LE(0x04034b50, 0);
        lh.writeUInt16LE(e.method, 8);
        lh.writeUInt32LE(zlibCrc32(e.data), 14);
        lh.writeUInt32LE(raw.length, 18);
        lh.writeUInt32LE(e.data.length, 22);
        lh.writeUInt16LE(nameB.length, 26);
        const ch = Buffer.alloc(46);
        ch.writeUInt32LE(0x02014b50, 0);
        ch.writeUInt16LE(e.method, 10);
        ch.writeUInt32LE(zlibCrc32(e.data), 16);
        ch.writeUInt32LE(raw.length, 20);
        ch.writeUInt32LE(e.data.length, 24);
        ch.writeUInt16LE(nameB.length, 28);
        ch.writeUInt32LE(off, 42);
        locals.push(lh, nameB, raw);
        centrals.push(ch, nameB);
        off += 30 + nameB.length + raw.length;
      }
      const cd = Buffer.concat(centrals);
      const eo = Buffer.alloc(22);
      eo.writeUInt32LE(0x06054b50, 0);
      eo.writeUInt16LE(entries.length, 8);
      eo.writeUInt16LE(entries.length, 10);
      eo.writeUInt32LE(cd.length, 12);
      eo.writeUInt32LE(off, 16);
      return Buffer.concat([...locals, cd, eo]);
    };
    const PRJ_48S = 'PROJCS["WGS_1984_UTM_Zone_48S",GEOGCS["GCS_WGS_1984"]]';

    // Titik: record null dilewati, atribut DBF dipasangkan per indeks, .prj UTM 48S terdeteksi
    const ptsDbf = dbfOf(
      [{ name: "NAME", type: "C", len: 10 }, { name: "VAL", type: "N", len: 6 }],
      [{ NAME: "A", VAL: 12 }, { NAME: "B", VAL: 3 }, { NAME: "C", VAL: 7 }],
    );
    const [r1] = await imp.parseImportedFiles(
      [fileOf("pts.shp", shpOf(1, [pointC(105.5, -6.2), nullC, pointC(105.6, -6.3)])), fileOf("pts.dbf", ptsDbf), fileOf("pts.prj", PRJ_48S)],
      50,
      false,
    );
    assert.equal(r1.name, "pts.shp");
    assert.equal(r1.rawFc.features.length, 2, "record null harus dilewati");
    assert.deepEqual(r1.rawFc.features[0].geometry, { type: "Point", coordinates: [105.5, -6.2] });
    assert.equal(r1.rawFc.features[1].properties.NAME, "C");
    assert.equal(r1.rawFc.features[1].properties.VAL, 7);
    assert.deepEqual(r1.prjSpec, { mode: "utm", zone: 48, isSouth: true });

    // Garis (1 bagian -> LineString, 2 bagian -> MultiLineString) dan poligon (2 cincin); tanpa .prj -> fallback
    const [rl] = await imp.parseImportedFiles([
      fileOf("roads.shp", shpOf(3, [
        partsC(3, [0], [[105, -6], [105.1, -6.1], [105.2, -6.1]]),
        partsC(3, [0, 2], [[105, -6], [105.1, -6.1], [105.2, -6.2], [105.3, -6.3]]),
      ])),
    ]);
    assert.equal(rl.rawFc.features[0].geometry.type, "LineString");
    assert.equal(rl.rawFc.features[0].geometry.coordinates.length, 3);
    assert.equal(rl.rawFc.features[1].geometry.type, "MultiLineString");
    assert.equal(rl.rawFc.features[1].geometry.coordinates.length, 2);
    assert.deepEqual(rl.prjSpec, { mode: "wgs84", zone: 48, isSouth: true });

    const [rpoly] = await imp.parseImportedFiles([
      fileOf("blok.shp", shpOf(5, [partsC(5, [0, 3], [[1, 1], [2, 1], [2, 2], [1, 1], [3, 3], [4, 3]])])),
    ]);
    assert.equal(rpoly.rawFc.features[0].geometry.type, "Polygon");
    assert.equal(rpoly.rawFc.features[0].geometry.coordinates.length, 2);
    assert.equal(rpoly.rawFc.features[0].properties.FID, 0, "tanpa DBF: atribut FID = indeks");

    const [rmulti] = await imp.parseImportedFiles([fileOf("titik.shp", shpOf(8, [multiC([[1, 2], [3, 4]])]))]);
    assert.deepEqual(rmulti.rawFc.features[0].geometry, { type: "MultiPoint", coordinates: [[1, 2], [3, 4]] });
    const [runknown] = await imp.parseImportedFiles([fileOf("kubus.shp", shpOf(31, [partsC(31, [0], [[0, 0]])]))]);
    assert.equal(runknown.rawFc.features.length, 0, "tipe bentuk tak dikenal dilewati");

    // ZIP: entri stored dan deflate, entri folder dilewati
    const zipBytes = zipOf([
      { name: "kawasan/tanah.shp", data: shpOf(5, [partsC(5, [0], [[1, 1], [2, 1], [2, 2], [1, 1]])]), method: 0 },
      { name: "kawasan/tanah.dbf", data: dbfOf([{ name: "KODE", type: "C", len: 8 }], [{ KODE: "T-01" }]), method: 8 },
      { name: "kawasan/tanah.prj", data: Buffer.from(PRJ_48S), method: 0 },
      { name: "kawasan/", data: Buffer.alloc(0), method: 0 },
    ]);
    const [rz] = await imp.parseImportedFiles([fileOf("kawasan.zip", zipBytes)], 50, false);
    assert.equal(rz.rawFc.features.length, 1);
    assert.equal(rz.rawFc.features[0].properties.KODE, "T-01", "entri deflate harus terbaca");
    assert.deepEqual(rz.prjSpec, { mode: "utm", zone: 48, isSouth: true });

    // GeoJSON: FeatureCollection, Feature tunggal, dan geometri polos
    const gj = { type: "FeatureCollection", features: [{ type: "Feature", properties: { n: 1 }, geometry: { type: "Point", coordinates: [120, -1] } }] };
    const [g1] = await imp.parseImportedFiles([fileOf("data.geojson", JSON.stringify(gj))]);
    assert.deepEqual(g1.rawFc, gj);
    const [g2] = await imp.parseImportedFiles([fileOf("satu.json", JSON.stringify(gj.features[0]))]);
    assert.equal(g2.rawFc.type, "FeatureCollection");
    assert.equal(g2.rawFc.features.length, 1);
    const [g3] = await imp.parseImportedFiles([fileOf("geom.json", JSON.stringify({ type: "Point", coordinates: [120, -1] }))]);
    assert.deepEqual(g3.rawFc.features[0], { type: "Feature", properties: {}, geometry: { type: "Point", coordinates: [120, -1] } });

    // Kesalahan masukan
    await assert.rejects(imp.parseImportedFiles([]), /No file selected/);
    await assert.rejects(imp.parseImportedFiles([fileOf("catatan.txt", "x")]), /No \.shp/);
    await assert.rejects(imp.parseImportedFiles([fileOf("rusak.shp", Buffer.alloc(120))]), /Invalid ESRI/);
    await assert.rejects(imp.parseImportedFiles([fileOf("rusak.zip", Buffer.alloc(64))]), /Invalid ZIP/);

    // Deteksi .prj: Mercator, UTM berzona/belahan, Transverse Mercator dengan meridian tengah, dan tak dikenal
    assert.equal(imp.detectPrjSpec('PROJCS["WGS 84 / Pseudo-Mercator",PROJECTION["Mercator_1SP"]]', 48, true).mode, "mercator");
    assert.deepEqual(imp.detectPrjSpec('PROJCS["WGS_1984_UTM_Zone_47N"]', 50, false), { mode: "utm", zone: 47, isSouth: false });
    assert.deepEqual(imp.detectPrjSpec('PROJCS["UTM zone 60"]', 50, false), { mode: "utm", zone: 54, isSouth: false });
    assert.deepEqual(
      imp.detectPrjSpec('PROJCS["X",PROJECTION["Gauss_Kruger"],PARAMETER["central_meridian",105],PARAMETER["false_northing",10000000]]', 50, false),
      { mode: "utm", zone: 48, isSouth: true },
    );
    // .prj ESRI UTM memuat "Transverse_Mercator": tidak boleh terbaca sebagai Web Mercator
    assert.deepEqual(
      imp.detectPrjSpec('PROJCS["WGS_1984_UTM_Zone_48S",GEOGCS["GCS_WGS_1984"],PROJECTION["Transverse_Mercator"],PARAMETER["False_Northing",10000000.0],PARAMETER["Central_Meridian",105.0],PARAMETER["Scale_Factor",0.9996]]', 50, false),
      { mode: "utm", zone: 48, isSouth: true },
    );
    // TM-3 (BPN) ditolak, bukan digambar di tempat yang salah
    assert.throws(
      () => imp.detectPrjSpec('PROJCS["DGN_1995_Indonesia_TM-3_Zone_48.2",PROJECTION["Transverse_Mercator"],PARAMETER["False_Easting",200000.0],PARAMETER["False_Northing",1500000.0],PARAMETER["Central_Meridian",106.5],PARAMETER["Scale_Factor",0.9999]]', 50, false),
      new RegExp(imp.CRS_UNSUPPORTED),
    );
    // Baris DBF yang ditandai terhapus tidak menggeser atribut baris berikutnya
    const delDbf = Buffer.from(ptsDbf);
    delDbf[delDbf.readUInt16LE(8)] = 0x2a;
    const [rdel] = await imp.parseImportedFiles([
      fileOf("pts.shp", shpOf(1, [pointC(105.5, -6.2), pointC(105.6, -6.3), pointC(105.7, -6.4)])),
      fileOf("pts.dbf", delDbf),
    ]);
    assert.deepEqual(rdel.rawFc.features.map((f) => f.properties.NAME), ["B", "C"], "atribut tetap sejajar dengan geometri");
    // ZIP berisi beberapa shapefile: tiap layer memakai .dbf/.prj miliknya; metadata macOS diabaikan
    const multiZip = await imp.parseImportedFiles([fileOf("proyek.zip", zipOf([
      { name: "__MACOSX/._bor.shp", data: Buffer.from("bukan shapefile"), method: 0 },
      { name: "blok.shp", data: shpOf(5, [partsC(5, [0], [[1, 1], [2, 1], [2, 2], [1, 1]])]), method: 0 },
      { name: "bor.dbf", data: dbfOf([{ name: "KODE", type: "C", len: 8 }], [{ KODE: "DH-1" }]), method: 0 },
      { name: "bor.shp", data: shpOf(1, [pointC(105.5, -6.2)]), method: 0 },
      { name: "bor.prj", data: Buffer.from(PRJ_48S), method: 0 },
    ]))]);
    assert.deepEqual(multiZip.map((l) => l.name), ["blok.shp", "bor.shp"]);
    assert.equal(multiZip[0].prjSpec.mode, "wgs84");
    assert.equal(multiZip[1].prjSpec.mode, "utm");
    assert.equal(multiZip[1].rawFc.features[0].properties.KODE, "DH-1");
    // Anggota "crs" GeoJSON lama dihormati
    const [gcrs] = await imp.parseImportedFiles([fileOf("utm.geojson", JSON.stringify({ ...gj, crs: { type: "name", properties: { name: "urn:ogc:def:crs:EPSG::32750" } } }))]);
    assert.deepEqual(gcrs.prjSpec, { mode: "utm", zone: 50, isSouth: true });
    assert.deepEqual(imp.detectPrjSpec('PROJCS["Foo",PROJECTION["Other"]]', 50, false), { mode: "utm", zone: 50, isSouth: false });
    assert.equal(imp.detectPrjSpec('GEOGCS["WGS 84"]', 50, false).mode, "wgs84");

    // Konversi UTM -> WGS84 dibalik lewat toUtm (round-trip), termasuk belahan selatan
    const { toUtm } = await import(join(tempDir, "coords.mjs"));
    for (const [lat, lon] of [[-2.5337, 140.7181], [-6.2088, 106.8456], [5.5483, 95.3238]]) {
      const u = toUtm(lat, lon);
      const [lng2, lat2] = imp.utmToLngLat(u.easting, u.northing, u.zone, u.hemisphere === "S");
      assert.ok(Math.abs(lng2 - lon) < 1e-4 && Math.abs(lat2 - lat) < 1e-4, `round trip ${lat},${lon} -> ${lat2},${lng2}`);
    }

    // Bbox dan sampel: kosong, koordinat di luar rentang diabaikan, sampel dibatasi
    assert.deepEqual(imp.computeGeojsonBboxAndSamplePoints({ type: "FeatureCollection", features: [] }), { bbox: null, center: null, samples: [] });
    const bigPts = [...Array(200)].map((_, i) => [100 + i * 0.1, -5 + i * 0.01]);
    const big = imp.computeGeojsonBboxAndSamplePoints({
      type: "FeatureCollection",
      features: [{ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: [...bigPts, [999, 999]] } }],
    });
    assert.ok(Math.abs(big.bbox[0][0] - 100) < 1e-9 && Math.abs(big.bbox[1][0] - 119.9) < 1e-9, "999 di luar rentang tidak masuk bbox");
    assert.ok(big.samples.length > 1 && big.samples.length <= 35, `sampel ${big.samples.length}`);
    assert.deepEqual(big.samples[0], big.center);
    const one = imp.computeGeojsonBboxAndSamplePoints({ type: "FeatureCollection", features: [{ type: "Feature", properties: {}, geometry: { type: "Point", coordinates: [1, 2] } }] });
    assert.deepEqual(one.bbox, [[1, 2], [1, 2]]);

    // Kontroler impor di peta: pilih berkas, tarik-lepas, ganti CRS, berkas kosong & rusak, unit dari peta atau katalog nasional
    const prevDoc9 = globalThis.document;
    const prevWin9 = globalThis.window;
    globalThis.document = fakeDocument();
    globalThis.window = { innerWidth: 1200, setTimeout: (f) => { f(); }, clearTimeout() {}, confirm: () => true };
    const shpFiles = [
      fileOf("pts.shp", shpOf(1, [pointC(105.5, -6.2), nullC, pointC(105.6, -6.3)])),
      fileOf("pts.dbf", ptsDbf),
      fileOf("pts.prj", PRJ_48S),
    ];
    const toastsS = [];
    const mapS = mkMap(["ob-units"], [], [{ source: "orebit", properties: { formation: "Kipas", symbol: "Tmk", lith_class: "volcanic", interval_base: "Pliosen", interval_top: "Plistosen", color_hex: "#ff0000" } }]);
    imp.createShpImportController(mapS, () => {}, (m) => toastsS.push(m), () => []);
    $("shpFileInput").files = shpFiles;
    await $("shpFileInput").__ls.change[0]();
    assert.equal($("shpImportSummary").hidden, false, "ringkasan impor tampil");
    assert.ok($("shpImportSummary").innerHTML.includes("pts.shp"), "nama berkas di ringkasan");
    assert.ok($("shpImportSummary").innerHTML.includes("Kipas"), "unit tertangkap dari fitur peta");
    assert.ok(mapS.calls.some((c) => c[0] === "addLayer" && c[1].id === "user-import-fill"), "lapisan impor dibuat");
    assert.equal(toastsS.length, 1, "toast sukses");

    $("shpCrsSelect").value = "utm-47-S";
    $("shpCrsSelect").__ls.change[0]();
    assert.ok(mapS.calls.some((c) => c[0] === "fitBounds"), "ganti CRS memusatkan lapisan");

    const cont = $("mapContainer");
    cont.__ls.dragover[0]({ dataTransfer: { types: ["Files"] }, preventDefault() {} });
    cont.__ls.dragleave[0]({ relatedTarget: null });
    cont.__ls.drop[0]({ dataTransfer: { files: [] } });
    cont.__ls.drop[0]({ dataTransfer: { files: shpFiles }, preventDefault() {} });
    await new Promise((r) => setTimeout(r, 5));
    assert.equal(toastsS.length, 2, "tarik-lepas memproses berkas");

    $("shpFileInput").files = [fileOf("kosong.geojson", JSON.stringify({ type: "FeatureCollection", features: [] }))];
    await $("shpFileInput").__ls.change.at(-1)();
    assert.equal(toastsS.length, 3, "berkas tanpa fitur: toast kosong");
    $("shpFileInput").files = [fileOf("rusak.shp", Buffer.alloc(120))];
    await $("shpFileInput").__ls.change.at(-1)();
    assert.equal(toastsS.length, 4, "berkas rusak: toast galat");

    // Tanpa fitur di peta: pakai katalog unit nasional yang meliputi titik sampel
    const natU = [{ unit_id: "N1", symbol: "Qn", formation: "Formasi Nasional", region: "jawa", lith_class: "volcanic", interval_base: "Pliosen", interval_top: "Plistosen", color_hex: "#00ff00", bbox: [105, -7, 106, -6], confidence: "curated", area_km2: 1 }];
    const mapN = mkMap(["ob-units"], [], []);
    imp.createShpImportController(mapN, () => {}, () => {}, () => natU);
    $("shpFileInput").files = shpFiles;
    await $("shpFileInput").__ls.change.at(-1)();
    assert.ok($("shpImportSummary").innerHTML.includes("Formasi Nasional"), "fallback katalog nasional");

    $("shpImportBtn").__ls.click[0]();

    // Layer Saya: dua impor = dua layer di daftar; nama berkas di-escape; toggle dan hapus lewat daftar
    const changes = [];
    const mapL = mkMap(["ob-units"], [], []);
    const ctl = imp.createShpImportController(mapL, () => {}, () => {}, () => [], { onChange: () => changes.push(ctl.visible().length) });
    await ctl.restored;
    const drop = $("mapContainer").__ls.drop.at(-1);
    const gjFile = (name) => fileOf(name, JSON.stringify(gj));
    drop({ dataTransfer: { files: [gjFile("a.geojson")] }, preventDefault() {} });
    await new Promise((r) => setTimeout(r, 5));
    drop({ dataTransfer: { files: [gjFile("<img src=x>.geojson")] }, preventDefault() {} });
    await new Promise((r) => setTimeout(r, 5));
    const listHtml = $("shpLayerList").innerHTML;
    assert.equal(ctl.visible().length, 2, "impor kedua menambah layer, tidak menimpa");
    assert.ok(listHtml.includes("a.geojson") && !listHtml.includes("<img src=x>"), "nama berkas tampil dan ter-escape");
    assert.ok(/tidak bisa disimpan|could not be saved/.test(listHtml), "tanpa IndexedDB daftar tidak boleh mengaku tersimpan");
    const firstId = /data-id="([^"]+)"/.exec(listHtml)[1];
    const fire = (type, dataset, extra = {}) => {
      const el = { dataset, ...extra };
      $("shpLayerList").__ls[type].at(-1)({ type, target: { closest: () => el } });
    };
    fire("change", { act: "toggle", id: firstId }, { checked: false });
    assert.equal(ctl.visible().length, 1, "layer disembunyikan");
    fire("click", { act: "delete", id: firstId });
    assert.ok(!$("shpLayerList").innerHTML.includes("a.geojson"), "layer terhapus dari daftar");
    assert.deepEqual(changes, [1, 2, 1, 1]);
    globalThis.document = prevDoc9;
    globalThis.window = prevWin9;
  }

  // 10. Waypoint: muat dari penyimpanan, nama berikutnya, GPX/CSV tepi, ikon kanvas (stub 2D context)
  {
    const wp = await import(join(tempDir, "waypoints.mjs"));
    const WP_KEY = "geoatlas.waypoints.v1";
    localStorage.setItem(WP_KEY, JSON.stringify([
      { id: "x", name: "WP-004", note: "", lat: -1, lng: 120, elevM: null, accM: null, unit: "", symbol: "", time: "" },
      { id: "rusak", lat: "x" },
      "bukan-objek",
      null,
    ]));
    assert.equal(wp.loadWaypoints().length, 1, "entri tanpa koordinat numerik dibuang");
    localStorage.setItem(WP_KEY, "{bukan json");
    assert.deepEqual(wp.loadWaypoints(), []);
    localStorage.setItem(WP_KEY, JSON.stringify({ a: 1 }));
    assert.deepEqual(wp.loadWaypoints(), []);
    localStorage.removeItem(WP_KEY);
    assert.deepEqual(wp.loadWaypoints(), []);

    const base = { note: "", elevM: null, accM: null, unit: "", symbol: "", time: "2026-11-23T00:00:00.000Z", lat: -1, lng: 120 };
    assert.equal(wp.nextName([]), "WP-001");
    assert.equal(wp.nextName([{ ...base, id: "a", name: "Sampel" }, { ...base, id: "b", name: "WP-009" }]), "WP-010");

    const sb = { ...base, id: "s", name: "WP-020", kind: "structure", structType: "fault", strike: 360.4, dip: 44.6 };
    assert.equal(wp.attitudeText(sb), "000/45");
    assert.equal(wp.hasAttitude({ ...sb, strike: null }), false);
    assert.equal(wp.attitudeText({ ...base, id: "o", name: "x" }), "");
    assert.equal(wp.kindOf({ ...base, id: "z", name: "x", kind: "bogus" }), "outcrop");

    const w = { ...base, id: "w", name: "WP-021", note: "a & b", unit: "Formasi X", symbol: "Qp", elevM: 12.34, accM: 8.6 };
    const gpx = wp.toGpx([sb, w]);
    assert.ok(gpx.includes("<desc>fault 000/45</desc>"), "deskripsi struktur");
    assert.ok(gpx.includes("<type>structure</type>") && gpx.includes("<type>outcrop</type>"));
    assert.ok(gpx.includes("a &amp; b | Formasi X (Qp) | ±9 m"), "deskripsi tersusun dan ter-escape");
    assert.ok(gpx.includes("<ele>12.3</ele>") && !gpx.includes("<ele>42"), "elevasi opsional");
    const csvRows = wp.toCsv([sb, w]).trim().split("\n");
    assert.ok(csvRows[1].startsWith('"WP-020",structure,fault,360,45,-1.0000000,120.0000000,,'), csvRows[1]);
    assert.ok(csvRows[2].includes('outcrop,,,,-1.0000000,120.0000000,12.34,9,"Formasi X","Qp","a & b"'), csvRows[2]);

    const mkCtx = () => {
      const calls = [];
      const ctx = new Proxy({}, {
        get: (t, k) =>
          k in t ? t[k] : typeof k === "string" ? (...a) => { calls.push(k); return k === "measureText" ? { width: 4 } : undefined; } : undefined,
        set: (t, k, v) => { t[k] = v; return true; },
      });
      return { ctx, calls };
    };
    for (const kind of wp.WP_KINDS) {
      for (const st of wp.STRUCT_TYPES) {
        for (const vertical of [false, true]) {
          const { ctx, calls } = mkCtx();
          wp.drawWpIcon(ctx, kind, 16, st, vertical);
          assert.ok(calls.length > 0, `${kind}/${st}/${vertical} tanpa gambar`);
        }
      }
    }
  }

  // 11. State URL: nilai default, batas, roundtrip parse/serialize, writeState ke riwayat
  {
    const st = await import(join(tempDir, "state.mjs"));
    const cfg = await import(join(tempDir, "config.mjs"));
    const maxAge = cfg.CONFIG.ageMaxMa;
    location.hash = "";
    const d = st.readState("");
    assert.equal(d.mode, "age");
    assert.equal(d.ageMin, 0);
    assert.equal(d.ageMax, maxAge);
    assert.equal(d.basemap, "light");
    assert.equal(d.confFilter, "all");
    assert.equal(d.lines, true);
    assert.equal(d.geologyOpacity, 75);
    assert.equal(d.lang, undefined);

    const clamp = st.readState("#age=1-99999&conf=xx&base=bogus&geo=250&lines=0&lang=fr&view=3d&topo=1&mode=lith&reg=papua");
    assert.equal(clamp.ageMin, 1);
    assert.equal(clamp.ageMax, maxAge, "batas atas dipangkas ke ageMaxMa");
    assert.equal(clamp.confFilter, "all");
    assert.equal(clamp.basemap, "light");
    assert.equal(clamp.geologyOpacity, 100);
    assert.equal(clamp.lines, false);
    assert.equal(clamp.lang, undefined);
    assert.equal(clamp.view3d, true);
    assert.equal(clamp.topo, true);
    assert.equal(clamp.mode, "lith");
    assert.equal(clamp.region, "papua");
    assert.equal(st.readState("#base=topo").basemap, "topo");
    assert.equal(st.readState("#conf=review").confFilter, "review");

    const s0 = st.readState("#map=5/-7.2/110.4&age=2.58-66&lith=volcanic&conf=curated&base=satellite&reg=jawa&lines=0&lang=en&topo=1&view=3d&geo=60");
    const back = st.readState(st.serializeState(s0, "#map=5/-7.2/110.4"));
    assert.deepEqual(back, s0);
    assert.ok(st.serializeState(s0, "#map=5/-7.2/110.4").includes("map=5/-7.2/110.4"), "parameter peta dipertahankan");
    assert.equal(st.serializeState({ mode: "age", ageMin: 0, ageMax: maxAge, confFilter: "all", basemap: "light", lines: true, geologyOpacity: 75 }, ""), "#mode=age");

    const hist = [];
    const prevHistory = globalThis.history;
    globalThis.history = { replaceState: (...a) => hist.push(a) };
    st.writeState({ mode: "lith", ageMin: 0, ageMax: maxAge, confFilter: "all", basemap: "dark", lines: false, geologyOpacity: 60 });
    assert.equal(hist[0][2], "#mode=lith&base=dark&lines=0&geo=60");
    globalThis.history = prevHistory;
  }

  // 12. Sesi otomatis: simpan/muat, penyimpanan diblokir, hash dipulihkan hanya bila URL tanpa #map=
  {
    const ses = await import(join(tempDir, "session.mjs"));
    const SKEY = "geoatlas.session.v1";
    localStorage.removeItem(SKEY);
    assert.deepEqual(ses.loadSession(), {});
    ses.saveSession({ hash: "#map=5/0/110&mode=lith" });
    ses.saveSession({ transect: [{ lng: 110, lat: 0 }] });
    const merged = ses.loadSession();
    assert.equal(merged.hash, "#map=5/0/110&mode=lith");
    assert.equal(merged.transect.length, 1);
    localStorage.setItem(SKEY, "{rusak");
    assert.deepEqual(ses.loadSession(), {});
    localStorage.setItem(SKEY, "null");
    assert.deepEqual(ses.loadSession(), {});
    const origSet = localStorage.setItem;
    localStorage.setItem = () => { throw new Error("QuotaExceeded"); };
    assert.doesNotThrow(() => ses.saveSession({ hash: "#map=1/1/1" }));
    localStorage.setItem = origSet;

    const prevHistory = globalThis.history;
    const hist2 = [];
    globalThis.history = { replaceState: (...a) => hist2.push(a) };
    location.pathname = "/atlas";
    location.search = "";
    location.hash = "#map=5/0/110";
    assert.equal(ses.restoreHashIfEmpty(), false, "tautan #map= selalu menang");
    location.hash = "";
    localStorage.setItem(SKEY, JSON.stringify({ hash: "#map=6/1/111&lang=en" }));
    assert.equal(ses.restoreHashIfEmpty(), true);
    assert.deepEqual(hist2[0], [null, "", "/atlas#map=6/1/111&lang=en"]);
    localStorage.setItem(SKEY, JSON.stringify({ hash: "tanpa-pagar" }));
    assert.equal(ses.restoreHashIfEmpty(), false);
    localStorage.setItem(SKEY, JSON.stringify({ hash: "#lang=en" }));
    assert.equal(ses.restoreHashIfEmpty(), false);
    localStorage.removeItem(SKEY);
    assert.equal(ses.restoreHashIfEmpty(), false);
    location.hash = "";
    globalThis.history = prevHistory;
  }

  // 13. i18n, timeskala, koordinat, dan helper detail (escape & warna aman)
  {
    const i18n = await import(join(tempDir, "i18n.mjs"));
    const key = Object.keys(i18n.dict.en)[0];
    const prevLang = i18n.getLang();
    i18n.setLang("en");
    assert.equal(i18n.getLang(), "en");
    assert.equal(document.documentElement.lang, "en");
    assert.equal(i18n.t(key), i18n.dict.en[key]);
    i18n.setLang("id");
    assert.equal(i18n.t(key), i18n.dict.id[key]);
    i18n.setLang(prevLang);

    const tsm = await import(join(tempDir, "timescale.mjs"));
    assert.equal(tsm.periodName(undefined, "id"), "");
    assert.equal(tsm.periodName(NaN, "en"), "");
    assert.equal(tsm.periodName(1e6, "en"), "");
    for (const p of tsm.PERIODS) {
      const mid = (p.top + p.base) / 2;
      assert.equal(tsm.periodName(mid, "id"), p.id);
      assert.equal(tsm.periodName(mid, "en"), p.en);
    }

    const co = await import(join(tempDir, "coords.mjs"));
    const readout = co.formatCoordReadout(-6.2088, 106.8456, 5);
    assert.ok(readout.startsWith("-6.2088°, 106.8456° · "), readout);
    assert.ok(readout.endsWith(" · z5.0"), readout);
    assert.equal(co.utmBand(-6.2088), "M");

    const dt = await import(join(tempDir, "detail.mjs"));
    assert.equal(dt.esc(`<a href="x">'&'</a>`), "&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;");
    assert.equal(dt.esc(null), "");
    assert.equal(dt.esc(42), "42");
    assert.equal(dt.safeColor("#1a2b3c"), "#1a2b3c");
    assert.equal(dt.safeColor(" #abc "), "#abc");
    assert.equal(dt.safeColor("red"), "#D9DEE1");
    assert.equal(dt.safeColor("#12345"), "#D9DEE1");
    assert.equal(dt.safeColor("#ff00ff", "#000"), "#ff00ff");
    assert.equal(dt.safeColor("javascript:alert(1)", "#000"), "#000");
  }

  // 14. Lapisan geologi lewat peta palsu yang mencatat pemanggilan (tanpa MapLibre)
  {
    const ly = await import(join(tempDir, "layers.mjs"));
    const fakeMap = (layers) => {
      const calls = [];
      return new Proxy({}, {
        get: (_t, k) => {
          if (k === "calls") return calls;
          if (k === "getLayer") return (id) => (layers.includes(id) ? { id } : undefined);
          if (k === "getStyle") return () => ({ layers: [] });
          if (typeof k !== "string") return undefined;
          return (...a) => { calls.push([k, ...a]); return undefined; };
        },
      });
    };
    const both = ["ms-units", "ob-units"];
    const m1 = fakeMap(both);
    ly.applyGeologyFilters(m1, { ageMin: 2.5, ageMax: 66, lithFilter: "sedimentary", confFilter: "curated", opacity: 1 });
    const obExpr = JSON.stringify(m1.calls.find((c) => c[1] === "ob-units")[3]);
    assert.ok(obExpr.includes('"lith_parent"') && obExpr.includes('"curated"'), "filter grup litologi + konfidensi curated");
    assert.ok(JSON.stringify(m1.calls.find((c) => c[1] === "ms-units")[3]).includes('"best_age_bottom"'), "nama field umur mengikuti tile carto Macrostrat");

    const m2 = fakeMap(both);
    ly.applyGeologyFilters(m2, { ageMin: 0, ageMax: 100, lithFilter: "volcanic", confFilter: "review", opacity: 0.5 });
    assert.ok(JSON.stringify(m2.calls.find((c) => c[1] === "ob-units")[3]).includes('"flagged"'), "konfidensi review = auto/flagged");

    const m0 = fakeMap([]);
    ly.applyGeologyFilters(m0, { ageMin: 0, ageMax: 100, opacity: 1 });
    assert.equal(m0.calls.length, 0, "tanpa layer, tidak ada perubahan");
    const madd = fakeMap([]);
    ly.addGeologyLayers(madd);
    assert.ok(madd.calls.some((c) => c[0] === "addSource") && madd.calls.some((c) => c[0] === "addLayer"), "sumber & lapisan geologi ditambahkan");

    // Macrostrat memakai warna periode yang sama dengan legenda; batas ICS lama tidak bergeser ke periode lebih tua
    const step = ly.msAgeColor[2];
    const msColor = (base) => { let c = step[2]; for (let i = 3; i < step.length; i += 2) if (base * step[1][1] >= step[i]) c = step[i + 1]; return c; };
    const { PERIODS, intervalName } = await import(join(tempDir, "timescale.mjs"));
    const periodColor = (id) => PERIODS.find((p) => p.id === id).color;
    for (const [base, id] of [[2.588, "Kuarter"], [23.03, "Neogen"], [66, "Paleogen"], [145, "Kapur"], [201.3, "Jura"], [541, "Kambrium"], [3200, "Prakambrium"]]) {
      assert.equal(msColor(base), periodColor(id), `${base} Ma = ${id}`);
    }
    assert.equal(intervalName("Miosen Awal", "en"), "Early Miocene");
    assert.equal(intervalName("Plio-Plistosen", "en"), "Plio-Pleistocene");
    assert.equal(intervalName("Kuarter", "id"), "Kuarter");

    // Sorotan hover: satu unit pada satu waktu, dan dilepas saat kursor keluar
    const mhov = fakeMap([]);
    const hovOf = (id) => ({ source: "orebit", id });
    ly.hoverUnit(mhov, hovOf("a"));
    ly.hoverUnit(mhov, hovOf("a"));
    ly.hoverUnit(mhov, hovOf("b"));
    ly.hoverUnit(mhov, null);
    assert.deepEqual(mhov.calls.filter((c) => c[0] === "setFeatureState").map((c) => [c[1].id, c[2].hover]), [["a", true], ["b", true]], "sumber yang sudah hilang dilewati");

    const mc = fakeMap(both);
    ly.setColorMode(mc, "lith");
    assert.equal(mc.calls.filter((c) => c[2] === "fill-color").length, 2);
    ly.setAgeFilter(fakeMap(both), 0, 100);

    const ml = fakeMap(["ms-lines", "ob-lines"]);
    ly.setLinesVisible(ml, false);
    assert.deepEqual(ml.calls.map((c) => c[3]), ["none", "none"]);

    const mh = fakeMap(["ms-selected"]);
    ly.highlight(mh, null);
    assert.equal(mh.calls[0][0], "setFilter");
    assert.equal(mh.calls[0][2][2], -1);
  }

  // 15. Pencarian indeks nasional: peringkat, batas, dan pemuatan dengan fetch palsu
  {
    const se = await import(join(tempDir, "search.mjs"));
    const U = (o) => ({ unit_id: "U", symbol: "", formation: "", lith_class: "", lith_detail: "", region: "", interval_top: "", interval_base: "", confidence: "auto", area_km2: 1, ...o });
    const pool = [
      U({ unit_id: "A1", symbol: "Qp", formation: "Formasi Pakuli", region: "sulawesi", area_km2: 5 }),
      U({ unit_id: "A2", symbol: "Qpx", formation: "Formasi Pakuli Utara", region: "sulawesi", area_km2: 9, confidence: "curated" }),
      U({ unit_id: "A3", symbol: "Tmk", formation: "Kipas", lith_class: "volcanic", lith_detail: "andesit basaltik", region: "jawa", area_km2: 2 }),
    ];
    const ids = (r) => r.map((u) => u.unit_id);
    assert.deepEqual(se.searchNationalIndex(pool, "  Q "), [], "kueri terpangkas < 2 karakter");
    assert.deepEqual(ids(se.searchNationalIndex(pool, "pakuli")), ["A2", "A1"], "curated naik peringkat");
    assert.deepEqual(ids(se.searchNationalIndex(pool, "QP")), ["A1", "A2"], "sama persis mengalahkan awalan");
    assert.deepEqual(ids(se.searchNationalIndex(pool, "andesit")), ["A3"], "cocok litologi");
    assert.deepEqual(ids(se.searchNationalIndex(pool, "jawa")), ["A3"], "cocok wilayah");
    assert.deepEqual(se.searchNationalIndex(pool, "zzzz"), []);
    assert.equal(se.searchNationalIndex(pool, "pakuli", 1).length, 1);

    // Satu instance modul saja (cache modul-level); fetch palsu dihitung untuk memastikan indeks dimuat sekali
    const prevFetch = globalThis.fetch;
    let hits = 0;
    globalThis.fetch = async () => { hits++; return { ok: true, json: async () => ({ units: pool }) }; };
    assert.equal((await se.loadNationalIndex()).length, 3);
    assert.equal((await se.loadNationalIndex()).length, 3);
    assert.equal(hits, 1, "indeks dimuat sekali lalu dari cache");
    assert.equal(se.getLoadedNationalUnits().length, 3);
    globalThis.fetch = prevFetch;
  }

  // 17. Panel detail, GPS, waypoint, pencarian, dan impor SHP lewat DOM & peta palsu (helper di atas; tanpa browser)
  {
    const prevDoc = globalThis.document;
    const prevFetch = globalThis.fetch;
    globalThis.document = fakeDocument();
    globalThis.fetch = async () => ({ ok: false, json: async () => ({}) });

    const dt = await import(join(tempDir, "detail.mjs"));
    dt.showIndexUnitDetail({
      unit_id: "TRJKG", symbol: "Qp", formation: "Formasi <Test>", region: "jawa", lith_class: "volcanic",
      lith_detail: "andesit", age_top_ma: 2.6, age_base_ma: 5.3, interval_top: "Plistosen", interval_base: "Pliosen",
      color_hex: "#ff0000", confidence: "curated", area_km2: 12.5, sheet_name: "", source_url: "", description: "<b>x</b>",
    });
    assert.equal($("detail").hidden, false, "panel terbuka");
    assert.ok($("detailBody").innerHTML.length > 0, "isi detail dirender");
    assert.ok(!$("detailBody").innerHTML.includes("<Test>"), "nama formasi harus di-escape");
    assert.ok($("detailBody").innerHTML.includes("&lt;Test&gt;"));
    assert.ok(!$("detailBody").innerHTML.includes("<b>x</b>"), "deskripsi harus di-escape");

    dt.showDetail({ source: "orebit", properties: { formation: "Kipas", lith_class: "volcanic", unit_id: "K1", symbol: "Tmk", source_url: "https://example.org/x" } }, []);
    assert.equal($("detail").hidden, false);
    dt.showDetail({ source: "macrostrat", properties: { map_id: 7, name_orig: "Batu <gamping>", source_id: 42 } });
    assert.ok(!$("detailBody").innerHTML.includes("<gamping>"), "nama Macrostrat harus di-escape");
    dt.hideDetail();
    assert.equal($("detail").hidden, true);

    // Kontroler GPS: pelacakan, ikuti, izin ditolak, tidak aman, dan tanpa geolocation
    const gp = await import(join(tempDir, "gps.mjs"));
    const geo = {
      deny: false,
      watchPosition(ok, err) {
        if (this.deny) { queueMicrotask(() => err({ code: 1, PERMISSION_DENIED: 1 })); return 0; }
        ok({ coords: { latitude: -6.2, longitude: 106.8, accuracy: 25, altitude: null } });
        return 7;
      },
      clearWatch() {},
    };
    const prevNav = Object.getOwnPropertyDescriptor(globalThis, "navigator");
    const prevWin = globalThis.window;
    const setNav = (v) => Object.defineProperty(globalThis, "navigator", { value: v, configurable: true, writable: true });
    setNav({ language: "id-ID", geolocation: geo });
    globalThis.window = { isSecureContext: true, setTimeout: (f) => { f(); } };
    const toasts = [];
    const fixes = [];
    const picked = [];
    const gmap = mkMap(["ob-units"]);
    const gps = gp.createGps(gmap, {
      toast: (m) => toasts.push(m),
      queryLayers: () => ["ob-units"],
      onPickFeature: (f) => picked.push(f),
      onFix: (f) => fixes.push(f),
    });
    const locate = $("locateBtn").__ls.click[0];
    locate();
    assert.equal(gps.isTracking(), true, "pelacakan aktif setelah tombol ditekan");
    assert.equal(fixes[0].acc, 25);
    assert.ok(gmap.calls.some((c) => c[0] === "flyTo"), "fix pertama memusatkan peta");
    assert.ok(gmap.calls.some((c) => c[0] === "addLayer"), "lapisan akurasi dibuat");
    assert.ok(gmap.calls.some((c) => c[0] === "setData"), "lingkar akurasi digambar");
    gmap.handlers.dragstart[0]();
    assert.equal(gps.isTracking(), true, "geser peta melepas ikuti, pelacakan tetap");
    locate(); // ikuti lagi
    locate(); // hentikan
    assert.equal(gps.isTracking(), false);
    locate(); // mulai lagi
    gps.pauseFollow();
    gps.ensureOn();
    gps.refresh();
    assert.ok(gps.lastFix() !== null);
    gmap.handlers.idle[0]();
    gmap.handlers.moveend[0]();
    gmap.handlers.sourcedata[0]({ isSourceLoaded: true });
    $("gpsUnit").__ls.click[0]?.();

    globalThis.window.isSecureContext = false;
    const before = toasts.length;
    gp.createGps(mkMap([]), { toast: (m) => toasts.push(m), queryLayers: () => [], onPickFeature: () => {}, onFix: () => {} });
    $("locateBtn").__ls.click.at(-1)();
    assert.equal(toasts.length, before + 1, "konteks tidak aman harus memunculkan toast");
    globalThis.window.isSecureContext = true;

    setNav({ language: "id-ID" });
    const toastsBefore = toasts.length;
    const gpsNoGeo = gp.createGps(mkMap([]), { toast: (m) => toasts.push(m), queryLayers: () => [], onPickFeature: () => {}, onFix: () => {} });
    $("locateBtn").__ls.click.at(-1)();
    assert.equal(toasts.length, toastsBefore + 1, "tanpa geolocation harus ada toast");
    assert.equal(gpsNoGeo.isTracking(), false);

    setNav({ language: "id-ID", geolocation: geo });
    geo.deny = true;
    const gpsDeny = gp.createGps(mkMap([]), { toast: (m) => toasts.push(m), queryLayers: () => [], onPickFeature: () => {}, onFix: () => {} });
    $("locateBtn").__ls.click.at(-1)();
    await new Promise((r) => setTimeout(r, 5));
    assert.equal(gpsDeny.isTracking(), false, "izin ditolak menghentikan pelacakan");
    geo.deny = false;

    if (prevNav) Object.defineProperty(globalThis, "navigator", prevNav);
    globalThis.window = prevWin;

    // Kontroler waypoint: tempatkan, tambah dari fix GPS, edit (singkapan & struktur), terbang, hapus, ekspor, bersihkan
    localStorage.removeItem("geoatlas.waypoints.v1");
    const wpMod = await import(join(tempDir, "waypoints.mjs"));
    globalThis.window = { confirm: () => true };
    const wpMap = mkMap(["wp-pts"]);
    const wpToasts = [];
    const saved = [];
    let changes = 0;
    let fixNow = null;
    const wpc = wpMod.createWaypoints(wpMap, {
      toast: (m) => wpToasts.push(m),
      getFix: () => fixNow,
      unitAt: () => ({ name: "Formasi Pakuli", symbol: "Qp" }),
      beforeOpen: () => {},
      saveBlob: (b, n) => saved.push([b, n]),
      onChange: () => changes++,
    });
    const wpBtn = () => $("wpBtn").__ls.click.at(-1)();
    wpBtn(); // tanpa fix: masuk mode tempatkan
    assert.equal(wpc.isPlacing(), true);
    wpBtn(); // tekan lagi: keluar mode tempatkan
    assert.equal(wpc.isPlacing(), false);
    wpc.place(106.8, -6.2);
    assert.equal(wpc.all().length, 1);
    assert.equal(wpc.all()[0].name, "WP-001");
    const id1 = wpc.all()[0].id;
    fixNow = { lat: -6.3, lng: 106.9, acc: 8, alt: 120.4 };
    wpBtn(); // dengan fix: langsung tambah
    assert.equal(wpc.all().length, 2);
    assert.equal(wpc.all()[1].elevM, 120.4, "elevasi dari fix GPS");
    assert.equal(wpc.all()[1].accM, 8);
    fixNow = null;
    const id2 = wpc.all()[1].id;

    // Editor: singkapan (tanpa atribut struktur)
    wpc.open(id1);
    $("wpName").value = "  Singkapan A  ";
    $("wpNote").value = "catatan";
    $("wpSave").__ls.click[0]();
    assert.equal(wpc.all()[0].name, "Singkapan A", "nama dipangkas dan disimpan");
    assert.equal(wpc.all()[0].structType, undefined);
    // Editor: struktur, strike dinormalisasi, dip dijepit ke 90
    wpc.all()[1].kind = "structure";
    wpc.open(id2);
    $("wpStructType").value = "fault";
    const beforeStrike = wpc.all()[1].strike;
    const beforeDip = wpc.all()[1].dip;
    $("wpStrike").value = "370";
    $("wpDip").value = "95";
    $("wpSave").__ls.click[0]();
    assert.equal(wpc.all()[1].strike, beforeStrike, "strike 370 ditolak (WP-29: 0-360), nilai lama tetap");
    assert.equal(wpc.all()[1].dip, beforeDip, "dip 95 ditolak (WP-29: 0-90), nilai lama tetap");
    wpc.open(id2);
    $("wpStrike").value = "";
    $("wpSave").__ls.click[0]();
    assert.equal(wpc.all()[1].strike, null, "strike kosong menjadi null");
    wpc.open(id2);
    $("wpFly").__ls.click[0]();
    assert.ok(wpMap.calls.some((c) => c[0] === "flyTo"), "tombol terbang ke titik");

    // Daftar: klik item memusatkan peta dan membuka editor
    $("wpList").__ls.click.at(-1)({ target: { closest: () => ({ dataset: { id: id1 } }) } });
    assert.equal($("wpPanel").hidden, false);

    // Hapus satu titik, lalu batal bersihkan (confirm=false), lalu bersihkan (confirm=true)
    wpc.open(id2);
    $("wpDelete").__ls.click[0]();
    assert.equal(wpc.all().length, 1, "titik terbuka terhapus");
    $("wpExportGpx").__ls.click[0]();
    $("wpExportCsv").__ls.click[0]();
    assert.ok(saved[0][1].endsWith(".gpx") && saved[1][1].endsWith(".csv"), "nama berkas ekspor");
    assert.equal(wpMod.loadWaypoints().length, 1, "perubahan tersimpan ke penyimpanan");
    globalThis.window.confirm = () => false;
    $("wpClearAll").__ls.click[0]();
    assert.equal(wpc.all().length, 1, "batal bersihkan tidak menghapus");
    globalThis.window.confirm = () => true;
    $("wpClearAll").__ls.click[0]();
    assert.equal(wpc.all().length, 0);
    $("wpClose").__ls.click[0]();
    wpc.refresh();
    assert.ok(changes >= 5 && wpToasts.length >= 1, "onChange dan toast terpanggil");
    localStorage.removeItem("geoatlas.waypoints.v1");
    globalThis.window = prevWin;

    // Pencarian: ketik (dua tahap), hasil nasional & formasi viewport & lokasi, navigasi keyboard, submit, bersihkan, tutup
    const timers = [];
    globalThis.window = { setTimeout: (f) => { timers.push(f); return timers.length; }, clearTimeout() {}, confirm: () => true };
    const feats = [
      { geometry: { type: "Polygon", coordinates: [[[106, -6], [107, -6], [107, -5], [106, -6]]] }, properties: { formation: "Formasi Uji", name: "Formasi Uji" } },
    ];
    globalThis.fetch = async () => ({
      ok: true,
      json: async () => [{ display_name: "Pakuli, Sulawesi", boundingbox: ["-1.1", "-0.9", "119.8", "120.0"] }],
    });
    const smap = mkMap([], feats);
    const sHooks = { onPickIndexUnit: () => {}, onPickFeature: () => {}, onResults: () => {} };
    const seMod = await import(join(tempDir, "search.mjs")); // instance yang sama (cache indeks nasional dari bagian 15)
    seMod.initSearch(smap, sHooks);
    const runTimers = () => { while (timers.length) timers.shift()(); };
    const tick = () => new Promise((r) => setTimeout(r, 5));
    const allBtns = (node) => node.children.flatMap((c) => (c.className === "search-item" ? [c] : allBtns(c)));
    const box = $("searchResults");
    box.querySelectorAll = () => allBtns(box);
    const input = $("searchInput");
    input.value = "pa";
    $("searchInput").__ls.input[0]();
    input.value = "pakuli";
    $("searchInput").__ls.input[0]();
    runTimers();
    await tick();
    assert.equal(box.hidden, false, "hasil tampil");
    assert.ok(allBtns(box).length >= 2, "tombol hasil nasional & formasi");
    runTimers(); // tahap kedua: lokasi (Nominatim palsu)
    await tick();
    assert.ok(allBtns(box).some((b) => b.children.some((c) => c.textContent === "Pakuli, Sulawesi")), "hasil lokasi dari Nominatim");

    const kd = $("searchInput").__ls.keydown[0];
    kd({ key: "ArrowDown", preventDefault() {} });
    kd({ key: "ArrowDown", preventDefault() {} });
    kd({ key: "ArrowUp", preventDefault() {} });
    kd({ key: "Enter", preventDefault() {} });
    kd({ key: "Escape", preventDefault() {} });
    assert.equal(box.hidden, true, "Escape menutup hasil");

    input.value = "uji";
    $("searchInput").__ls.input[0]();
    runTimers();
    await tick();
    $("searchForm").__ls.submit[0]({ preventDefault() {} });
    await tick();
    const fBtn = allBtns(box).find((b) => b.children.some((c) => c.textContent === "Formasi Uji"));
    assert.ok(fBtn, "formasi viewport tampil");
    fBtn.__ls.click[0]();
    assert.equal(box.hidden, true, "klik hasil menutup panel");
    assert.ok(smap.calls.some((c) => c[0] === "fitBounds"), "klik formasi memusatkan peta");

    input.value = "x";
    $("searchInput").__ls.input[0]();
    runTimers();
    assert.equal(box.hidden, true, "kueri < 2 karakter tidak mencari");
    $("searchClear").__ls.click[0]();
    assert.equal(input.value, "", "tombol bersihkan mengosongkan kueri");
    docLs.pointerdown[0]({ target: {} });

    globalThis.window = prevWin;
    globalThis.fetch = prevFetch;
    await new Promise((r) => setTimeout(r, 20)); // biarkan muat sumber Macrostrat (async) selesai sebelum DOM dilepas
    globalThis.document = prevDoc;
    globalThis.fetch = prevFetch;
  }

  // 16. Akurasi GPS: jumlah titik default dan lintang ekstrem
  {
    const gp = await import(join(tempDir, "gps.mjs"));
    assert.equal(gp.accuracyRing(10, 90, 1000).length, 49);
    assert.ok(gp.accuracyRing(10, 90, 1000).every((p) => Number.isFinite(p[0]) && Number.isFinite(p[1])));
  }

  // 17. WP-31: geologi offline (matematika tile + kontrak service worker)
  {
    const off = await import(join(tempDir, "offline.mjs"));
    // Tile 0/0/0 menutup seluruh dunia; satu titik jatuh di satu tile per zoom.
    assert.deepEqual(off.tileSpan({ w: -180, s: -85, e: 179.99, n: 85 }, 0), { z: 0, x0: 0, x1: 0, y0: 0, y1: 0 });
    const pt = { w: 106.8, s: -6.2, e: 106.8, n: -6.2 };
    const p1 = off.planTiles(pt, 10.4, 0, 14);
    assert.equal(p1.total, 4, "zoom 10..13 = empat zoom, satu tile masing-masing");
    assert.deepEqual(p1.spans.map((s) => s.z), [10, 11, 12, 13]);
    assert.equal(off.planTiles(pt, 13, 0, 14).spans.at(-1).z, 14, "tidak melewati zoom 14");
    assert.equal(off.planTiles(pt, 12, 0, 12).spans.length, 1, "dibatasi maxZoom berkas PMTiles");
    const wide = off.planTiles({ w: 95, s: -11, e: 141, n: 6 }, 7, 0, 14);
    assert.ok(wide.total > off.MAX_TILES, "tampilan nasional ditolak (> 2.000 tile)");
    const sw = readFileSync(resolve(ROOT, "app/public/sw.js"), "utf-8");
    assert.ok(!/const VERSION = "v3"/.test(sw), "VERSION SW dinaikkan dari v3");
    assert.match(sw, /geoatlas-pmtiles-v1/);
    assert.ok(!sw.includes('"#bytes='), "kunci Range tidak boleh memakai #fragment (diabaikan Cache API)");
    assert.match(sw, /k !== PM_SAVED && k !== PM_BROWSE/, "cache PMTiles tidak dibuang saat activate");
    assert.match(sw, /net\.status !== 206/, "hanya 206 yang di-cache");
    assert.match(sw, /const TILES = "geoatlas-tiles-v3"/, "nama cache basemap tidak memuat VERSION (upgrade tidak menghapusnya)");
    assert.equal(sw.match(/const VERSION = "(v\d+)"/)[1], off.SW_VERSION, "SW_VERSION di offline.ts sama dengan VERSION di sw.js");
    assert.match(sw, /geoatlas-ping/, "SW menjawab ping versi");
    assert.match(sw, /validRange\(range, net, buf\.byteLength\)/, "Content-Range dan panjang divalidasi sebelum disajikan/disimpan");
    assert.equal(off.tilesSameOrigin("/tiles/all.pmtiles", "https://atlas.orebit.id/app/"), true);
    assert.equal(off.tilesSameOrigin("https://staging.example.com/all.pmtiles", "https://atlas.orebit.id/app/"), false, "origin lain: tidak bisa disimpan offline");
    const html = readFileSync(resolve(ROOT, "app/app/index.html"), "utf-8");
    for (const id of ["offlineBlock", "offSave", "offClear", "offCancel", "offProgress", "offStatus", "offProgText", "t-offTitle", "t-offHint"]) assert.ok(html.includes(`id="${id}"`), `index.html memuat #${id}`);
  }

  // 18. Unified OrebitCommands / GeoAtlasCommands contract
  {
    const cmdsMod = await import(join(tempDir, "commands.mjs"));
    let curRegion = "all";
    let curState = { mode: "age", ageMin: 0, ageMax: 541, confFilter: "all", basemap: "light", lines: true, geologyOpacity: 75 };
    const sampleUnits = [
      {
        unit_id: "TRJKG",
        symbol: "TRJkg",
        formation: "Granit Klabat",
        region: "babel",
        lith_class: "plutonic_felsic",
        lith_detail: "Granit biotit",
        age_top_ma: 143.1,
        age_base_ma: 251.902,
        interval_top: "Early Cretaceous",
        interval_base: "Permian",
        color_hex: "#f28e8e",
        confidence: "curated",
        polygons: 12,
        area_km2: 450.5,
        bbox: [105.8, -2.5, 106.5, -1.8],
      },
    ];
    const sampleWps = [
      {
        id: "wp-1",
        name: "WP-001",
        note: "Vein kontak granit",
        kind: "structure",
        structType: "contact",
        strike: 35,
        dip: 60,
        lat: -2.1,
        lng: 106.1,
        elevM: 85,
        accM: 4,
        unit: "Granit Klabat",
        symbol: "TRJkg",
        time: "2026-12-05T00:00:00Z",
      },
    ];
    let selectedUnitId = null;
    const api = cmdsMod.createGeoAtlasCommands({
      getViewport: () => ({ center: { lng: 106.1, lat: -2.1 }, zoom: 9.5, pitch: 0, bearing: 0, bounds: [105.5, -3.0, 107.0, -1.5] }),
      getState: () => ({ ...curState, region: curRegion }),
      jumpRegion: (r) => {
        if (!["all", "babel", "sumatra", "jawa", "balinusra", "kalimantan", "sulawesi", "maluku", "papua"].includes(r)) return false;
        curRegion = r;
        return true;
      },
      updateFilters: (p) => { Object.assign(curState, p); },
      selectUnit: (u) => { selectedUnitId = u.unit_id; },
      setBasemap: (b, l) => {
        if (b) curState.basemap = b;
        if (l !== undefined) curState.lines = l;
      },
      getActiveUnit: () => sampleUnits[0],
      getUnits: async () => sampleUnits,
      getWaypoints: () => sampleWps,
    });
    const descriptors = api.list();
    assert.ok(descriptors.some((d) => d.name === "map.viewport"));
    assert.ok(descriptors.some((d) => d.name === "units.select"));
    assert.ok(descriptors.some((d) => d.name === "map.setBasemap"));
    assert.ok(descriptors.some((d) => d.name === "handoff.bboxPackage"));
    const vpRes = await api.run("map.viewport");
    assert.equal(vpRes.ok, true);
    assert.equal(vpRes.data.equal_area_crs, "EPSG:6933");
    const srch = await api.run("units.search", { query: "Klabat" });
    assert.equal(srch.ok, true);
    assert.equal(srch.data.units[0].unit_id, "TRJKG");
    const sel = await api.run("units.select", { unit_id: "TRJKG" });
    assert.equal(sel.ok, true);
    assert.equal(selectedUnitId, "TRJKG");
    const bm = await api.run("map.setBasemap", { basemap: "satellite", lines: false });
    assert.equal(bm.ok, true);
    assert.equal(bm.data.basemap, "satellite");
    assert.equal(bm.data.lines, false);
    assert.equal((await api.run("map.jumpRegion", { region: "sulawesi" })).ok, true);
    assert.equal((await api.run("map.jumpRegion", { region: "invalid" })).ok, false);
    assert.equal((await api.run("map.setFilter", { mode: "lith", ageMin: 10, ageMax: 250, lithFilter: "plutonic_felsic", confFilter: "curated" })).ok, true);
    assert.equal((await api.run("map.setFilter", { mode: "bad" })).ok, false);
    assert.equal((await api.run("units.active", {})).ok, true);
    assert.equal((await api.run("waypoints.list", {})).data.count, 1);
    assert.equal((await api.run("waypoints.list", { bbox: [105.5, -3.0, 107.0, -1.5] })).data.count, 1);
    assert.equal((await api.run("waypoints.list", { bbox: [110, -3, 111, -2] })).data.count, 0);
    const pkg = await api.run("handoff.bboxPackage", {});
    assert.equal(pkg.ok, true);
    assert.equal(pkg.data.units_total_matching, 1);
    assert.equal(pkg.data.waypoints_count, 1);
    const bad = await api.run("unknown.cmd", {});
    assert.equal(bad.ok, false);

    // 19. Optional AI Chat module security & contract checks
    const chatSrc = readFileSync(join(ROOT, "app", "src", "chat_panel.ts"), "utf8");
    for (const sink of ["innerHTML", "outerHTML", "insertAdjacentHTML", "document.write"]) {
      assert.ok(!chatSrc.includes(sink), `chat_panel.ts must not contain DOM sink ${sink}`);
    }
    const chatMod = await import(join(tempDir, "chat_panel.mjs"));
    assert.equal(chatMod.validateEndpointUrl("https://openrouter.ai/api/v1/chat/completions").ok, true);
    assert.equal(chatMod.validateEndpointUrl("http://127.0.0.1:11434/v1").href, "http://127.0.0.1:11434/v1/chat/completions");
    assert.equal(chatMod.validateEndpointUrl("http://example.com/v1/chat/completions").ok, false);
    assert.equal(chatMod.validateEndpointUrl("https://user:pass@api.openai.com/v1").ok, false);
    assert.equal(chatMod.validateEndpointUrl("").empty, true);
    assert.equal(chatMod.validateEndpointUrl("https://bad host/v1").ok, false);
    assert.equal(chatMod.requiresApiKey(chatMod.validateEndpointUrl("https://openrouter.ai/api/v1/chat/completions")), true);
    assert.equal(chatMod.requiresApiKey(chatMod.validateEndpointUrl("http://127.0.0.1:11434/v1/chat/completions")), false);
    assert.equal(chatMod.isEndpointReady("https://openrouter.ai/api/v1/chat/completions", "", true), false);
    assert.equal(chatMod.isEndpointReady("https://openrouter.ai/api/v1/chat/completions", "sk-or-test", true), true);
    assert.equal(chatMod.isEndpointReady("http://127.0.0.1:11434/v1/chat/completions", "", true), true);
    assert.equal(chatMod.isEndpointReady("http://127.0.0.1:11434/v1/chat/completions", "", false), false);
    assert.ok(!chatSrc.includes("aiChatConsent"), "chat_panel.ts must not contain confusing consent checkbox");
    assert.equal(chatMod.toWireName("units.search"), "units_search");
    const built = chatMod.buildToolsPayload(api);
    assert.ok(built.tools.some((tool) => tool.function.name === "units_search"));
    assert.equal(built.wireToCmd.get("handoff_bboxPackage"), "handoff.bboxPackage");

    // Exercise safe DOM Markdown renderer (headings, lists, code fences, tables, inline formatting)
    const prevDoc = globalThis.document;
    const makeNode = (tag) => {
      const n = {
        tagName: tag.toUpperCase(),
        className: "",
        textContent: "",
        attrs: {},
        children: [],
        setAttribute(k, v) { this.attrs[k] = v; },
        appendChild(c) { this.children.push(c); return c; },
        append(...cs) { this.children.push(...cs); },
      };
      return n;
    };
    globalThis.document = {
      createElement: (tag) => makeNode(tag),
      createTextNode: (txt) => ({ nodeType: 3, textContent: String(txt) }),
    };
    try {
      const md = chatMod.renderMarkdown([
        "### Ringkasan Geologi",
        "",
        "**Granit Klabat** (`TRJkg`) berumur *Trias–Jura*.",
        "Baris kedua paragraf.",
        "",
        "- Wilayah: `babel`",
        "- Confidence: `curated`",
        "",
        "1. Langkah satu",
        "2. Langkah dua",
        "",
        "| Unit | Umur |",
        "| --- | --- |",
        "| TRJkg | 143–252 Ma |",
        "",
        "```json",
        "{\"unit\":\"TRJKG\"}",
        "```",
      ].join("\n"));
      const tags = md.children.map((c) => c.tagName);
      assert.ok(tags.includes("H4"));
      assert.ok(tags.includes("P"));
      assert.ok(tags.includes("UL"));
      assert.ok(tags.includes("OL"));
      assert.ok(tags.includes("DIV"));
      assert.ok(tags.includes("PRE"));
    } finally {
      globalThis.document = prevDoc;
    }
  }

  // 22. ESDM live overlays: clean WIUP + PT labels, strict WIUP×IPPKH filter, forest legend, all-layer click-identify & XSS escaping
  {
    const i18nEsdm = await import(join(tempDir, "i18n.mjs"));
    const prevEsdmLang = i18nEsdm.getLang();
    i18nEsdm.setLang("id");
    const esdmMod = await import(join(tempDir, "esdm_overlays.mjs"));
    const ids = esdmMod.ESDM_OVERLAYS.map((d) => d.id);
    assert.deepEqual(ids, ["wiup", "wiup_hutan", "wiup_ippkh", "ppkh", "hutan", "karst", "mineral", "nonlogam", "batubara", "panasbumi", "patahan", "gunungapi", "gempa", "cekungan", "wk_migas", "wkp", "fm_batubara", "gerakan_tanah", "tsunami", "geologi_ga", "cat", "tanah_lunak", "lempung"]);
    assert.equal(new Set(esdmMod.ESDM_OVERLAYS.map((d) => d.nameId)).size, ids.length, "nama layer harus unik");
    for (const def of esdmMod.ESDM_OVERLAYS) {
      assert.ok(def.legend.length >= 1, `missing legend for ${def.id}`);
      assert.ok(def.snapshotId && def.snapshotEn, `missing honest snapshot date for ${def.id}`);
      assert.ok(def.verifyUrl.startsWith("https://"), `missing verifyUrl for ${def.id}`);
    }
    const wiupUrl = esdmMod.buildOverlayTileUrl(esdmMod.ESDM_OVERLAYS.find((d) => d.id === "wiup"));
    assert.ok(wiupUrl.includes("size=512,512"));
    assert.ok(wiupUrl.includes("dynamicLayers="));
    assert.ok(decodeURIComponent(wiupUrl).includes("nama_usaha"), "WIUP tile URL must include PT company label expression");
    const ippkhUrl = esdmMod.buildOverlayTileUrl(esdmMod.ESDM_OVERLAYS.find((d) => d.id === "wiup_ippkh"));
    assert.ok(decodeURIComponent(ippkhUrl).includes("join_count > 0"), "WIUP×IPPKH tile URL must filter strictly to join_count > 0");

    const legHtmlId = esdmMod.renderActiveLegendHtml(["wiup_hutan"]);
    assert.ok(legHtmlId.includes("Kawasan Konservasi") && legHtmlId.includes("Hutan Lindung") && legHtmlId.includes("Areal Penggunaan Lain"));
    i18nEsdm.setLang("en");
    const legHtmlEn = esdmMod.renderActiveLegendHtml(["wiup_hutan"]);
    assert.ok(legHtmlEn.includes("Conservation Forest") && legHtmlEn.includes("Protection Forest"));
    i18nEsdm.setLang("id");

    // Mock fetch across all layers (including XSS payload & join_count=0 filtering)
    const prevFetch = globalThis.fetch;
    globalThis.fetch = async (url) => {
      const u = String(url);
      let body = {};
      if (u.includes("Join_WIUP_vs_IPPKH")) {
        body = {
          features: [
            { attributes: { badan_usah: "PT", nama_usaha: "ANEKA <script>TAMBANG</script>", komoditas: "EMAS", kegiatan: "OPERASI PRODUKSI", jenis_izin: "IUP", sk_iup: "171/1/IUP/PMDN/2020", kode_wiup: "3232012062014075", luas_sk: 6047, nama_kab: "BOGOR", nama_prov: "JAWA BARAT", join_count: 1, nama_ppkh: "Aneka Tambang, PT", no_ppkh: "SK.123/MENLHK/2023", luas_ppkh: 512.5, jenis_ppkh: "Tambang", status: "Aktif" } },
            { attributes: { badan_usah: "CV", nama_usaha: "TANPA PPKH", sk_iup: "999", kode_wiup: "111", join_count: 0 } },
          ],
        };
      } else if (u.includes("Overlay_WIUP_vs_Kawasan_Hutan")) {
        body = {
          features: [
            { attributes: { badan_usah: "PT", nama_usaha: "ANEKA TAMBANG TBK", komoditas: "EMAS", sk_iup: "171/1/IUP/PMDN/2020", kode_wiup: "3232012062014075", deskripsi: "Hutan Lindung", noskkws: "195/Kpts-II/2003" } },
          ],
        };
      } else if (u.includes("/Kawasan_Hutan/")) {
        body = { results: [{ attributes: { deskripsi: "Kawasan Konservasi", noskkws: "195/Kpts-II/2003", tglskkws: "2003-07-04" } }] };
      } else if (u.includes("Mineral_Logam")) {
        const rec = { attributes: { objectid: 1, namobj: "Besi Laterit Mengandung Sari", jnskom: "Besi Laterit", lbunsur: "Fe", statdiklgm: "Survei Tinjau", bjhhip: "1956562", remark: "Kadar Fe 11-12%" }, geometry: { x: 105.2, y: -5.3 } };
        body = { results: [rec], features: [rec] };
      } else if (u.includes("Potensi_Batubara")) {
        const rec = { attributes: { objectid: 2, namobj: "Batubara Reudeup", klsbb: "Kalori Rendah", statdikbb: "Operasi Produksi", totsdbb: "379.745", totcadbb: "153.88" }, geometry: { x: 96.4, y: 4.2 } };
        body = { results: [rec], features: [rec] };
      } else if (u.includes("Patahan_Aktif")) {
        const rec = { attributes: { objectid: 10, namobj: "Patahan Normal Lembang", klspthn: "Aktif", pjgpthn: "29", lokasi: "Bandung Barat" } };
        body = { results: [rec], features: [rec] };
      } else if (u.includes("KRB_Gunung_Api")) {
        const rec = { attributes: { objectid: 436, namobj: "SALAK", lcode: "0703", thterbit: "2018", remark: "Aliran piroklastik" } };
        body = { results: [rec], features: [rec] };
      } else if (u.includes("Izin_Pinjam_Pakai")) {
        body = { results: [{ attributes: { nama_ppkh: "Adidaya Tangguh, PT", no_ppkh: "SK.6132/2021", tgl_ppkh: "10/13/2021", luas_ppkh: "45.1", jenis_ppkh: "Tambang", status: "Aktif", tgl_berakh: "11/8/2024" } }] };
      } else if (u.includes("Bentang_Alam_Karst")) {
        body = { results: [{ attributes: { NAMOBJ: "KBAK_Tapin", KLSKBAK: "1", SKKBAK: "Permen ESDM No. 17 Tahun 2012" } }] };
      } else if (u.includes("Bukan_Logam")) {
        body = { results: [{ attributes: { namobj: "Kaolin Bukitlayang", jnskombl: "Kaolin", trekabl: "5824000", hipbl: "0" } }] };
      } else if (u.includes("Wilayah_Kerja_Panas_Bumi")) {
        body = { results: [{ attributes: { nama: "WKP JABOI", status_wil: "Ditetapkan Perubahan", tahap_wil: "Eksplorasi", luas: "6969" } }] };
      } else if (u.includes("Wilayah_Kerja_Migas")) {
        body = { results: [{ attributes: { NAMOBJ: "EAST AMBALAT", OPRBLK: "PT PHE <b>X</b>", EFFDAT: "5/25/2016", EXPDAT: "5/24/2046", STATUS: "EXPLORATION" } }] };
      } else if (u.includes("Formasi_Pembawa_Batubara")) {
        body = { results: [{ attributes: { NAMA_FORMA: "UNK", UMUR: "Neogen", SYMBOLS: "QTu" } }] };
      } else if (u.includes("Prakiraan_Gerakan_Tanah")) {
        body = { results: [{ attributes: { zona_perki: "Menengah", wilayah: "Jawa Barat" } }] };
      } else if (u.includes("KRB_Tsunami")) {
        body = { results: [{ attributes: { Unsur: "Kawasan Rawan Bencana Tsunami Rendah", "Tahun Terbit": "0", Provinsi: "Bali" } }] };
      } else if (u.includes("Geologi_Gunung_Api")) {
        body = { results: [{ attributes: { ga: "TANGKUBAN PERAHU", kb: "3", isb: "Cl", nsb: "Kerucut Lava Cijambu", remark: "Andesit porfiritik" } }] };
      } else if (u.includes("Cekungan_Air_Tanah")) {
        body = { results: [{ attributes: { NAMOBJ: "Kuningan", Q1: "445", Q2: "21", LOKASI: "Jawa Barat" } }] };
      } else if (u.includes("Tanah_Lunak")) {
        body = { results: [{ attributes: { jenis_tana: "Gambut", sifat_fisi: "Sangat Lunak" } }] };
      } else if (u.includes("Lempung_Bermasalah")) {
        body = { results: [{ attributes: { prov: "Banten" } }] };
      } else if (u.includes("Panas_Bumi")) {
        body = { results: [{ attributes: { namobj: "Alue Calong", klstmp: "Sedang", temprsv: "170", spekpb: "49", tdugapb: "-" } }] };
      } else if (u.includes("KRB_Gempa_Bumi")) {
        body = { results: [{ attributes: { "Pembagian Kawasan Rawan Bencana": "Kawasan Rawan Bencana Gempabumi Menengah", "Kawasan Berpotensi Terlanda Goncangan": "VII-VIII MMI" } }] };
      } else if (u.includes("Cekungan_Sedimen")) {
        body = { results: [{ attributes: { basin_name: "Woyla", stat2022: "Unexplored basin with no and/or limited data available", tec_exp: "Fore Arc", area_sqkm: "7070.4" } }] };
      }
      return { ok: true, status: 200, json: async () => body };
    };
    try {
      const view = { west: 106.4, south: -6.8, east: 106.8, north: -6.4, width: 1000, height: 700 };
      const groups = await esdmMod.queryActiveEsdmOverlays(106.56, -6.65, ids, view);
      assert.equal(groups.length, ids.length);
      const ippkhGroup = groups.find((g) => g.overlayId === "wiup_ippkh");
      assert.equal(ippkhGroup.items.length, 1, "WIUP×IPPKH must exclude join_count=0 permits");
      assert.ok(ippkhGroup.items[0].rows.some((r) => r.value === "SK.123/MENLHK/2023"));
      const hit = (id) => groups.find((g) => g.overlayId === id).items[0];
      const val = (id, label) => hit(id).rows.find((r) => r.label === label)?.value;
      assert.equal(val("ppkh", "Tanggal SK"), "2021-10-13", "tanggal M/D/YYYY dibaca sebagai ISO");
      assert.ok(hit("ppkh").warnBadge, "SK PPKH kedaluwarsa ditandai");
      assert.ok(hit("karst").subtitle.includes("bukan KBAK"), "kelas 1 tidak boleh terbaca sebagai KBAK");
      assert.equal(val("nonlogam", "Hipotetik"), undefined, "nilai nol tidak ditampilkan");
      assert.ok(val("nonlogam", "Tereka").endsWith("ton"));
      assert.ok(val("panasbumi", "Suhu reservoir").includes("170 °C"));
      assert.equal(hit("gempa").swatch, "#ffff00");
      assert.equal(hit("cekungan").subtitle, "Belum dieksplorasi, data terbatas");
      assert.ok(groups.every((g) => g.items.length > 0), "setiap layer punya pembaca atribut saat diklik");
      assert.equal(val("wk_migas", "Berakhir"), "2046-05-24", "kolom huruf besar tetap terbaca");
      assert.equal(hit("wk_migas").subtitle, "Eksplorasi");
      assert.equal(hit("wkp").subtitle, "Ditetapkan, perubahan · Eksplorasi");
      assert.equal(hit("fm_batubara").title, "Nama formasi tidak tercatat", "UNK tidak boleh tampil sebagai nama formasi");
      assert.equal(hit("gerakan_tanah").swatch, "#ffff00");
      assert.equal(hit("tsunami").title, "Rendah");
      assert.equal(val("tsunami", "Tahun terbit"), undefined, "tahun 0 berarti tidak dicatat");
      assert.equal(hit("geologi_ga").subtitle, "TANGKUBAN PERAHU · Lava");
      assert.equal(val("geologi_ga", "Pemerian batuan"), "Andesit porfiritik");
      assert.ok(val("cat", "Debit bebas Q1").startsWith("445 juta"));
      const html = esdmMod.renderEsdmResultsHtml(groups);
      assert.ok(!html.includes("<script>"), "ESDM overlay HTML must escape untrusted attributes");
      assert.ok(html.includes("SK.123/MENLHK/2023"));
      assert.ok(html.includes("Besi Laterit Mengandung Sari"));
      assert.ok(html.includes("Batubara Reudeup"));
      assert.ok(html.includes("Patahan Normal Lembang"));
      assert.ok(html.includes("KRB III"));

      // Test company prefix stripping + mining alias expansion ("PT Adaro", "PT. Antam", "PTBA")
      assert.deepEqual(esdmMod.buildCompanySearchTerms("PT Adaro"), ["ADARO"]);
      assert.deepEqual(esdmMod.buildCompanySearchTerms("PT. Aneka Tambang Tbk"), ["ANEKA TAMBANG"]);
      const antamTerms = esdmMod.buildCompanySearchTerms("PT Antam");
      assert.ok(antamTerms.includes("ANTAM") && antamTerms.includes("ANEKA TAMBANG"));
      assert.ok(esdmMod.buildCompanySearchTerms("PTBA").includes("BUKIT ASAM"));

      // Test unified ESDM catalog search + full cross-layer WIUP dossier
      const searchHits = await esdmMod.searchEsdmCatalog("ANEKA TAMBANG");
      assert.ok(searchHits.some((h) => h.kind === "wiup" && h.kodeWiup === "3232012062014075"));
      assert.ok(searchHits.some((h) => h.kind === "mineral"));
      const mockUnits = [{
        unit_id: "jawa:Qve", symbol: "Qve", formation: "Gunungapi Endut", region: "jawa",
        lith_class: "volcanic", lith_detail: "Andesit", age_top_ma: 0.01, age_base_ma: 2.58,
        interval_top: "Pleistosen", interval_base: "Pleistosen", color_hex: "#f7d08a",
        confidence: "auto", polygons: 2, area_km2: 120, bbox: [106.4, -6.8, 106.7, -6.5],
      }];
      // Mock polygon geometry for WIUP dossier query
      const prevFetch2 = globalThis.fetch;
      globalThis.fetch = async (url) => {
        const u = String(url);
        if (u.includes("Join_WIUP_vs_IPPKH")) {
          return {
            ok: true, status: 200, json: async () => ({
              features: [{
                attributes: { badan_usah: "PT", nama_usaha: "ANEKA TAMBANG TBK", komoditas: "EMAS", kegiatan: "OPERASI PRODUKSI", jenis_izin: "IUP", sk_iup: "171/1/IUP/PMDN/2020", kode_wiup: "3232012062014075", luas_sk: 6047, nama_kab: "BOGOR", nama_prov: "JAWA BARAT", join_count: 1, no_ppkh: "SK.1123/MENLHK/2022", luas_ppkh: 22.38, status: "Aktif" },
                geometry: { rings: [[[106.5, -6.7], [106.6, -6.7], [106.6, -6.6], [106.5, -6.6], [106.5, -6.7]]] },
              }],
            }),
          };
        }
        return prevFetch2(url);
      };
      const dossier = await esdmMod.fetchWiupDossier("3232012062014075", mockUnits);
      assert.equal(dossier.forestZones[0].label, "Hutan Lindung");
      assert.equal(dossier.geologyUnits[0].formation, "Gunungapi Endut");
      assert.ok(dossier.polygon && dossier.bbox);
      const dHtml = esdmMod.renderWiupDossierHtml(dossier);
      assert.ok(dHtml.includes("PT ANEKA TAMBANG TBK") && dHtml.includes("Hutan Lindung") && dHtml.includes("Gunungapi Endut"));

      // Tumpukan & sesi: yang terakhir dinyalakan paling atas; opasitas per layer; pulih setelah muat ulang
      localStorage.setItem("geoatlas.session.v1", JSON.stringify({ overlays: [{ id: "hutan", opacity: 40 }, { id: "layer-lama", opacity: 50 }] }));
      const mapO = mkMap([], [], []);
      const ov = esdmMod.createEsdmOverlays(mapO, () => {});
      assert.deepEqual(ov.activeIds(), ["hutan"], "overlay tersimpan dipulihkan, id asing dilewati");
      ov.toggle("wiup", true);
      ov.toggle("hutan", true);
      assert.deepEqual(ov.activeIds(), ["wiup", "hutan"]);
      const savedOv = JSON.parse(localStorage.getItem("geoatlas.session.v1")).overlays;
      assert.deepEqual(savedOv, [{ id: "wiup", opacity: 78 }, { id: "hutan", opacity: 40 }]);

      // Kehutanan 2026: tile URL memakai Planologi Kehutanan (CORS + aktif), query tetap ke serviceUrl
      assert.ok(esdmMod.buildOverlayTileUrl(esdmMod.ESDM_OVERLAYS.find((d) => d.id === "hutan")).includes("geoportal.planologi.kehutanan.go.id"));
      assert.ok(esdmMod.buildOverlayTileUrl(esdmMod.ESDM_OVERLAYS.find((d) => d.id === "ppkh")).includes("PPKH_AR_50K_012026"));
      assert.ok(esdmMod.buildOverlayTileUrl(esdmMod.ESDM_OVERLAYS.find((d) => d.id === "wiup"), 2).includes("_r=2"));

      // Fallback identify PPKH ke Planologi Kehutanan (PPKH_OPNTEKS_AR_50K) saat gis1 ESDM kosong/gangguan
      const prevFetchPpkh = globalThis.fetch;
      globalThis.fetch = async (url) => {
        const u = String(url);
        if (u.includes("Izin_Pinjam_Pakai")) return { ok: false, status: 500, json: async () => ({}) };
        if (u.includes("PPKH_OPNTEKS_AR_50K")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              results: [{
                attributes: {
                  "Nama Pengguna": "Arkara Prathama Energi, PT",
                  "Nomor SK PPKH": "NOMOR 205 TAHUN 2025",
                  "Tanggal SK PPKH": "4/30/2025",
                  "Luas PPKH (Ha)": "329.2",
                  Penggunaan: "Batubara",
                  "Kabupaten Kota": "Kab. Kutai Timur",
                  "Kode Provinsi": "Kalimantan Timur",
                },
              }],
            }),
          };
        }
        return { ok: true, status: 200, json: async () => ({ results: [] }) };
      };
      try {
        const ppkhDef = esdmMod.ESDM_OVERLAYS.find((d) => d.id === "ppkh");
        const ppkhFb = await esdmMod.querySingleOverlayAtPoint(ppkhDef, 117.3, 0.5, view);
        assert.equal(ppkhFb.items.length, 1, "PPKH harus fallback ke Planologi Kehutanan saat gis1 gagal");
        assert.equal(ppkhFb.items[0].title, "Arkara Prathama Energi, PT");
        assert.ok(ppkhFb.items[0].rows.some((r) => r.label === "Tanggal SK" && r.value === "2025-04-30"));
        assert.ok(ppkhFb.items[0].rows.some((r) => r.label === "No. SK" && r.value === "NOMOR 205 TAHUN 2025"));
      } finally {
        globalThis.fetch = prevFetchPpkh;
      }

      // Status per layer: minZoom, progres tile (sourcedataloading/sourcedata/sourcedataabort), error + retry
      ov.toggle("gerakan_tanah", true);
      assert.equal(ov.statusOf("gerakan_tanah").kind, "zoom", "zoom 5 < minZoom 7 harus berstatus zoom");
      assert.ok(esdmMod.formatOverlayStatusHtml("gerakan_tanah", ov.statusOf("gerakan_tanah")).includes("Perbesar ke zoom 7"));

      for (const fn of mapO.handlers.sourcedataloading ?? []) {
        fn({ sourceId: "esdm-src-wiup", tile: { tileID: { key: "t1" } } });
        fn({ sourceId: "esdm-src-wiup", tile: { tileID: { key: "t2" } } });
        fn({ sourceId: "esdm-src-wiup", tile: { tileID: { key: "t3" } } });
      }
      for (const fn of mapO.handlers.sourcedata ?? []) fn({ sourceId: "esdm-src-wiup", tile: { tileID: { key: "t1" }, state: "loaded" } });
      for (const fn of mapO.handlers.sourcedataabort ?? []) fn({ sourceId: "esdm-src-wiup", tile: { tileID: { key: "t3" } } });
      const loadSt = ov.statusOf("wiup");
      assert.equal(loadSt.kind, "loading");
      assert.equal(loadSt.done, 1);
      assert.equal(loadSt.total, 2);
      assert.ok(esdmMod.formatOverlayStatusHtml("wiup", loadSt).includes("Memuat 1/2 tile"));

      for (const fn of mapO.handlers.error ?? []) fn({ sourceId: "esdm-src-wiup", tile: { tileID: { key: "t2" } } });
      const errSt = ov.statusOf("wiup");
      assert.equal(errSt.kind, "error");
      const errHtml = esdmMod.formatOverlayStatusHtml("wiup", errSt);
      assert.ok(errHtml.includes("data-esdm-retry=\"wiup\"") && errHtml.includes("Coba lagi"));

      ov.retry("wiup");
      assert.notEqual(ov.statusOf("wiup").kind, "error", "retry harus mereset status galat");

      ov.clearAll();
      assert.equal(ov.count(), 0);
      assert.deepEqual(JSON.parse(localStorage.getItem("geoatlas.session.v1")).overlays, []);
      localStorage.removeItem("geoatlas.session.v1");
    } finally {
      globalThis.fetch = prevFetch;
      i18nEsdm.setLang(prevEsdmLang);
    }
  }

  // 23. Penampang, struktur, waypoint dipDirectionText, & PMTiles section_geology helpers
  {
    const i18nS = await import(join(tempDir, "i18n.mjs"));
    const prevL = i18nS.getLang();
    const secMod = await import(join(tempDir, "section_model.mjs"));
    const trMod = await import(join(tempDir, "transect.mjs"));
    const wpMod = await import(join(tempDir, "waypoints.mjs"));
    const geoMod = await import(join(tempDir, "section_geology.mjs"));

    // structureKind & defaultFaultDip
    assert.equal(secMod.structureKind({ line_type: "Sesar Lembang" }), "fault");
    assert.equal(secMod.structureKind({ line_type: "Kontak Intrusi / Sesar" }), "contact");
    assert.equal(secMod.structureKind({ type: "kelurusan" }), "lineament");
    assert.equal(secMod.structureKind({ line_type: "Antiklin" }), "fold");
    assert.equal(secMod.structureKind({ line_type: "Sinklin" }), "fold");
    assert.equal(secMod.structureKind({}), null);

    assert.equal(secMod.defaultFaultDip("Sesar naik"), 30);
    assert.equal(secMod.defaultFaultDip("Thrust fault"), 30);
    assert.equal(secMod.defaultFaultDip("Sesar mendatar"), 90);
    assert.equal(secMod.defaultFaultDip("Strike-slip"), 90);
    assert.equal(secMod.defaultFaultDip("Sesar normal"), 60);

    // apparentDip 0° (bidang datar selalu 0°) & fillLandSliverGaps
    assert.equal(secMod.apparentDip(0, 0, 90), 0);
    assert.equal(secMod.apparentDip(0, null, 45), 0);
    assert.equal(secMod.apparentDip(90, 10, 90), 90);
    const land = (sym, elevM = 120) => ({ symbol: sym, label: sym, color: "#aaa", lithClass: "volcanic", ageBaseMa: 2, ageTopMa: 0, elevM });
    const sea = (elevM = 120) => ({ symbol: secMod.SEA_SYMBOL, label: "Laut", color: "#bae6fd", lithClass: "unconsolidated", ageBaseMa: 0.01, ageTopMa: 0, elevM });
    const filled = secMod.fillLandSliverGaps([sea(0), land("Qvu"), sea(150), sea(140), land("Tm"), sea(0), sea(0), sea(0), sea(0), land("Qvu"), sea(0)]);
    assert.equal(filled[0].symbol, secMod.SEA_SYMBOL, "laut di ujung tetap laut");
    assert.equal(filled[2].symbol, "Qvu", "celah sliver darat kiri ikut tetangga kiri");
    assert.equal(filled[3].symbol, "Tm", "celah sliver darat kanan ikut tetangga kanan");
    assert.equal(filled[5].symbol, secMod.SEA_SYMBOL, "celah lebar di elevasi 0 tetap laut");
    assert.equal(filled[10].symbol, secMod.SEA_SYMBOL, "laut di ujung akhir tetap laut");

    // dipDirectionText (ID & EN: datar, tegak, miring dengan arah kompas)
    i18nS.setLang("id");
    assert.ok(wpMod.dipDirectionText(30, 0).includes("mendatar"));
    assert.ok(wpMod.dipDirectionText(30, 90).includes("tegak"));
    assert.equal(wpMod.dipDirectionText(0, 45), "Dip 45° ke arah 090° (T)");
    i18nS.setLang("en");
    assert.ok(wpMod.dipDirectionText(30, 0).toLowerCase().includes("horizontal"));
    assert.ok(wpMod.dipDirectionText(30, 90).toLowerCase().includes("vertical"));
    assert.equal(wpMod.dipDirectionText(0, 45), "Dips 45° toward 090° (E)");
    i18nS.setLang(prevL);

    // azimuthAt pada lintasan berbelok (timur lalu selatan)
    const bent = [{ lng: 107.0, lat: -7.0 }, { lng: 108.0, lat: -7.0 }, { lng: 108.0, lat: -8.0 }];
    const az1 = trMod.azimuthAt(bent, 0.2);
    const az2 = trMod.azimuthAt(bent, 0.8);
    assert.ok(Math.abs(az1 - 90) < 2, `expected ~90, got ${az1}`);
    assert.ok(Math.abs(az2 - 180) < 2, `expected ~180, got ${az2}`);

    // findStructureIntersections: sesar & lipatan tercatat, kontak/kelurusan diabaikan, jarak < 3% didedup
    const linePts = [{ lng: 107.0, lat: -7.0 }, { lng: 108.0, lat: -7.0 }];
    const totKm = trMod.computeTransectStats(linePts).totalKm;
    const tileLines = [
      { props: { line_type: "Sesar Lembang" }, parts: [[[107.25, -7.2], [107.25, -6.8]]] },
      { props: { line_type: "Sesar dekat" }, parts: [[[107.26, -7.2], [107.26, -6.8]]] }, // < 3% -> dedup
      { props: { line_type: "Kontak Intrusi / Sesar" }, parts: [[[107.5, -7.2], [107.5, -6.8]]] }, // contact -> skip
      { props: { line_type: "Kelurusan" }, parts: [[[107.6, -7.2], [107.6, -6.8]]] }, // lineament -> skip
      { props: { line_type: "Antiklin" }, parts: [[[107.75, -7.2], [107.75, -6.8]]] }, // fold -> keep
    ];
    const hits = trMod.findStructureIntersections(tileLines, linePts, totKm);
    assert.equal(hits.length, 2);
    assert.equal(hits[0].type, "Sesar Lembang");
    assert.equal(hits[1].type, "Lipatan");
    assert.ok(Math.abs(hits[0].frac - 0.25) < 0.02);
    assert.ok(Number.isFinite(hits[0].strikeAz));

    // insideRings (termasuk lubang) & pickZoom
    const outer = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }];
    const hole = [{ x: 30, y: 30 }, { x: 70, y: 30 }, { x: 70, y: 70 }, { x: 30, y: 70 }];
    assert.equal(geoMod.insideRings([outer], 50, 50), true);
    assert.equal(geoMod.insideRings([outer], 150, 50), false);
    assert.equal(geoMod.insideRings([outer, hole], 50, 50), false, "titik di dalam lubang poligon harus false");
    assert.equal(geoMod.insideRings([outer, hole], 15, 15), true, "titik di antara cincin luar dan lubang harus true");

    const shortLine = [{ lng: 107.6, lat: -6.9 }, { lng: 107.62, lat: -6.91 }];
    assert.equal(geoMod.pickZoom(shortLine), 12);
    const wideLine = trMod.samplePointsAlongLine([{ lng: 95.3, lat: 5.5 }, { lng: 140.7, lat: -2.5 }], 60);
    assert.ok(geoMod.pickZoom(wideLine) >= 6 && geoMod.pickZoom(wideLine) <= 7, `unexpected wide zoom: ${geoMod.pickZoom(wideLine)}`);
  }

  // 24. Play Store Field Mode (?mode=field): URL detection, GPS tracklog filtering, distance, transect sampling, GPX
  {
    const fieldMod = await import(join(tempDir, "field_mode.mjs"));
    assert.equal(fieldMod.isFieldModeUrl("?mode=field"), true);
    assert.equal(fieldMod.isFieldModeUrl("?mode=field&source=pwa"), true);
    assert.equal(fieldMod.isFieldModeUrl(""), false);
    assert.equal(fieldMod.isFieldModeUrl("?mode=desktop"), false);

    let pts = [];
    // Reject noisy GPS (>65 m accuracy)
    pts = fieldMod.appendTrackPoint(pts, { lat: -6.2, lng: 106.8, acc: 120, alt: 50 }, 8, "2026-12-22T01:00:00Z");
    assert.equal(pts.length, 0);
    // Accept first valid point
    pts = fieldMod.appendTrackPoint(pts, { lat: -6.2, lng: 106.8, acc: 6, alt: 50 }, 8, "2026-12-22T01:00:05Z");
    assert.equal(pts.length, 1);
    // Skip jitter (< 8 m)
    pts = fieldMod.appendTrackPoint(pts, { lat: -6.20001, lng: 106.80001, acc: 5, alt: 51 }, 8, "2026-12-22T01:00:10Z");
    assert.equal(pts.length, 1);
    // Accept movement > 100 m
    pts = fieldMod.appendTrackPoint(pts, { lat: -6.202, lng: 106.8, acc: 5, alt: 55 }, 8, "2026-12-22T01:01:00Z");
    assert.equal(pts.length, 2);
    const distKm = fieldMod.trackDistanceKm(pts);
    assert.ok(distKm > 0.2 && distKm < 0.25, `unexpected track distance: ${distKm}`);

    const sampled = fieldMod.sampleTrackForTransect(pts, 12);
    assert.deepEqual(sampled, [{ lng: 106.8, lat: -6.2 }, { lng: 106.8, lat: -6.202 }]);
    const gpx = fieldMod.trackToGpx(pts, "Lintasan <A&B>");
    assert.ok(gpx.includes("<name>Lintasan &lt;A&amp;B&gt;</name>"));
    assert.ok(gpx.includes('lat="-6.2000000" lon="106.8000000"'));
    assert.ok(gpx.includes("<ele>50.0</ele>"));
  }

  // Ukuran huruf hanya lewat token --fs-*, supaya skala tidak pecah lagi
  const rawSizes = readFileSync(new URL("../app/src/style.css", import.meta.url), "utf8").match(/font-size: *[\d.]+px/g);
  assert.equal(rawSizes, null, "font-size harus memakai token --fs-*");
  console.log("✓ app contracts PASS (real module imports: UTM, i18n parity, searchNationalIndex, transect math, state roundtrip, field package, SHP/ZIP parsing, waypoints, layers, session, PWA install, OrebitCommands, AIChat, ESDM overlays, FieldMode)");
} finally {
  if (!keepDir) rmSync(tempDir, { recursive: true, force: true });
}
