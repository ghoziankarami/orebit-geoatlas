// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Orebit (Ghozian Islam Karami)
import { showExplainSite } from "./explain";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { Protocol } from "pmtiles";
import "./style.css";
import { renderAbout } from "./about";
import { BASEMAPS, CONFIG, REGIONS, type BasemapId } from "./config";
import { formatCoordReadout } from "./coords";
import { hideDetail, showDetail, showIndexUnitDetail } from "./detail";
import { getLang, setLang, t, type Key } from "./i18n";
import { initInstall } from "./install";
import { initOffline } from "./offline";
import {
  addGeologyLayers,
  applyGeologyFilters,
  highlight,
  hoverUnit,
  isFineZoom,
  QUERY_LAYERS,
  setColorMode,
  setLinesVisible,
  styleReady,
  LINE_COLOR,
} from "./layers";
import { renderLegend } from "./legend";
import { getLoadedNationalUnits, initSearch, loadNationalIndex, type NationalUnit } from "./search";
import { readState, writeState, type ConfidenceFilter } from "./state";
import { ERA_PRESETS, intervalName } from "./timescale";
import { createTransectController } from "./transect";
import { structureKind } from "./section_model";
import { createGps } from "./gps";
import { attitudeText, createWaypoints, drawWpIcon, hasAttitude, isHorizontal, isVertical, KIND_COLOR, kindOf, STRUCT_COLOR, WP_LAYER } from "./waypoints";
import { createFieldPackage } from "./field_package";
import { loadSession, restoreHashIfEmpty, saveSession } from "./session";
import { createShpImportController } from "./shp_import";
import { esc } from "./detail";
import {
  createEsdmOverlays,
  ESDM_OVERLAYS,
  fetchEsdmFeatureBbox,
  fetchWiupDossier,
  queryActiveEsdmOverlays,
  renderEsdmResultsHtml,
  renderWiupDossierHtml,
  type EsdmSearchResult,
} from "./esdm_overlays";
import { initGeoAtlasCommands } from "./commands";
import { initGeoAtlasChat, type GeoAtlasChatApi } from "./chat_panel";
import { initFieldMode, type FieldModeController } from "./field_mode";

const sessionRestored = restoreHashIfEmpty();
const state = readState();
setLang(state.lang ?? getLang());

maplibregl.addProtocol("pmtiles", new Protocol().tile);

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const isMobile = () => matchMedia("(max-width: 760px)").matches;

const map = new maplibregl.Map({
  container: "map",
  style: BASEMAPS[state.basemap] ?? CONFIG.basemapStyle,
  // Tanpa posisi di URL atau sesi: seluruh Indonesia di area yang tidak tertutup panel.
  bounds: REGIONS[0].bbox,
  fitBoundsOptions: { padding: isMobile() ? { top: 60, right: 12, bottom: 130, left: 12 } : { top: 70, right: 24, bottom: 60, left: innerWidth > 1060 ? 372 : 24 } },
  pitch: state.view3d ? 55 : 0,
  bearing: 0,
  maxPitch: 75,
  maxTileCacheSize: 512,
  canvasContextAttributes: { preserveDrawingBuffer: true },
  // Lintang cukup lega (-60..55) agar HP potret dapat memuat seluruh Indonesia dari Sumatra hingga Papua tanpa dipotong maxBounds.
  maxBounds: [[50, -60], [180, 55]],
  hash: "map",
  dragRotate: true,
  touchPitch: true,
  attributionControl: false,
});

// Ketahanan terhadap kegagalan tile eksternal tanpa memutus UI utama
let degradedWarned = false;
map.on("error", (ev) => {
  const errMsg = String((ev as { error?: { message?: string } })?.error?.message ?? "");
  if (!degradedWarned && /tile|pmtiles|fetch|network|404|50/i.test(errMsg)) {
    degradedWarned = true;
    toast(t("tileDegraded"));
  }
});

// Garis kemajuan tipis selama tile dimuat; ditunda supaya tidak berkedip pada pemuatan singkat.
const mapBusy = $("mapBusy");
let busyTimer = 0;
map.on("dataloading", () => {
  busyTimer ||= window.setTimeout(() => (mapBusy.hidden = false), 350);
});
map.on("idle", () => {
  window.clearTimeout(busyTimer);
  busyTimer = 0;
  mapBusy.hidden = true;
});

// ---------- Kontrol peta kustom ----------
const scale = new maplibregl.ScaleControl({ unit: "metric", maxWidth: 96 });
$("scaleSlot").append(scale.onAdd(map));

$("zoomIn").addEventListener("click", () => map.zoomIn());
$("zoomOut").addEventListener("click", () => map.zoomOut());

function ensureTerrainSource(): boolean {
  try {
    if (!styleReady(map)) return false;
    if (map.getSource("terrain-dem")) return true;
    map.addSource("terrain-dem", {
      type: "raster-dem",
      url: "https://tiles.mapterhorn.com/tilejson.json",
    });
    const labelLayer = map.getStyle().layers?.find((layer) => layer.type === "symbol")?.id;
    map.addLayer(
      {
        id: "terrain-hillshade",
        type: "hillshade",
        source: "terrain-dem",
        layout: { visibility: "none" },
        paint: {
          "hillshade-exaggeration": 0.48,
          "hillshade-illumination-direction": 315,
          "hillshade-illumination-anchor": "map",
          "hillshade-shadow-color": "rgba(25, 43, 49, 0.34)",
          "hillshade-highlight-color": "rgba(255, 255, 255, 0.16)",
          "hillshade-accent-color": "rgba(37, 57, 62, 0.2)",
        },
      },
      labelLayer,
    );
    return true;
  } catch {
    return false;
  }
}

function bringHillshadeAboveGeology() {
  if (!styleReady(map)) return;
  const labelLayer = map.getStyle().layers?.find((layer) => layer.type === "symbol")?.id;
  if (map.getLayer("terrain-hillshade") && labelLayer) map.moveLayer("terrain-hillshade", labelLayer);
}

function setTopography(visible: boolean) {
  $("topographyToggle").setAttribute("aria-pressed", String(visible));
  $("terrainAttribution").hidden = !visible && !state.view3d;
  if (ensureTerrainSource() && map.getLayer("terrain-hillshade")) {
    map.setLayoutProperty("terrain-hillshade", "visibility", visible ? "visible" : "none");
  }
}

let terrainTransition = 0;
function set3D(enabled: boolean) {
  const transitionId = ++terrainTransition;
  map.stop();
  const ready = ensureTerrainSource();
  if (enabled) {
    state.topo = true;
    setTopography(true);
    if (ready) {
      const animate = () => {
        if (transitionId !== terrainTransition) return;
        try {
          map.setTerrain({ source: "terrain-dem", exaggeration: 1.6 });
          map.easeTo({ pitch: 58, bearing: 0, duration: 1100, essential: true });
        } catch {
          // Style belum siap
        }
      };
      if (map.isSourceLoaded("terrain-dem")) animate();
      else {
        let done = false;
        let fallback = 0;
        const cleanup = () => {
          if (done) return;
          done = true;
          map.off("sourcedata", startWhenReady);
          window.clearTimeout(fallback);
        };
        const startWhenReady = (event: maplibregl.MapSourceDataEvent) => {
          if (transitionId !== terrainTransition) {
            cleanup();
            return;
          }
          if (event.sourceId === "terrain-dem" && map.isSourceLoaded("terrain-dem")) {
            cleanup();
            animate();
          }
        };
        map.on("sourcedata", startWhenReady);
        fallback = window.setTimeout(() => {
          if (transitionId !== terrainTransition) {
            cleanup();
            return;
          }
          cleanup();
          state.view3d = false;
          $("terrainView").setAttribute("aria-pressed", "false");
          $("planView").setAttribute("aria-pressed", "true");
          syncOrientationControls();
          map.easeTo({ pitch: 0, duration: 500, essential: true });
          writeState(state);
          toast(t("terrainFail"));
        }, 7000);
      }
    }
  } else if (ready) {
    const flatten = () => {
      try {
        if (transitionId === terrainTransition && styleReady(map)) map.setTerrain(null);
      } catch {
        // Style belum siap
      }
    };
    if (map.getPitch() < 0.5) flatten();
    else {
      map.once("moveend", flatten);
      map.easeTo({ pitch: 0, bearing: 0, duration: 850, essential: true });
    }
  }
  $("terrainView").setAttribute("aria-pressed", String(enabled));
  $("planView").setAttribute("aria-pressed", String(!enabled));
  $("terrainAttribution").hidden = !enabled && !state.topo;
  state.view3d = enabled;
  writeState(state);
  syncOrientationControls();
  if (enabled && map.getZoom() < 6) toast(t("terrainZoomHint"));
}

$("planView").addEventListener("click", () => set3D(false));
$("terrainView").addEventListener("click", () => set3D(true));
function syncOrientationControls() {
  $<HTMLButtonElement>("tiltUp").disabled = !state.view3d;
  $<HTMLButtonElement>("tiltDown").disabled = !state.view3d;
  $("mapControls").classList.toggle("is-3d", state.view3d);
  document.documentElement.style.setProperty("--detail-top", state.view3d ? "106px" : "64px");
}
const rotateBy = (degrees: number) => map.easeTo({ bearing: map.getBearing() + degrees, duration: 420, essential: true });
const resetNorthAndTilt = () => {
  pushViewHistory();
  map.easeTo({ bearing: 0, pitch: state.view3d ? 50 : 0, duration: 500, essential: true });
};
$("rotateLeft").addEventListener("click", () => rotateBy(-30));
$("rotateRight").addEventListener("click", () => rotateBy(30));
$("resetNorth").addEventListener("click", resetNorthAndTilt);
$("compassNorthBtn").addEventListener("click", () => {
  pushViewHistory();
  map.easeTo({ bearing: 0, pitch: 0, duration: 500, essential: true });
});
$("tiltUp").addEventListener("click", () => {
  if (state.view3d) map.easeTo({ pitch: Math.min(70, map.getPitch() + 8), duration: 420, essential: true });
});
$("tiltDown").addEventListener("click", () => {
  if (state.view3d) map.easeTo({ pitch: Math.max(28, map.getPitch() - 8), duration: 420, essential: true });
});
map.on("rotate", () => {
  const rot = "rotate(" + -map.getBearing() + "deg)";
  $("resetNorth").style.transform = rot;
  $("compassArrow").style.transform = rot;
});

// ---------- Riwayat Navigasi Kamera (Back / Previous View) ----------
interface CameraSnapshot {
  center: [number, number];
  zoom: number;
  bearing: number;
  pitch: number;
}
const viewHistory: CameraSnapshot[] = [];
let suppressHistoryCapture = false;

function captureCurrentCamera(): CameraSnapshot {
  const c = map.getCenter();
  return {
    center: [Number(c.lng.toFixed(4)), Number(c.lat.toFixed(4))],
    zoom: Number(map.getZoom().toFixed(2)),
    bearing: Number(map.getBearing().toFixed(1)),
    pitch: Number(map.getPitch().toFixed(1)),
  };
}

function pushViewHistory() {
  if (suppressHistoryCapture) return;
  const snap = captureCurrentCamera();
  const last = viewHistory[viewHistory.length - 1];
  if (
    last &&
    Math.abs(last.center[0] - snap.center[0]) < 0.005 &&
    Math.abs(last.center[1] - snap.center[1]) < 0.005 &&
    Math.abs(last.zoom - snap.zoom) < 0.08
  ) {
    return;
  }
  viewHistory.push(snap);
  if (viewHistory.length > 25) viewHistory.shift();
  $<HTMLButtonElement>("navBack").disabled = viewHistory.length === 0;
}

map.on("dragstart", pushViewHistory);
map.on("zoomstart", (e) => {
  if (e.originalEvent) pushViewHistory();
});

$("navBack").addEventListener("click", () => {
  const prev = viewHistory.pop();
  $<HTMLButtonElement>("navBack").disabled = viewHistory.length === 0;
  if (!prev) return;
  suppressHistoryCapture = true;
  map.easeTo({
    center: prev.center,
    zoom: prev.zoom,
    bearing: prev.bearing,
    pitch: prev.pitch,
    duration: 650,
    essential: true,
  });
  map.once("moveend", () => {
    suppressHistoryCapture = false;
  });
});
$("topographyToggle").addEventListener("click", () => {
  state.topo = !state.topo;
  setTopography(state.topo);
  writeState(state);
  $("toolsMenu").removeAttribute("open");
});

const toolsMenu = $<HTMLDetailsElement>("toolsMenu");
document.addEventListener("pointerdown", (event) => {
  if (toolsMenu.open && !toolsMenu.contains(event.target as Node)) toolsMenu.open = false;
});

let toastTimer: number | undefined;
function toast(msg: string) {
  const el = $("toast");
  el.textContent = msg;
  el.hidden = false;
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    el.hidden = true;
  }, 2600);
}

// ---------- Basemap Switcher ----------
function syncBasemapButtons() {
  document.querySelectorAll<HTMLButtonElement>("#basemapGroup button").forEach((b) => {
    b.setAttribute("aria-pressed", String(b.dataset.base === state.basemap));
  });
  $("satAttribution").hidden = state.basemap !== "satellite";
}

function setupGeologyOnMap() {
  ensureTerrainSource();
  if (state.view3d) state.topo = true;
  addGeologyLayers(map);
  bringHillshadeAboveGeology();
  if (state.topo) setTopography(true);
  if (state.view3d) set3D(true);
  setColorMode(map, state.mode);
  applyFiltersToMap();
  setLinesVisible(map, state.lines);
  // Naikkan label satelit dulu: overlay memakai layer di atasnya sebagai patokan posisi
  if (map.getLayer("sat-labels")) map.moveLayer("sat-labels");
  transect.refresh();
  shpImport.refresh();
  esdmOverlays.refresh();
  syncOrientationControls();
  $("opacityValue").textContent = state.geologyOpacity + "%";
  // Label tempat satelit tetap di atas geologi agar terbaca di lapangan.
  if (map.getLayer("sat-labels")) map.moveLayer("sat-labels");
  gps.refresh();
  wp.refresh();
  fieldMode?.refresh();
}

let preSatGeologyOpacity: number | null = null;
function switchBasemap(nextBase: BasemapId) {
  if (nextBase === state.basemap) return;
  const prevBase = state.basemap;
  state.basemap = nextBase;
  if (nextBase === "topo") state.topo = true;
  // Saat berpindah ke Satelit dengan opasitas geologi tinggi, turunkan ke 35% agar citra satelit langsung tampak.
  if (nextBase === "satellite" && state.geologyOpacity > 40) {
    preSatGeologyOpacity = state.geologyOpacity;
    setGeologyOpacityValue(35, false);
    toast(t("satOpacityToast"));
  } else if (prevBase === "satellite" && nextBase !== "satellite" && preSatGeologyOpacity !== null) {
    if (state.geologyOpacity === 35) setGeologyOpacityValue(preSatGeologyOpacity, false);
    preSatGeologyOpacity = null;
  }
  syncBasemapButtons();
  writeState(state);
  toolsMenu.open = false;
  // Daftarkan sebelum setStyle: gaya objek (satelit) bisa memicu style.load seketika.
  map.once("style.load", setupGeologyOnMap);
  map.setStyle(BASEMAPS[nextBase]);
}

document.querySelectorAll<HTMLButtonElement>("#basemapGroup button").forEach((b) => {
  b.addEventListener("click", () => {
    switchBasemap((b.dataset.base as BasemapId) || "light");
  });
});

// ---------- Ekspor PNG & PDF Publikasi ----------
function composeExport(): HTMLCanvasElement {
  const source = map.getCanvas();
  const mapEl = map.getContainer();
  const scaleRatio = source.width / mapEl.clientWidth;
  const mapWidth = mapEl.clientWidth;
  const mapHeight = mapEl.clientHeight;
  const legendWidth = 310;
  const headerHeight = 96;
  const footerHeight = 122;
  const layoutWidth = mapWidth + legendWidth;
  const legend = $("legend");
  const isEn = getLang() === "en";
  const geoOn = state.geologyOpacity > 0;
  const items = geoOn ? [...legend.querySelectorAll("li")] : [];
  const activeEsdmDefs = esdmOverlays
    .activeIds()
    .reverse() // legenda mengikuti tumpukan: teratas dulu
    .map((id) => ESDM_OVERLAYS.find((d) => d.id === id))
    .filter((d): d is (typeof ESDM_OVERLAYS)[number] => Boolean(d));

  const out = document.createElement("canvas");
  out.width = Math.round(layoutWidth * scaleRatio);
  out.height = Math.round((mapHeight + headerHeight + footerHeight) * scaleRatio);
  const ctx = out.getContext("2d");
  if (!ctx) throw new Error("Canvas tidak tersedia");
  ctx.scale(scaleRatio, scaleRatio);
  ctx.fillStyle = "#f4f6f4";
  ctx.fillRect(0, 0, layoutWidth, mapHeight + headerHeight + footerHeight);

  // Header blok judul, tanggal, daftar data aktif, koordinat & skala aproksimasi
  ctx.fillStyle = "#102f37";
  ctx.fillRect(0, 0, layoutWidth, headerHeight);
  const now = new Date();
  const isoDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const niceDate = now.toLocaleDateString(isEn ? "en-GB" : "id-ID", { day: "2-digit", month: "short", year: "numeric" });
  const c = map.getCenter();
  const metersPerPx = (156543.03392 * Math.cos((c.lat * Math.PI) / 180)) / 2 ** map.getZoom();
  const approxScaleDenom = Math.max(1000, Math.round((metersPerPx * 96) / 0.0254 / 1000) * 1000);
  const approxScaleText = `≈ 1 : ${approxScaleDenom.toLocaleString(isEn ? "en-US" : "id-ID")}`;

  ctx.fillStyle = "#ffffff";
  ctx.font = "700 21px Barlow, sans-serif";
  ctx.textAlign = "left";
  ctx.fillText("Orebit GeoAtlas", 22, 30);
  ctx.fillStyle = "#b7e4dc";
  ctx.font = "600 11.5px Barlow, sans-serif";
  ctx.textAlign = "right";
  ctx.fillText(`${isEn ? "Exported" : "Tanggal"}: ${niceDate} (${isoDate})`, layoutWidth - 22, 28);
  ctx.textAlign = "left";

  const userLayers = shpImport.visible();
  const activeDataLabels: string[] = [];
  if (geoOn) {
    const mode = state.mode === "age" ? (isEn ? "Geologic Age" : "Umur Geologi") : isEn ? "Lithology" : "Litologi";
    const ageStr = state.ageMin === 0 && state.ageMax >= CONFIG.ageMaxMa ? "0–600+ Ma" : `${state.ageMin}–${state.ageMax} Ma`;
    const lithStr = state.lithFilter ? `, ${state.lithFilter}` : "";
    activeDataLabels.push(`${isEn ? "Geology 1:250k" : "Peta Geologi 1:250k"} (${mode}, ${ageStr}${lithStr}, ${state.geologyOpacity}%)`);
  }
  if (state.lines) activeDataLabels.push(isEn ? "Faults & Folds" : "Struktur Sesar/Lipatan");
  for (const d of activeEsdmDefs) activeDataLabels.push(`${isEn ? d.nameEn : d.nameId} (${isEn ? d.snapshotEn : d.snapshotId})`);
  if (userLayers.length) activeDataLabels.push(`${t("shpTitle")}: ${userLayers.map((l) => l.name).join(", ")}`);
  const baseLabel =
    state.basemap === "satellite"
      ? isEn ? "Esri Satellite" : "Satelit Esri"
      : state.basemap === "dark"
        ? isEn ? "Dark Basemap" : "Peta Gelap"
        : state.basemap === "topo"
          ? isEn ? "Topo + Hillshade" : "Topografi + Relief"
          : isEn ? "Light Basemap" : "Peta Terang";
  activeDataLabels.push(baseLabel);

  ctx.fillStyle = "#e6f2f0";
  ctx.font = "600 11.5px Barlow, sans-serif";
  ctx.fillText(`${isEn ? "Active data" : "Data aktif"}: ${activeDataLabels.join(" · ")}`, 22, 54, layoutWidth - 44);
  ctx.fillStyle = "#a9c5c9";
  ctx.font = "500 11px Barlow, sans-serif";
  const coordLine = `${formatCoordReadout(c.lat, c.lng, map.getZoom())} · ${map.getPitch() > 0 ? "3D" : "2D"} · ${approxScaleText}`;
  ctx.fillText(coordLine, 22, 76, layoutWidth - 44);

  // Kanvas peta + bingkai tipis
  ctx.drawImage(source, 0, headerHeight, mapWidth, mapHeight);
  ctx.strokeStyle = "#b8c7cb";
  ctx.lineWidth = 1;
  ctx.strokeRect(0.5, headerHeight + 0.5, mapWidth - 1, mapHeight - 1);

  // Kompas arah utara pada kanvas peta (mengikuti rotasi bearing)
  const compX = mapWidth - 36;
  const compY = headerHeight + 36;
  ctx.save();
  ctx.translate(compX, compY);
  ctx.fillStyle = "rgba(255,255,255,0.93)";
  ctx.beginPath();
  ctx.arc(0, 0, 22, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "#102f37";
  ctx.lineWidth = 1.3;
  ctx.stroke();
  ctx.rotate((-map.getBearing() * Math.PI) / 180);
  ctx.fillStyle = "#c93b2b";
  ctx.beginPath();
  ctx.moveTo(0, -14);
  ctx.lineTo(5.5, 2);
  ctx.lineTo(0, -1);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = "#102f37";
  ctx.beginPath();
  ctx.moveTo(0, -14);
  ctx.lineTo(-5.5, 2);
  ctx.lineTo(0, -1);
  ctx.closePath();
  ctx.fill();
  ctx.font = "700 10px Barlow, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("N", 0, 15);
  ctx.restore();

  // Titik GPS adalah DOM marker (tidak ada di kanvas WebGL): gambar ulang di posisi proyeksinya.
  const fix = gps.lastFix();
  if (fix) {
    const pt = map.project([fix.lng, fix.lat]);
    if (pt.x >= 0 && pt.y >= 0 && pt.x <= mapWidth && pt.y <= mapHeight) {
      ctx.beginPath();
      ctx.arc(pt.x, headerHeight + pt.y, 8, 0, Math.PI * 2);
      ctx.fillStyle = "#1D7FE0";
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = "#FFFFFF";
      ctx.stroke();
    }
  }

  // Waypoint yang terlihat di peta → tabel di kolom legenda.
  const canvasEl = map.getCanvas();
  const visibleWps = wp.all().filter((w) => {
    const pt = map.project([w.lng, w.lat]);
    return pt.x >= 0 && pt.y >= 0 && pt.x <= canvasEl.clientWidth && pt.y <= canvasEl.clientHeight;
  });

  // Skala bar kartografis (mendukung meter untuk zoom dekat tambang hingga km) + skala angka aproksimasi
  const targetKm = (metersPerPx * 120) / 1000;
  const niceSteps = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000];
  const barKm = niceSteps.find((s) => s >= targetKm * 0.6) ?? 100;
  const barPx = Math.max(48, Math.min(180, (barKm * 1000) / metersPerPx));
  const barLabel = barKm < 1 ? `${Math.round(barKm * 1000)} m` : `${barKm} km`;
  const barX = 18;
  const barY = headerHeight + mapHeight - 20;
  const boxW = Math.max(barPx + 24, 148);
  ctx.fillStyle = "rgba(255,255,255,0.93)";
  ctx.fillRect(barX - 8, barY - 26, boxW, 36);
  ctx.strokeStyle = "rgba(16,47,55,0.22)";
  ctx.lineWidth = 1;
  ctx.strokeRect(barX - 8, barY - 26, boxW, 36);
  // 2 segmen hitam-putih kartografis
  const segW = barPx / 2;
  ctx.fillStyle = "#102f37";
  ctx.fillRect(barX, barY - 6, segW, 5);
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(barX + segW, barY - 6, segW, 5);
  ctx.strokeStyle = "#102f37";
  ctx.lineWidth = 1.2;
  ctx.strokeRect(barX, barY - 6, barPx, 5);
  ctx.fillStyle = "#102f37";
  ctx.font = "700 10px Barlow, sans-serif";
  ctx.textAlign = "left";
  ctx.fillText("0", barX, barY - 10);
  ctx.textAlign = "right";
  ctx.fillText(barLabel, barX + barPx, barY - 10);
  ctx.textAlign = "left";
  ctx.fillStyle = "#41535c";
  ctx.font = "600 9px Barlow, sans-serif";
  ctx.fillText(approxScaleText, barX, barY + 7);

  // Kolom Legenda kanan: Overlay ESDM aktif -> Legenda Geologi (jika ON) -> Waypoints
  const legendX = mapWidth;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(legendX, headerHeight, legendWidth, mapHeight);
  ctx.strokeStyle = "#d6dde1";
  ctx.beginPath();
  ctx.moveTo(legendX, headerHeight);
  ctx.lineTo(legendX, headerHeight + mapHeight);
  ctx.stroke();

  let curY = headerHeight + 24;
  const wpRows = Math.min(visibleWps.length, 10);
  const wpBlockH = visibleWps.length ? Math.min(mapHeight * 0.36, 46 + wpRows * 16) : 0;
  const legendLimitY = headerHeight + mapHeight - wpBlockH - 8;

  if (userLayers.length) {
    ctx.fillStyle = "#102f37";
    ctx.font = "700 13px Barlow, sans-serif";
    ctx.textAlign = "left";
    ctx.fillText(t("shpTitle"), legendX + 18, curY, legendWidth - 34);
    curY += 18;
    for (const l of userLayers) {
      if (curY > legendLimitY - 18) break;
      ctx.fillStyle = l.color;
      ctx.fillRect(legendX + 20, curY - 9, 11, 11);
      ctx.fillStyle = "#263942";
      ctx.font = "500 10.5px Barlow, sans-serif";
      ctx.fillText(l.name, legendX + 37, curY, legendWidth - 54);
      curY += 14;
    }
    curY += 10;
  }

  if (activeEsdmDefs.length) {
    ctx.fillStyle = "#102f37";
    ctx.font = "700 13px Barlow, sans-serif";
    ctx.textAlign = "left";
    ctx.fillText(isEn ? "Active ESDM Overlays" : "Legenda Overlay ESDM", legendX + 18, curY, legendWidth - 34);
    curY += 18;
    for (const def of activeEsdmDefs) {
      if (curY > legendLimitY - 18) break;
      ctx.fillStyle = "#0f3a43";
      ctx.font = "700 11px Barlow, sans-serif";
      ctx.fillText(isEn ? def.nameEn : def.nameId, legendX + 18, curY, legendWidth - 34);
      curY += 14;
      for (const entry of def.legend) {
        if (curY > legendLimitY - 8) break;
        ctx.fillStyle = entry.color;
        ctx.fillRect(legendX + 20, curY - 9, 11, 11);
        ctx.strokeStyle = entry.outline || "rgba(16,47,55,0.35)";
        ctx.lineWidth = 0.8;
        ctx.strokeRect(legendX + 20, curY - 9, 11, 11);
        ctx.fillStyle = "#263942";
        ctx.font = "500 10.5px Barlow, sans-serif";
        ctx.fillText(isEn ? entry.labelEn : entry.labelId, legendX + 37, curY, legendWidth - 54);
        curY += 14;
      }
      curY += 5;
    }
    if (items.length && curY < legendLimitY - 40) {
      ctx.strokeStyle = "#d6dde1";
      ctx.beginPath();
      ctx.moveTo(legendX + 16, curY);
      ctx.lineTo(legendX + legendWidth - 16, curY);
      ctx.stroke();
      curY += 18;
    }
  }

  if (items.length && curY < legendLimitY - 24) {
    const rawLegendTitle = legend.querySelector("h2")?.textContent || (isEn ? "Geological Legend" : "Legenda Geologi");
    const legendTitle = rawLegendTitle.replace(/\s*[–—-]\s*(?:klik untuk filter|click to filter)\s*$/i, "");
    ctx.fillStyle = "#102f37";
    ctx.font = "700 13px Barlow, sans-serif";
    ctx.fillText(legendTitle, legendX + 18, curY, legendWidth - 34);
    curY += 18;
    const availH = Math.max(40, legendLimitY - curY);
    const rowHeight = Math.min(24, Math.max(11, availH / items.length));
    ctx.save();
    ctx.beginPath();
    ctx.rect(legendX + 8, curY - 12, legendWidth - 16, availH + 12);
    ctx.clip();
    for (const item of items) {
      const spans = [...item.querySelectorAll("span")];
      const chip = spans[0];
      const label = spans[1]?.textContent?.trim() ?? "";
      const age = spans[2]?.textContent?.trim() ?? "";
      const fontSize = Math.max(8.5, Math.min(11.5, rowHeight * 0.5));
      ctx.fillStyle = chip ? getComputedStyle(chip).backgroundColor : "#9aa8ad";
      const chipSize = Math.min(14, Math.max(7, rowHeight - 4));
      ctx.fillRect(legendX + 20, curY - chipSize * 0.72, chipSize, chipSize);
      ctx.fillStyle = "#263942";
      ctx.font = `500 ${fontSize}px Barlow, sans-serif`;
      const labelX = legendX + 42;
      const rightEdge = legendX + legendWidth - 16;
      const maxLabelWidth = Math.max(24, rightEdge - labelX - (age ? 52 : 0));
      let fittedLabel = label;
      while (fittedLabel.length > 3 && ctx.measureText(fittedLabel).width > maxLabelWidth) {
        fittedLabel = `${fittedLabel.slice(0, -2).trimEnd()}…`;
      }
      ctx.fillText(fittedLabel, labelX, curY, maxLabelWidth);
      if (age) {
        ctx.fillStyle = "#64747c";
        ctx.font = "400 9.5px Barlow, sans-serif";
        ctx.textAlign = "right";
        ctx.fillText(age, rightEdge, curY, 48);
        ctx.textAlign = "left";
      }
      curY += rowHeight;
      if (curY > legendLimitY) break;
    }
    ctx.restore();
  }

  if (visibleWps.length) {
    const top = headerHeight + mapHeight - wpBlockH;
    ctx.strokeStyle = "#d6dde1";
    ctx.beginPath();
    ctx.moveTo(legendX + 16, top);
    ctx.lineTo(legendX + legendWidth - 16, top);
    ctx.stroke();
    ctx.fillStyle = "#102f37";
    ctx.font = "700 12.5px Barlow, sans-serif";
    ctx.textAlign = "left";
    ctx.fillText(`${t("wpLegend")} (${visibleWps.length})`, legendX + 18, top + 20);
    let y = top + 38;
    for (const w of visibleWps.slice(0, wpRows)) {
      ctx.save();
      ctx.translate(legendX + 26, y - 4);
      if (hasAttitude(w)) ctx.rotate((Number(w.strike) * Math.PI) / 180);
      drawWpIcon(ctx, kindOf(w), 12, w.structType ?? "bedding", hasAttitude(w) && isVertical(Number(w.dip)), hasAttitude(w) && isHorizontal(Number(w.dip)));
      ctx.restore();
      ctx.fillStyle = hasAttitude(w) ? STRUCT_COLOR[w.structType ?? "bedding"] : KIND_COLOR[kindOf(w)];
      ctx.font = "700 10.5px Barlow, sans-serif";
      ctx.fillText(w.name, legendX + 42, y, 82);
      ctx.fillStyle = "#41535c";
      ctx.font = "500 9.5px Barlow, sans-serif";
      const att = attitudeText(w);
      ctx.fillText(`${w.lat.toFixed(5)}, ${w.lng.toFixed(5)}${att ? ` · ${att}` : ""}`, legendX + 126, y, legendWidth - 142);
      y += 16;
    }
    if (visibleWps.length > wpRows) {
      ctx.fillStyle = "#64747c";
      ctx.fillText(`+${visibleWps.length - wpRows}…`, legendX + 42, y);
    }
  }

  // Footer sumber data & atribusi resmi + disclaimer legal
  const footerY = headerHeight + mapHeight;
  ctx.fillStyle = "#f4f6f4";
  ctx.fillRect(0, footerY, layoutWidth, footerHeight);
  ctx.strokeStyle = "#d6dde1";
  ctx.beginPath();
  ctx.moveTo(0, footerY);
  ctx.lineTo(layoutWidth, footerY);
  ctx.stroke();
  const wrapText = (text: string, maxWidth: number) => {
    const words = text.split(/\s+/);
    const lines: string[] = [];
    let line = "";
    for (const word of words) {
      const next = line ? `${line} ${word}` : word;
      if (line && ctx.measureText(next).width > maxWidth) {
        lines.push(line);
        line = word;
      } else line = next;
    }
    if (line) lines.push(line);
    return lines;
  };
  const footerLines: string[] = [];
  ctx.fillStyle = "#263942";
  ctx.font = "600 10px Barlow, sans-serif";
  if (geoOn) {
    footerLines.push(
      ...wrapText(
        isEn
          ? "Geology: Systematic Geological Map 1:250,000 © Center for Geological Survey (PSG), Badan Geologi ESDM · Overview: Macrostrat (CC BY 4.0)"
          : "Geologi: Peta Geologi Bersistem 1:250.000 © Pusat Survei Geologi (PSG), Badan Geologi ESDM · Tinjauan: Macrostrat (CC BY 4.0)",
        layoutWidth - 44,
      ),
    );
  }
  if (activeEsdmDefs.length) {
    const esdmNames = activeEsdmDefs.map((d) => (isEn ? d.nameEn : d.nameId)).join(", ");
    footerLines.push(
      ...wrapText(
        isEn
          ? `Live Overlays (${esdmNames}): © ESDM One Map Geoportal (geoportal.esdm.go.id · Minerba / KLHK / PSDMBP / PVMBG)`
          : `Overlay Live (${esdmNames}): © Geoportal ESDM One Map (geoportal.esdm.go.id · Ditjen Minerba / KLHK / PSDMBP / PVMBG)`,
        layoutWidth - 44,
      ),
    );
  }
  const terrainCredit = state.topo || state.view3d ? (isEn ? " · Terrain: © Mapterhorn" : " · Elevasi: © Mapterhorn") : "";
  const baseCredit =
    state.basemap === "satellite"
      ? (isEn ? "Basemap: Imagery © Esri, Maxar, Earthstar Geographics" : "Peta dasar: Citra © Esri, Maxar, Earthstar Geographics")
      : (isEn ? "Basemap: OpenFreeMap · © OpenMapTiles · © OpenStreetMap" : "Peta dasar: OpenFreeMap · © OpenMapTiles · © OpenStreetMap");
  footerLines.push(...wrapText(`${baseCredit}${terrainCredit} · Generated by Orebit GeoAtlas (atlas.orebit.id)`, layoutWidth - 44));
  footerLines.push(
    ...wrapText(
      isEn
        ? "Reference compilation only — not an official legal permit or engineering map. Verify permits officially on MODI ESDM (modi.esdm.go.id) & original Geological Agency sheets."
        : "Peta referensi visual — bukan dokumen hukum perizinan maupun peta resmi rekayasa tapak. Verifikasi izin resmi di MODI ESDM (modi.esdm.go.id) & lembar asli Badan Geologi.",
      layoutWidth - 44,
    ),
  );
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, footerY + 6, layoutWidth, footerHeight - 10);
  ctx.clip();
  let footerTextY = footerY + 21;
  for (let i = 0; i < footerLines.length; i++) {
    if (i === footerLines.length - 1) {
      ctx.fillStyle = "#64747c";
      ctx.font = "400 9px Barlow, sans-serif";
    }
    ctx.fillText(footerLines[i], 22, footerTextY, layoutWidth - 44);
    footerTextY += 14.5;
  }
  ctx.restore();
  return out;
}

function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

async function pdfFromCanvas(canvas: HTMLCanvasElement): Promise<Blob> {
  const width = canvas.width,
    height = canvas.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas tidak tersedia");
  const rgba = ctx.getImageData(0, 0, width, height).data;
  const rgb = new Uint8Array(width * height * 3);
  for (let src = 0, dst = 0; src < rgba.length; src += 4) {
    rgb[dst++] = rgba[src];
    rgb[dst++] = rgba[src + 1];
    rgb[dst++] = rgba[src + 2];
  }
  const compressor = new CompressionStream("deflate");
  const writer = compressor.writable.getWriter();
  const compressedPromise = new Response(compressor.readable).arrayBuffer();
  await writer.write(rgb);
  await writer.close();
  const pixels = new Uint8Array(await compressedPromise);
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  let offset = 0;
  const add = (b: Uint8Array) => {
    chunks.push(b);
    offset += b.length;
  };
  const offsets = [0];
  add(enc.encode("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n"));
  const obj = (n: number, body: string) => {
    offsets[n] = offset;
    add(enc.encode(`${n} 0 obj\n${body}\nendobj\n`));
  };
  obj(1, "<< /Type /Catalog /Pages 2 0 R >>");
  obj(2, "<< /Type /Pages /Kids [3 0 R] /Count 1 >>");
  const landscape = width / height > 1.25;
  const pageWidth = landscape ? 842 : 595,
    pageHeight = landscape ? 595 : 842;
  const fit = Math.min(pageWidth / width, pageHeight / height);
  const drawWidth = width * fit,
    drawHeight = height * fit;
  const imageX = (pageWidth - drawWidth) / 2,
    imageY = (pageHeight - drawHeight) / 2;
  obj(3, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`);
  offsets[4] = offset;
  add(enc.encode(`4 0 obj\n<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /Length ${pixels.length} >>\nstream\n`));
  add(pixels);
  add(enc.encode("\nendstream\nendobj\n"));
  const content = enc.encode(`q ${drawWidth.toFixed(3)} 0 0 ${drawHeight.toFixed(3)} ${imageX.toFixed(3)} ${imageY.toFixed(3)} cm /Im0 Do Q`);
  offsets[5] = offset;
  add(enc.encode(`5 0 obj\n<< /Length ${content.length} >>\nstream\n`));
  add(content);
  add(enc.encode("\nendstream\nendobj\n"));
  const xref = offset;
  add(enc.encode(`xref\n0 6\n0000000000 65535 f \n${offsets.slice(1).map((n) => `${String(n).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`));
  const bytes = new Uint8Array(offset);
  let cursor = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, cursor);
    cursor += chunk.length;
  }
  return new Blob([bytes.buffer as ArrayBuffer], { type: "application/pdf" });
}

for (const format of ["png", "pdf"] as const) {
  const button = $<HTMLButtonElement>(`export${format.toUpperCase()}`);
  button.addEventListener("click", async () => {
    toolsMenu.open = false;
    button.disabled = true;
    toast(t("exportWorking"));
    try {
      // Tunggu tile sebentar, tapi jangan macet di sinyal lemah: ekspor apa yang sudah tampil.
      if (!map.loaded()) await Promise.race([new Promise<void>((resolve) => map.once("idle", () => resolve())), new Promise((r) => setTimeout(r, 4000))]);
      const image = composeExport();
      const filename = `orebit-geoatlas-${new Date().toISOString().slice(0, 10)}.${format}`;
      if (format === "png") {
        const blob = await new Promise<Blob | null>((resolve) => image.toBlob(resolve, "image/png"));
        if (!blob) throw new Error("PNG encoding failed");
        saveBlob(blob, filename);
      } else saveBlob(await pdfFromCanvas(image), filename);
      toast(t("exportDone"));
    } catch {
      toast(t("exportFail"));
    } finally {
      button.disabled = false;
    }
  });
}

// ---------- Island Quick-Jump Bar ----------
function renderRegionBar() {
  const bar = $("regionBar");
  const lang = getLang();
  const activeRegion = state.region ?? "all";
  bar.innerHTML = "";
  const current = REGIONS.find((r) => r.id === activeRegion) ?? REGIONS[0];
  $("regionCurrent").textContent = lang === "id" ? current.labelId : current.labelEn;
  for (const r of REGIONS) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "region-chip";
    btn.dataset.region = r.id;
    btn.textContent = lang === "id" ? r.labelId : r.labelEn;
    btn.setAttribute("aria-pressed", String(activeRegion === r.id));
    btn.addEventListener("click", () => {
      pushViewHistory();
      state.region = r.id;
      writeState(state);
      renderRegionBar();
      $<HTMLDetailsElement>("regionMenu").open = false;
      map.fitBounds(r.bbox, { padding: isMobile() ? 24 : 48, duration: 900 });
    });
    bar.append(btn);
  }
}

// ---------- Era Preset Chips ----------
function renderEraBar() {
  const bar = $("eraBar");
  const lang = getLang();
  bar.innerHTML = "";
  for (const era of ERA_PRESETS) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "era-chip";
    btn.dataset.era = era.id;
    btn.textContent = lang === "id" ? era.labelId : era.labelEn;
    const isActive = Math.abs(state.ageMin - era.top) < 0.05 && Math.abs(state.ageMax - era.base) < 0.05;
    btn.setAttribute("aria-pressed", String(isActive));
    btn.addEventListener("click", () => {
      state.ageMin = era.top;
      state.ageMax = era.base;
      ageMin.value = String(Math.round(era.top));
      ageMax.value = String(Math.round(era.base));
      updateAgeReadout();
      applyFiltersToMap();
      renderEraBar();
      syncLegend();
      syncActiveFilterBar();
      writeState(state);
    });
    bar.append(btn);
  }
}

// ---------- Filter aktif & Reset ----------
const effectiveMax = (b: number) => (b >= CONFIG.ageMaxMa ? 5000 : b);

function applyFiltersToMap() {
  applyGeologyFilters(map, {
    ageMin: state.ageMin,
    ageMax: effectiveMax(state.ageMax),
    lithFilter: state.lithFilter,
    confFilter: state.confFilter,
    opacity: state.geologyOpacity / 100,
  });
}

function syncActiveFilterBar() {
  const bar = $("activeFilterBar");
  const text = $("activeFilterText");
  const hasAge = state.ageMin > 0 || state.ageMax < CONFIG.ageMaxMa;
  const hasLith = Boolean(state.lithFilter);
  const hasConf = state.confFilter !== "all";
  const parts: string[] = [];
  if (hasAge) parts.push(`${state.ageMin}–${state.ageMax}${state.ageMax >= CONFIG.ageMaxMa ? "+" : ""} ${t("ma")}`);
  if (hasLith && state.lithFilter) parts.push(state.lithFilter);
  if (hasConf) parts.push(state.confFilter);
  bar.hidden = parts.length === 0;
  text.textContent = `${t("activeFilterLabel")}: ${parts.join(" · ")}`;
}

function resetAllFilters() {
  state.ageMin = 0;
  state.ageMax = CONFIG.ageMaxMa;
  state.lithFilter = undefined;
  state.confFilter = "all";
  ageMin.value = "0";
  ageMax.value = String(CONFIG.ageMaxMa);
  updateAgeReadout();
  syncConfButtons();
  renderEraBar();
  syncLegend();
  applyFiltersToMap();
  syncActiveFilterBar();
  writeState(state);
}

$("resetFiltersBtn").addEventListener("click", resetAllFilters);

// ---------- Teks antarmuka ----------
const TEXT_IDS: Record<string, Key> = {
  "t-regionMenu": "regionMenu",
  tabLegend: "tabLegend",
  tabField: "tabField",
  "t-searchLabel": "searchLabel",
  "t-colorBy": "colorBy",
  "t-modeAge": "modeAge",
  "t-modeLith": "modeLith",
  "t-ageFilter": "ageFilter",
  "t-confTitle": "confTitle",
  "t-confAll": "confAll",
  "t-confCurated": "confCurated",
  "t-confReview": "confReview",
  "t-lines": "lines",
  "t-wpToggle": "wpLayerToggle",
  "t-disclaimer": "disclaimer",
  "t-basemapTitle": "basemapTitle",
  "t-baseLight": "baseLight",
  "t-baseDark": "baseDark",
  "t-baseTopo": "baseTopo",
  "t-baseSat": "baseSat",
  installBtn: "installApp",
  aboutBtn: "about",
  aboutClose: "close",
  githubLink: "github",
  detailCopy: "copyLink",
  detailFocus: "focusFeature",
  detailGeoJSON: "downloadGeojson",
  detailReport: "reportIssue",
  resetFiltersBtn: "resetFilters",
  transectTitle: "transectTitle",
  transectClear: "transectClear",
  transectExport: "transectExportPng",
  transectExportSvg: "transectExportSvg",
  transectVeLabel: "transectVe",
  transectWpBufLabel: "transectWpBuf",
  transectEdit: "transectEdit",
  "t-wpTitle": "wpTitle",
  "t-wpHint": "wpHint",
  "t-wpName": "wpName",
  "t-wpKindTitle": "wpKindTitle",
  "t-wpStructType": "wpStructType",
  "t-wpStrike": "wpStrike",
  "t-wpDip": "wpDip",
  "t-wpRhr": "wpRhr",
  "t-wpNote": "wpNote",
  wpSave: "wpSave",
  wpDelete: "wpDelete",
  wpFly: "wpFly",
  wpExportGpx: "wpExportGpx",
  wpExportCsv: "wpExportCsv",
  wpClearAll: "wpClearAll",
  drawUndo: "transectUndo",
  drawDone: "transectDone",
  snapPeek: "sheetSnapPeek",
  snapHalf: "sheetSnapHalf",
  snapFull: "sheetSnapFull",
  "t-shpTitle": "shpTitle",
  shpImportBtn: "shpImportBtn",
  shpBackup: "shpBackup",
  shpAccount: "shpAccount",
  shpClearBtn: "shpClearBtn",
};
const LABEL_IDS: Record<string, Key> = {
  zoomIn: "zoomIn",
  zoomOut: "zoomOut",
  navBack: "navBack",
  compassNorthBtn: "navNorthUp",
  locateBtn: "locate",
  transectBtn: "transectBtn",
  detailClose: "closeDetail",
  sheetHandle: "togglePanel",
  langBtn: "switchLang",
  planView: "planView",
  terrainView: "terrainView",
  topographyToggle: "topography",
  rotateLeft: "rotateLeft",
  rotateRight: "rotateRight",
  resetNorth: "resetNorth",
  tiltUp: "tiltUp",
  tiltDown: "tiltDown",
  searchClear: "clearSearch",
  drawCancel: "transectCancel",
  wpBtn: "wpBtn",
  wpClose: "closeDetail",
};

function syncLegend() {
  renderLegend({
    mode: state.mode,
    fine: isFineZoom(map.getZoom()),
    activeAgeMin: state.ageMin,
    activeAgeMax: state.ageMax,
    activeLith: state.lithFilter,
    onSelectAge: (top, base) => {
      const same = Math.abs(state.ageMin - top) < 0.05 && Math.abs(state.ageMax - base) < 0.05;
      state.ageMin = same ? 0 : top;
      state.ageMax = same ? CONFIG.ageMaxMa : base;
      ageMin.value = String(Math.round(state.ageMin));
      ageMax.value = String(Math.round(state.ageMax));
      updateAgeReadout();
      renderEraBar();
      syncLegend();
      applyFiltersToMap();
      syncActiveFilterBar();
      writeState(state);
    },
    onSelectLith: (id) => {
      state.lithFilter = state.lithFilter === id ? undefined : id;
      syncLegend();
      applyFiltersToMap();
      syncActiveFilterBar();
      writeState(state);
    },
  });
}

function applyText() {
  for (const [id, key] of Object.entries(TEXT_IDS)) $(id).textContent = t(key);
  for (const [id, key] of Object.entries(LABEL_IDS)) $(id).setAttribute("aria-label", t(key));
  $<HTMLInputElement>("searchInput").placeholder = t("searchPlaceholder");
  $("langBtn").textContent = getLang() === "id" ? "EN" : "ID";
  $("topographyToggle").textContent = getLang() === "id" ? "Relief bayangan (hillshade)" : "Hillshade relief";
  $("toolsSummary").setAttribute("aria-label", getLang() === "id" ? "Lapisan peta dan ekspor" : "Map layers and export");
  $("toolsSummary").title = getLang() === "id" ? "Lapisan peta & ekspor" : "Map layers & export";
  $("transectBtn").title = t("transectBtn");
  $("coordBar").title = t("copyCoordHint");
  updatePanelToggleLabel();
  $("opacityLabel").textContent = t("geoOpacityShort");
  $("t-exportTitle").textContent = t("exportTitle");
  $("toolPinLabel").textContent = t("toolPin");
  $("toolSectionLabel").textContent = t("toolSection");
  $("toolLayersLabel").textContent = t("toolLayers");
  $("t-esdmTitle").textContent = t("esdmTitle");
  $("t-geoPopoverTitle").textContent = t("geoPopoverTitle");
  $("t-geologyToggle").textContent = t("geologyToggle");
  $("lineLegend").innerHTML = (["fault", "fold", "lineament", "contact"] as const)
    .map((k) => `<span><i style="border-top:${k === "contact" ? 1.5 : 2.5}px ${k === "lineament" ? "dashed" : "solid"} ${LINE_COLOR[k]}"></i>${esc(t(`lineKind_${k}`))}</span>`)
    .join("");
  $("t-esdmDisclaimer").textContent = t("esdmDisclaimer");
  $("esdmClearBtn").textContent = t("esdmClear");
  syncEsdmUi();
  renderRegionBar();
  renderEraBar();
  syncLegend();
  syncActiveFilterBar();
  renderAbout();
  updateSheetHint();
  updateAgeReadout();
  if (activeFeature && !$<HTMLElement>("detail").hidden) selectFeature(activeFeature, activeNearbyLines);
  else if (activeIndexUnit && !$<HTMLElement>("detail").hidden) selectIndexUnit(activeIndexUnit);
  transect.refresh();
  shpImport.refresh();
  gps.refresh();
  wp.refresh();
  fieldPkg.refresh();
  fieldMode?.refresh();
  for (const id of ["aiChatBtn", "aiChatMobileBtn"]) {
    const btn = document.getElementById(id);
    if (btn) {
      btn.textContent = t("aiChatBtn");
      btn.title = t("aiChatBtnTitle");
      btn.setAttribute("aria-label", t("aiChatBtnTitle"));
    }
  }
  aiChat?.refreshI18n();
}

function setDrawerMinimized(drawerId: string, minBtnId: string, minimized: boolean) {
  const drawer = document.getElementById(drawerId);
  const btn = document.getElementById(minBtnId);
  if (!drawer || !btn) return;
  drawer.classList.toggle("is-minimized", minimized);
  if (!btn.querySelector("svg")) btn.textContent = minimized ? "▴" : "▾";
  const lbl = t(minimized ? "restorePanel" : "minimizePanel");
  btn.setAttribute("aria-label", lbl);
  btn.title = lbl;
  btn.setAttribute("aria-expanded", String(!minimized));
}

function wireDrawerMinimize(drawerId: string, minBtnId: string) {
  const btn = document.getElementById(minBtnId);
  const drawer = document.getElementById(drawerId);
  if (!btn || !drawer) return;
  btn.addEventListener("click", () => {
    setDrawerMinimized(drawerId, minBtnId, !drawer.classList.contains("is-minimized"));
  });
}

function syncMobileModeChip() {
  const chip = document.getElementById("mobileModeChip");
  if (!chip) return;
  const label = t(state.mode === "lith" ? "modeLith" : "modeAge");
  chip.textContent = label;
  chip.title = `${t("colorBy")}: ${label}`;
  chip.setAttribute("aria-label", `${t("colorBy")}: ${label}`);
  chip.classList.toggle("is-active", state.mode === "lith");
}
function updateSheetHint() {
  $("sheetHint").textContent = t(state.mode === "age" ? "sheetHintAge" : "sheetHintLith");
  syncMobileModeChip();
  for (const [dId, bId] of [["detail", "detailMin"], ["wpPanel", "wpMin"], ["transectPanel", "transectMin"]] as const) {
    const d = document.getElementById(dId);
    if (d) setDrawerMinimized(dId, bId, d.classList.contains("is-minimized"));
  }
}

// ---------- Filter umur ----------
const ageMin = $<HTMLInputElement>("ageMin");
const ageMax = $<HTMLInputElement>("ageMax");
ageMin.max = ageMax.max = String(CONFIG.ageMaxMa);
ageMin.value = String(Math.round(state.ageMin));
ageMax.value = String(Math.round(state.ageMax));

function updateAgeReadout() {
  const lang = getLang();
  const fmt = (n: number) => n.toLocaleString(lang, { maximumFractionDigits: 2 });
  $("ageReadout").textContent = `${fmt(state.ageMin)}–${fmt(state.ageMax)}${state.ageMax >= CONFIG.ageMaxMa ? "+" : ""} ${t("ma")}`;
  const fill = $("ageFill");
  const lo = (state.ageMin / CONFIG.ageMaxMa) * 100;
  const hi = (state.ageMax / CONFIG.ageMaxMa) * 100;
  fill.style.left = `calc(${lo}% + ${9 - lo * 0.18}px)`;
  fill.style.width = `calc(${hi - lo}% - ${(hi - lo) * 0.18}px)`;
}

function onAgeInput(e: Event) {
  let a = Number(ageMin.value),
    b = Number(ageMax.value);
  if (a > b) {
    if (e.target === ageMin) b = a;
    else a = b;
    ageMin.value = String(a);
    ageMax.value = String(b);
  }
  state.ageMin = a;
  state.ageMax = b;
  updateAgeReadout();
  renderEraBar();
  syncLegend();
  applyFiltersToMap();
  syncActiveFilterBar();
  writeState(state);
}
ageMin.addEventListener("input", onAgeInput);
ageMax.addEventListener("input", onAgeInput);

const geologyOpacity = $<HTMLInputElement>("geologyOpacity");
const geologyToggle = $<HTMLInputElement>("geologyToggle");
let lastNonZeroGeoOpacity = state.geologyOpacity > 0 ? state.geologyOpacity : 75;

function syncGeologyControls() {
  const pct = state.geologyOpacity;
  const visible = pct > 0;
  geologyOpacity.value = String(pct);
  $("opacityValue").textContent = `${pct}%`;
  geologyToggle.checked = visible;
}

function setGeologyOpacityValue(pct: number, persist = true) {
  const clamped = Math.max(0, Math.min(100, Math.round(pct)));
  if (clamped > 0) lastNonZeroGeoOpacity = clamped;
  state.geologyOpacity = clamped;
  if (clamped <= 0) {
    highlight(map, null);
    hoverTip.hidden = true;
  }
  syncGeologyControls();
  applyFiltersToMap();
  if (persist) writeState(state);
}

syncGeologyControls();
geologyOpacity.addEventListener("input", () => {
  preSatGeologyOpacity = null;
  setGeologyOpacityValue(Number(geologyOpacity.value));
});
geologyToggle.addEventListener("change", () => {
  preSatGeologyOpacity = null;
  setGeologyOpacityValue(geologyToggle.checked ? lastNonZeroGeoOpacity : 0);
});

// ---------- Filter confidence ----------
function syncConfButtons() {
  document.querySelectorAll<HTMLButtonElement>("#confGroup button").forEach((b) => {
    b.setAttribute("aria-checked", String(b.dataset.conf === state.confFilter));
  });
}
document.querySelectorAll<HTMLButtonElement>("#confGroup button").forEach((b) => {
  b.addEventListener("click", () => {
    state.confFilter = (b.dataset.conf as ConfidenceFilter) || "all";
    syncConfButtons();
    applyFiltersToMap();
    syncActiveFilterBar();
    writeState(state);
  });
});

// ---------- Mode warna ----------
const modeButtons = document.querySelectorAll<HTMLButtonElement>("#modeGroup button");
function applyMode() {
  modeButtons.forEach((b) => b.setAttribute("aria-checked", String(b.dataset.mode === state.mode)));
  syncLegend();
  updateSheetHint();
  setColorMode(map, state.mode);
}
document.getElementById("mobileModeChip")?.addEventListener("click", () => {
  state.mode = state.mode === "age" ? "lith" : "age";
  applyMode();
  writeState(state);
  toast(t(state.mode === "age" ? "sheetHintAge" : "sheetHintLith"));
});
wireDrawerMinimize("detail", "detailMin");
wireDrawerMinimize("wpPanel", "wpMin");
wireDrawerMinimize("transectPanel", "transectMin");
modeButtons.forEach((b) =>
  b.addEventListener("click", () => {
    state.mode = b.dataset.mode === "lith" ? "lith" : "age";
    applyMode();
    writeState(state);
  }),
);
modeButtons.forEach((b, index) =>
  b.addEventListener("keydown", (e) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    const next =
      e.key === "Home" ? 0 : e.key === "End" ? modeButtons.length - 1 : (index + (e.key === "ArrowLeft" ? -1 : 1) + modeButtons.length) % modeButtons.length;
    modeButtons[next].focus();
    modeButtons[next].click();
  }),
);

// ---------- Layer struktur ----------
const linesToggle = $<HTMLInputElement>("linesToggle");
linesToggle.checked = state.lines;
linesToggle.addEventListener("change", () => {
  state.lines = linesToggle.checked;
  setLinesVisible(map, state.lines);
  writeState(state);
});

// ---------- Bahasa ----------
$("langBtn").addEventListener("click", () => {
  state.lang = getLang() === "id" ? "en" : "id";
  setLang(state.lang);
  applyText();
  writeState(state);
});

// ---------- Tab panel kiri: Legenda / Lapangan ----------
const tabs = [...document.querySelectorAll<HTMLButtonElement>("#panelTabs [role=tab]")];
function showTab(tab: HTMLButtonElement) {
  for (const b of tabs) {
    const on = b === tab;
    b.setAttribute("aria-selected", String(on));
    b.tabIndex = on ? 0 : -1;
    $(b.getAttribute("aria-controls")!).hidden = !on;
  }
  $("panel").scrollTop = 0;
}
tabs.forEach((b, i) => {
  b.addEventListener("click", () => showTab(b));
  b.addEventListener("keydown", (e) => {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    const next = tabs[(i + step + tabs.length) % tabs.length];
    showTab(next);
    next.focus();
  });
});

// ---------- Panel seluler 3-snap-point (peek / half / full) ----------
const panel = $("panel");
type SnapPoint = "peek" | "half" | "full";
let currentSnap: SnapPoint = "peek";

function setSnap(snap: SnapPoint) {
  currentSnap = snap;
  panel.dataset.snap = snap;
  if (!document.documentElement.classList.contains("is-field-mode")) {
    document.documentElement.style.setProperty(
      "--sheet-h",
      snap === "peek" ? "calc(98px + env(safe-area-inset-bottom, 0px))" : snap === "half" ? "60dvh" : "88dvh",
    );
  }
  panel.classList.toggle("collapsed", snap === "peek");
  $("sheetHandle").setAttribute("aria-expanded", String(snap !== "peek"));
  document.querySelectorAll<HTMLButtonElement>("#sheetSnapBtns button").forEach((b) => {
    b.setAttribute("aria-pressed", String(b.dataset.snap === snap));
  });
}

document.querySelectorAll<HTMLButtonElement>("#sheetSnapBtns button").forEach((b) => {
  b.addEventListener("click", () => setSnap((b.dataset.snap as SnapPoint) || "peek"));
});

function updatePanelToggleLabel() {
  const collapsed = $("panelToggle").getAttribute("aria-expanded") !== "true";
  const label = getLang() === "id" ? (collapsed ? "Tampilkan panel kontrol" : "Minimalkan panel kontrol") : collapsed ? "Restore control panel" : "Minimize control panel";
  $("panelToggle").setAttribute("aria-label", label);
  $("panelToggle").title = label;
}
$("panelToggle").addEventListener("click", () => {
  const collapsed = panel.classList.toggle("compact");
  $("panelToggle").setAttribute("aria-expanded", String(!collapsed));
  updatePanelToggleLabel();
});

const sheetHandle = $("sheetHandle");
let sheetPointerStart: number | undefined;
let skipSheetClick = false;
sheetHandle.addEventListener("pointerdown", (event) => {
  sheetHandle.setPointerCapture(event.pointerId);
  sheetPointerStart = event.clientY;
  skipSheetClick = false;
});
sheetHandle.addEventListener("pointerup", (event) => {
  if (sheetPointerStart === undefined) return;
  const distance = event.clientY - sheetPointerStart;
  sheetPointerStart = undefined;
  if (Math.abs(distance) < 28) return;
  skipSheetClick = true;
  if (distance < 0) setSnap(currentSnap === "peek" ? "half" : "full");
  else setSnap(currentSnap === "full" ? "half" : "peek");
});
sheetHandle.addEventListener("pointercancel", () => {
  sheetPointerStart = undefined;
});
sheetHandle.addEventListener("click", () => {
  if (skipSheetClick) {
    skipSheetClick = false;
    return;
  }
  setSnap(currentSnap === "peek" ? "half" : currentSnap === "half" ? "full" : "peek");
});

// ---------- Detail unit & GeoJSON download ----------
let activeFeature: maplibregl.MapGeoJSONFeature | null = null;
let activeNearbyLines: maplibregl.MapGeoJSONFeature[] | undefined;
let activeIndexUnit: NationalUnit | null = null;

function collapseLeftPanelOnMediumViewport() {
  if (!isMobile() && (window.innerWidth <= 1060 || window.innerHeight <= 560) && !panel.classList.contains("compact")) {
    panel.classList.add("compact");
    $("panelToggle").setAttribute("aria-expanded", "false");
    updatePanelToggleLabel();
  }
}

function selectFeature(f: maplibregl.MapGeoJSONFeature, nearbyLines?: maplibregl.MapGeoJSONFeature[]) {
  fieldMode?.closeSheet();
  transect.hide();
  wp.close();
  aiChat?.close(false);
  esdmOverlays.setFocusPolygon(null);
  setDrawerMinimized("detail", "detailMin", false);
  collapseLeftPanelOnMediumViewport();
  activeFeature = f;
  activeIndexUnit = null;
  activeNearbyLines = nearbyLines;
  highlight(map, f);
  $("detailActions").hidden = false;
  showDetail(
    f,
    nearbyLines?.map((line) => ({
      type: line.source === "orebit" ? line.properties?.line_type : line.properties?.type,
      kind: structureKind(line.properties ?? {}),
      certainty: line.properties?.certainty,
      source: line.source,
    })),
  );
  if (isMobile()) setSnap("peek");
}

function selectIndexUnit(u: NationalUnit) {
  transect.hide();
  wp.close();
  aiChat?.close(false);
  esdmOverlays.setFocusPolygon(null);
  setDrawerMinimized("detail", "detailMin", false);
  collapseLeftPanelOnMediumViewport();
  activeFeature = null;
  activeNearbyLines = undefined;
  activeIndexUnit = u;
  highlight(map, null);
  $("detailActions").hidden = false;
  showIndexUnitDetail(u);
  if (isMobile()) setSnap("peek");
}

$("detailClose").addEventListener("click", () => {
  hideDetail();
  highlight(map, null);
  esdmOverlays.setFocusPolygon(null);
  activeFeature = null;
  activeIndexUnit = null;
  activeNearbyLines = undefined;
});

$("detailFocus").addEventListener("click", () => {
  if (activeIndexUnit) {
    const [w, s, e, n] = activeIndexUnit.bbox;
    map.fitBounds([[w, s], [e, n]], { maxZoom: 11, padding: 60, duration: 800 });
    return;
  }
  if (!activeFeature) return;
  const points: [number, number][] = [];
  const visit = (value: unknown) => {
    if (!Array.isArray(value)) return;
    if (value.length >= 2 && typeof value[0] === "number" && typeof value[1] === "number") {
      if (Number.isFinite(value[0]) && Number.isFinite(value[1])) points.push([value[0], value[1]]);
      return;
    }
    value.forEach(visit);
  };
  // Geometri hasil klik terpotong di batas tile: gabungkan semua potongan unit yang sudah dimuat
  const key = activeFeature.source === "orebit" ? "poly_id" : "map_id";
  const pieces = map.getSource(activeFeature.source)
    ? map.querySourceFeatures(activeFeature.source, { sourceLayer: "units", filter: ["==", ["get", key], activeFeature.properties[key]] })
    : [];
  for (const f of [activeFeature, ...pieces]) visit((f.geometry as { coordinates?: unknown }).coordinates);
  if (!points.length) return;
  const bounds = new maplibregl.LngLatBounds();
  points.forEach((point) => bounds.extend(point));
  map.fitBounds(bounds, {
    padding: isMobile() ? { top: 250, right: 28, bottom: 130, left: 28 } : { top: 48, right: 380, bottom: 48, left: 380 },
    maxZoom: 12.5,
    duration: 800,
  });
});

$("detailGeoJSON").addEventListener("click", () => {
  let fc: { type: "FeatureCollection"; features: Array<{ type: "Feature"; properties: Record<string, unknown>; geometry: unknown }> } | null = null;
  let slug = "unit";
  if (activeFeature) {
    slug = String(activeFeature.properties?.unit_id || activeFeature.properties?.symbol || "unit").toLowerCase();
    fc = {
      type: "FeatureCollection",
      features: [{ type: "Feature", properties: { ...(activeFeature.properties ?? {}) }, geometry: activeFeature.geometry }],
    };
  } else if (activeIndexUnit) {
    const [w, s, e, n] = activeIndexUnit.bbox;
    slug = activeIndexUnit.unit_id.toLowerCase();
    fc = {
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          properties: { ...activeIndexUnit },
          geometry: { type: "Polygon", coordinates: [[[w, s], [e, s], [e, n], [w, n], [w, s]]] },
        },
      ],
    };
  }
  if (!fc) return;
  saveBlob(new Blob([JSON.stringify(fc, null, 2)], { type: "application/geo+json" }), `orebit-geoatlas-${slug}.geojson`);
});

$("detailCopy").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(location.href);
    toast(t("copied"));
  } catch {
    toast(location.href);
  }
});

// ---------- Alat ukur & Lintasan Geologi ----------
const transect = createTransectController(
  map,
  (isActive) => {
    if (isActive) {
      gps.pauseFollow();
      wp.close();
      hideDetail();
      aiChat?.close(false);
      collapseLeftPanelOnMediumViewport();
      setDrawerMinimized("transectPanel", "transectMin", false);
      hoverTip.hidden = true;
      if (isMobile()) setSnap("peek");
    }
  },
  getLoadedNationalUnits,
  (pts) => saveSession({ transect: pts }),
  { getFix: () => gps.lastFix(), ensureOn: () => gps.ensureOn(), toast: (m) => toast(m), getWaypoints: () => wp.all() },
);

// ---------- GPS lapangan ----------
const gps = createGps(map, {
  toast,
  queryLayers: () => queryLayers(),
  onPickFeature: (f) => selectFeature(f),
  onFix: (fix) => {
    updateCoordBar(fix.lat, fix.lng);
    transect.syncGps();
    fieldMode?.onGpsFix(fix);
  },
});

// ---------- Waypoint lapangan ----------
const wp = createWaypoints(map, {
  toast,
  saveBlob,
  getFix: () => gps.lastFix(),
  onChange: () => {
    transect.refresh();
    fieldPkg.refresh();
    fieldMode?.refresh();
  },
  unitAt: (lng, lat) => {
    const ql = queryLayers();
    const pt = map.project([lng, lat]);
    const f = ql.length ? map.queryRenderedFeatures(pt, { layers: ql })[0] : undefined;
    if (!f) return null;
    const p = (f.properties ?? {}) as Record<string, unknown>;
    return { name: String(p.formation || p.strat_name || p.name || ""), symbol: String(p.symbol || "") };
  },
  beforeOpen: () => {
    fieldMode?.closeSheet();
    hideDetail();
    highlight(map, null);
    transect.hide();
    aiChat?.close(false);
    setDrawerMinimized("wpPanel", "wpMin", false);
    collapseLeftPanelOnMediumViewport();
    hoverTip.hidden = true;
    if (isMobile()) setSnap("peek");
  },
});

// Paket Lapangan: ekspor zip/KMZ, bagikan, dan impor (gabung per id) lewat controller yang sama di panel waypoint.
const fieldPkg = createFieldPackage({
  host: { all: () => wp.all(), commit: (next) => wp.commit(next), close: () => wp.close() },
  transect: {
    points: () => transect.points(),
    set: (pts) => {
      transect.setPoints(pts);
      saveSession({ transect: pts });
      transect.refresh();
    },
  },
  toast,
  saveBlob,
});

// ---------- Layer Saya (impor SHP / GeoJSON / KML) ----------
const shpImport = createShpImportController(map, pushViewHistory, toast, getLoadedNationalUnits, {
  saveBlob,
  onChange: syncOverlayBadge,
  isBusy: () => wp.isPlacing() || transect.isActive(),
});

/** Angka di tombol Layer: overlay ESDM ditambah layer impor yang tampil. */
function syncOverlayBadge() {
  const count = esdmOverlays.count() + shpImport.visible().length;
  $("overlayBadge").textContent = String(count);
  $("overlayBadge").hidden = count === 0;
}

// ---------- Overlay Live Geoportal ESDM (WIUP, Hutan, Mineral, Bahaya) ----------
let esdmInspectAbort: AbortController | null = null;
function syncEsdmUi() {
  esdmOverlays.renderCheckboxes([$("esdmLayerList")]);
  esdmOverlays.renderLegends([$("esdmLegend")]);
  const count = esdmOverlays.count();
  syncOverlayBadge();
  const attr = document.getElementById("esdmAttribution");
  if (attr) attr.hidden = count === 0;
  $("esdmClearBtn").hidden = count === 0;
}

const esdmOverlays = createEsdmOverlays(map, syncEsdmUi);
$("esdmClearBtn").addEventListener("click", () => esdmOverlays.clearAll());

function openEsdmDetailShell(loadingHtml: string) {
  transect.hide();
  wp.close();
  aiChat?.close(false);
  setDrawerMinimized("detail", "detailMin", false);
  collapseLeftPanelOnMediumViewport();
  highlight(map, null);
  activeFeature = null;
  activeIndexUnit = null;
  activeNearbyLines = undefined;
  $("detailActions").hidden = true;
  $("detailBody").innerHTML = loadingHtml;
  $("detailBody").scrollTop = 0;
  $("detail").hidden = false;
  if (isMobile()) setSnap("peek");
}

async function openWiupFullDossier(kodeWiup: string, seedAttrs?: Record<string, unknown>, flyTo = true) {
  if (esdmInspectAbort) esdmInspectAbort.abort();
  const ctrl = new AbortController();
  esdmInspectAbort = ctrl;
  const timer = window.setTimeout(() => ctrl.abort(), 14000);
  openEsdmDetailShell(
    `<div class="esdm-results"><section class="wiup-card wiup-card-loading">` +
      `<h3>${esc(t("esdmWiupSection"))}</h3>` +
      `<p class="muted">${esc(t("esdmDossierLoading"))}</p>` +
      `</section></div>`,
  );
  try {
    const units = await loadNationalIndex();
    const dossier = await fetchWiupDossier(kodeWiup, units, seedAttrs, ctrl.signal);
    if (ctrl.signal.aborted) return;
    if (dossier.polygon) esdmOverlays.setFocusPolygon(dossier.polygon);
    if (flyTo && dossier.bbox) {
      map.fitBounds(
        [[dossier.bbox[0], dossier.bbox[1]], [dossier.bbox[2], dossier.bbox[3]]],
        { maxZoom: 13, padding: isMobile() ? { top: 80, right: 28, bottom: 130, left: 28 } : { top: 60, right: 390, bottom: 60, left: 390 }, duration: 900 },
      );
    }
    const body = $("detailBody");
    body.innerHTML = renderWiupDossierHtml(dossier);
    body.scrollTop = 0;
    body.querySelectorAll<HTMLButtonElement>("button[data-dossier-unit]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const u = dossier.geologyUnits.find((x) => x.unit_id === btn.dataset.dossierUnit);
        if (u) selectIndexUnit(u);
      });
    });
  } catch {
    if (ctrl.signal.aborted) return;
    $("detailBody").innerHTML =
      `<div class="esdm-results"><section class="wiup-card wiup-card-muted">` +
      `<h3>${esc(t("esdmWiupSection"))}</h3>` +
      `<p class="muted">${esc(t("esdmWiupErr"))}</p>` +
      `<p class="wiup-foot"><a href="https://modi.esdm.go.id/" target="_blank" rel="noopener">${esc(t("esdmModiLink"))}</a></p>` +
      `</section></div>`;
  } finally {
    window.clearTimeout(timer);
  }
}

async function handlePickEsdmSearch(hit: EsdmSearchResult) {
  if (hit.kind === "wiup" && hit.kodeWiup) {
    esdmOverlays.toggle("wiup", true);
    void openWiupFullDossier(hit.kodeWiup, hit.attrs, true);
    return;
  }
  esdmOverlays.toggle(hit.kind, true);
  esdmOverlays.setFocusPolygon(null);
  if (typeof hit.lng === "number" && typeof hit.lat === "number") {
    map.flyTo({ center: [hit.lng, hit.lat], zoom: 12, duration: 900 });
  } else if ((hit.kind === "patahan" || hit.kind === "gunungapi") && hit.objectId) {
    try {
      const bbox = await fetchEsdmFeatureBbox(hit.kind, hit.objectId);
      if (bbox) {
        map.fitBounds([[bbox[0], bbox[1]], [bbox[2], bbox[3]]], { maxZoom: 12, padding: 80, duration: 900 });
      }
    } catch {
      // Tetap tampilkan detail atribut meski bbox gagal diambil
    }
  }
  const def = ESDM_OVERLAYS.find((d) => d.id === hit.kind)!;
  const isEn = getLang() === "en";
  const rows: Array<{ label: string; value: string }> = [];
  for (const [k, v] of Object.entries(hit.attrs)) {
    const val = String(v ?? "").trim();
    if (!val || val === "0" || val === "Null" || val === "-" || ["objectid", "fcode", "lcode", "srs_id", "metadata"].includes(k)) continue;
    rows.push({ label: k, value: val });
    if (rows.length >= 8) break;
  }
  openEsdmDetailShell(
    `<div class="esdm-results">${renderEsdmResultsHtml([
      {
        overlayId: def.id,
        overlayName: isEn ? def.nameEn : def.nameId,
        dot: def.dot,
        sourceName: isEn ? def.sourceNameEn : def.sourceNameId,
        verifyUrl: def.verifyUrl,
        verifyLabel: isEn ? def.verifyLabelEn : def.verifyLabelId,
        items: [{ title: hit.title, subtitle: hit.meta || undefined, rows }],
      },
    ])}</div>`,
  );
}

async function inspectTopEsdmThenFallback(
  lng: number,
  lat: number,
  geoFeature: maplibregl.MapGeoJSONFeature | undefined,
  nearbyLines: maplibregl.MapGeoJSONFeature[] | undefined,
) {
  if (esdmInspectAbort) esdmInspectAbort.abort();
  const activeIds = esdmOverlays.activeIds();
  if (!activeIds.length) return;
  const ctrl = new AbortController();
  esdmInspectAbort = ctrl;
  const timer = window.setTimeout(() => ctrl.abort(), 11000);
  openEsdmDetailShell(
    `<div class="esdm-results"><section class="wiup-card wiup-card-loading">` +
      `<h3>${esc(t("esdmInspectTitle"))}</h3>` +
      `<p class="muted">${esc(t("esdmWiupLoading"))}</p>` +
      `</section></div>`,
  );
  const bounds = map.getBounds();
  const canvas = map.getCanvas();
  const view = {
    west: bounds.getWest(),
    south: bounds.getSouth(),
    east: bounds.getEast(),
    north: bounds.getNorth(),
    width: canvas.clientWidth || 800,
    height: canvas.clientHeight || 600,
  };
  try {
    const groups = await queryActiveEsdmOverlays(lng, lat, activeIds, view, ctrl.signal);
    if (ctrl.signal.aborted) return;
    const anyHit = groups.some((g) => g.items.length > 0);
    if (!anyHit && geoFeature) {
      // Tidak ada fitur overlay di titik klik -> jatuh bersih ke lapisan geologi di bawahnya.
      selectFeature(geoFeature, nearbyLines);
      return;
    }
    const body = $("detailBody");
    let underGeoHtml = "";
    if (geoFeature) {
      const p = geoFeature.properties as Record<string, unknown>;
      const gTitle = String(p.formation || p.strat_name || p.name_orig || p.name || t("unnamed"));
      underGeoHtml = `<button type="button" class="esdm-under-geo-btn" id="openUnderlyingGeoBtn"><span>${esc(t("esdmUnderGeoPrefix"))}: <b>${esc(gTitle)}</b></span><em>${esc(t("esdmUnderGeoOpen"))}</em></button>`;
    }
    body.innerHTML = `<div class="esdm-results">${renderEsdmResultsHtml(groups)}</div>${underGeoHtml}`;
    body.scrollTop = 0;
    body.querySelectorAll<HTMLButtonElement>("button[data-wiup-dossier]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const code = btn.dataset.wiupDossier;
        if (code) void openWiupFullDossier(code, undefined, false);
      });
    });
    document.getElementById("openUnderlyingGeoBtn")?.addEventListener("click", () => {
      if (geoFeature) selectFeature(geoFeature, nearbyLines);
    });
  } catch {
    if (ctrl.signal.aborted) return;
    if (geoFeature) {
      selectFeature(geoFeature, nearbyLines);
      return;
    }
    $("detailBody").innerHTML =
      `<div class="esdm-results"><section class="wiup-card wiup-card-muted">` +
      `<h3>${esc(t("esdmInspectTitle"))}</h3>` +
      `<p class="muted">${esc(t("esdmWiupErr"))}</p>` +
      `<p class="wiup-foot"><a href="https://geoportal.esdm.go.id/" target="_blank" rel="noopener">${esc(t("esdmGeoportalLink"))}</a></p>` +
      `</section></div>`;
  } finally {
    window.clearTimeout(timer);
  }
}

// ---------- Tentang & sumber ----------
const about = $<HTMLDialogElement>("aboutDialog");
$("aboutBtn").addEventListener("click", () => about.showModal());
about.addEventListener("click", (e) => {
  if (e.target === about) about.close();
});

// ---------- Escape handler terpadu ----------
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  if (toolsMenu.open) {
    toolsMenu.open = false;
    $("toolsSummary").focus();
  } else if (aiChat?.isOpen()) {
    aiChat.close(true);
  } else if (!$<HTMLElement>("wpPanel").hidden) {
    wp.close();
  } else if (transect.isActive() || !$<HTMLElement>("transectPanel").hidden) {
    transect.hide();
    $("transectBtn").focus();
  } else if (!$<HTMLElement>("detail").hidden) {
    hideDetail();
    highlight(map, null);
    esdmOverlays.setFocusPolygon(null);
    activeFeature = null;
    activeIndexUnit = null;
  }
});

// ---------- Peta ----------
// "style.load", not "load": "load" waits for every initial tile, which on a weak field
// connection delays geology, waypoints and the restored line by a long time (or forever).
map.once("style.load", () => {
  syncBasemapButtons();
  setupGeologyOnMap();
  const saved = loadSession().transect;
  if (saved?.length) transect.setPoints(saved);
  if (sessionRestored) toast(t("sessionRestored"));
});

// Simpan sesi saat peta berhenti bergerak dan saat app ditinggalkan (andal di HP).
const persistView = () => saveSession({ hash: location.hash });
map.on("moveend", persistView);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") persistView();
});
window.addEventListener("pagehide", persistView);

let lastFine = isFineZoom(map.getZoom());
map.on("zoom", () => {
  const fine = isFineZoom(map.getZoom());
  if (fine !== lastFine) {
    lastFine = fine;
    syncLegend();
  }
});

const queryLayers = () => {
  if (state.geologyOpacity <= 0) return [];
  try {
    return styleReady(map) ? QUERY_LAYERS.filter((id) => Boolean(map.getLayer(id))) : [];
  } catch {
    return [];
  }
};
showExplainSite(map,queryLayers);
/** Geser peta bila titik yang baru diklik tertutup panel detail. */
function keepVisible(point: { x: number; y: number }) {
  const r = $("detail").getBoundingClientRect();
  const m = map.getContainer().getBoundingClientRect();
  const x = point.x + m.left;
  const y = point.y + m.top;
  if (!r.width || x < r.left - 20 || x > r.right || y < r.top - 20 || y > r.bottom) return;
  map.panBy(isMobile() ? [0, y - r.top + 60] : [x - r.left + 60, 0], { duration: 350 });
}

map.on("click", (e) => {
  if (wp.isPlacing()) {
    wp.place(e.lngLat.lng, e.lngLat.lat);
    return;
  }
  if (transect.isActive()) {
    transect.addPoint(e.lngLat.lng, e.lngLat.lat);
    return;
  }
  const r = 12;
  const wpHit = map.getLayer(WP_LAYER)
    ? map.queryRenderedFeatures([[e.point.x - r, e.point.y - r], [e.point.x + r, e.point.y + r]], { layers: [WP_LAYER] })[0]
    : undefined;
  if (wpHit) {
    wp.open(String(wpHit.properties?.id));
    return;
  }
  const ql = queryLayers();
  const f = ql.length ? map.queryRenderedFeatures(e.point, { layers: ql })[0] : undefined;
  const lineLayers = state.geologyOpacity > 0 && styleReady(map) ? ["ob-lines", "ms-lines"].filter((id) => map.getLayer(id)) : [];
  const nearbyLines = f && lineLayers.length
    ? map.queryRenderedFeatures([[e.point.x - 14, e.point.y - 14], [e.point.x + 14, e.point.y + 14]], { layers: lineLayers })
    : undefined;
  const esdmOn = esdmOverlays.isAnyActive();
  if (!f && !esdmOn) {
    hideDetail();
    highlight(map, null);
    esdmOverlays.setFocusPolygon(null);
    activeFeature = null;
    activeIndexUnit = null;
    activeNearbyLines = undefined;
    return;
  }
  if (esdmOn) {
    // Prioritas lapisan atas: periksa overlay ESDM dulu tanpa menyorot geologi di bawahnya.
    void inspectTopEsdmThenFallback(e.lngLat.lng, e.lngLat.lat, f, nearbyLines).then(() => keepVisible(map.project(e.lngLat)));
    return;
  }
  if (f) {
    selectFeature(f, nearbyLines);
    keepVisible(e.point);
  }
});

const coordBar = $<HTMLButtonElement>("coordBar");
let lastCoordText = "";
function updateCoordBar(lat: number, lng: number) {
  lastCoordText = formatCoordReadout(lat, lng, map.getZoom());
  coordBar.textContent = lastCoordText;
}
coordBar.title = t("copyCoordHint");
coordBar.addEventListener("click", async () => {
  if (!lastCoordText) return;
  try {
    await navigator.clipboard.writeText(lastCoordText);
    toast(t("coordCopied"));
  } catch {
    toast(lastCoordText);
  }
});
const initC = map.getCenter();
updateCoordBar(initC.lat, initC.lng);
map.on("move", () => {
  if (isMobile() && !gps.isTracking()) {
    const c = map.getCenter();
    updateCoordBar(c.lat, c.lng);
  }
});
map.on("zoomend", () => {
  const fix = gps.lastFix();
  if (fix) return updateCoordBar(fix.lat, fix.lng);
  const c = map.getCenter();
  updateCoordBar(c.lat, c.lng);
});

const hoverTip = $<HTMLDivElement>("hoverTip");
map.on("mousemove", (e) => {
  if (!gps.isTracking()) updateCoordBar(e.lngLat.lat, e.lngLat.lng);
  // Selama peta digeser atau di-zoom, kueri fitur per gerakan kursor membuat animasi tersendat
  if (transect.isActive() || map.isMoving()) {
    hoverTip.hidden = true;
    return;
  }
  const ql = queryLayers();
  const feature = ql.length ? map.queryRenderedFeatures(e.point, { layers: ql })[0] : undefined;
  const esdmOn = esdmOverlays.isAnyActive();
  map.getCanvas().style.cursor = feature || esdmOn ? "pointer" : "";
  if (!isMobile()) hoverUnit(map, feature ?? null);
  if (!feature || isMobile()) {
    hoverTip.hidden = true;
    return;
  }
  const p = feature.properties as Record<string, unknown>;
  const title = String(p.formation || p.strat_name || p.name_orig || p.name || t("unnamed"));
  const age =
    feature.source === "orebit"
      ? [p.interval_base, p.interval_top].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).map((v) => intervalName(v, getLang())).join(" – ")
      : [p.b_int, p.t_int].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(" – ");
  hoverTip.textContent = title + (age ? "\n" + String(age) : "") + "\n" + t(esdmOn ? "hoverHintEsdm" : "hoverHint");
  hoverTip.hidden = false;
  const bounds = map.getContainer().getBoundingClientRect();
  const x = Math.min(e.point.x + 16, bounds.width - hoverTip.offsetWidth - 8);
  const y = Math.min(e.point.y + 16, bounds.height - hoverTip.offsetHeight - 8);
  hoverTip.style.left = Math.max(8, x) + "px";
  hoverTip.style.top = Math.max(8, y) + "px";
});
map.on("mouseout", () => {
  hoverTip.hidden = true;
  hoverUnit(map, null);
  if (!transect.isActive()) map.getCanvas().style.cursor = "";
});

initSearch(map, {
  onResults: () => {
    if (isMobile() && currentSnap === "peek") setSnap("half");
  },
  onPickFeature: (f) => selectFeature(f),
  onPickIndexUnit: (u) => selectIndexUnit(u),
  onPickEsdm: (hit) => void handlePickEsdmSearch(hit),
});

// ---------- PWA: pasang ke layar utama + offline + Mode Lapangan Play Store ----------
let aiChat: GeoAtlasChatApi | null = null;
let fieldMode: FieldModeController | null = null;
initInstall({ isMobile, toast });
initOffline({ map, toast });
fieldMode = initFieldMode({
  map,
  toast,
  saveBlob,
  getWaypoints: () => wp.all(),
  quickAddWaypoint: (lng, lat, fix, kind) => wp.quickAdd(lng, lat, fix, kind),
  openWaypoint: (id) => wp.open(id),
  getGpsFix: () => gps.lastFix(),
  ensureGpsOn: () => gps.ensureOn(),
  setTransectPoints: (pts) => {
    transect.setPoints(pts);
    saveSession({ transect: pts });
    transect.refresh();
  },
  toggleEsdm: (id) => esdmOverlays.toggle(id),
  isEsdmOn: (id) => esdmOverlays.isActive(id),
  isGeologyOn: () => state.geologyOpacity > 0,
  setGeologyOn: (on) => setGeologyOpacityValue(on ? lastNonZeroGeoOpacity : 0),
  switchBasemap: (base) => switchBasemap(base),
  getBasemap: () => state.basemap,
});

syncConfButtons();
syncBasemapButtons();
applyText();
applyMode();
if (isMobile() && !fieldMode.enabled) setSnap("peek");
else if (!isMobile() && window.innerHeight <= 500) collapseLeftPanelOnMediumViewport();

initGeoAtlasCommands({
  getViewport: () => {
    const c = map.getCenter();
    const b = map.getBounds();
    return {
      center: { lng: Number(c.lng.toFixed(6)), lat: Number(c.lat.toFixed(6)) },
      zoom: Number(map.getZoom().toFixed(2)),
      pitch: Number(map.getPitch().toFixed(1)),
      bearing: Number(map.getBearing().toFixed(1)),
      bounds: [
        Number(b.getWest().toFixed(6)),
        Number(b.getSouth().toFixed(6)),
        Number(b.getEast().toFixed(6)),
        Number(b.getNorth().toFixed(6)),
      ],
    };
  },
  getState: () => ({ ...state }),
  jumpRegion: (regionId: string) => {
    const found = REGIONS.find((r) => r.id === regionId);
    if (!found) return false;
    pushViewHistory();
    state.region = found.id;
    writeState(state);
    renderRegionBar();
    map.fitBounds(found.bbox, { padding: isMobile() ? 24 : 48, duration: 0 });
    return true;
  },
  updateFilters: (patch) => {
    if (patch.mode) state.mode = patch.mode;
    if (patch.ageMin !== undefined) state.ageMin = Math.max(0, Math.min(CONFIG.ageMaxMa, patch.ageMin));
    if (patch.ageMax !== undefined) state.ageMax = Math.max(state.ageMin, Math.min(CONFIG.ageMaxMa, patch.ageMax));
    if (patch.lithFilter !== undefined) state.lithFilter = patch.lithFilter || undefined;
    if (patch.confFilter !== undefined) state.confFilter = patch.confFilter;
    ageMin.value = String(Math.round(state.ageMin));
    ageMax.value = String(Math.round(state.ageMax));
    updateAgeReadout();
    syncConfButtons();
    renderEraBar();
    applyMode();
    applyFiltersToMap();
    syncActiveFilterBar();
    writeState(state);
  },
  selectUnit: (unit) => {
    const [w, s, e, n] = unit.bbox;
    pushViewHistory();
    map.fitBounds([[w, s], [e, n]], { maxZoom: 11, padding: isMobile() ? 24 : 60, duration: 0 });
    selectIndexUnit(unit);
  },
  setBasemap: (basemap, lines) => {
    if (basemap && basemap !== state.basemap) {
      state.basemap = basemap;
      if (basemap === "topo") state.topo = true;
      syncBasemapButtons();
      map.once("style.load", setupGeologyOnMap);
      map.setStyle(BASEMAPS[basemap]);
    }
    if (lines !== undefined) {
      state.lines = lines;
      $<HTMLInputElement>("linesToggle").checked = lines;
      setLinesVisible(map, lines);
    }
    writeState(state);
  },
  getActiveUnit: () => {
    if (activeIndexUnit) return { source: "index", ...activeIndexUnit };
    if (activeFeature) {
      return {
        source: activeFeature.source,
        properties: { ...(activeFeature.properties ?? {}) },
      };
    }
    return null;
  },
});

aiChat = initGeoAtlasChat({
  onBeforeOpen: () => {
    hideDetail();
    wp.close();
    transect.hide();
    collapseLeftPanelOnMediumViewport();
    if (isMobile()) setSnap("peek");
  },
});
for (const id of ["aiChatBtn", "aiChatMobileBtn"]) {
  document.getElementById(id)?.addEventListener("click", (e) => {
    aiChat?.toggle(e.currentTarget as HTMLElement);
  });
}
