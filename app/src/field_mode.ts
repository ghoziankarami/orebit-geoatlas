// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Orebit (Ghozian Islam Karami)
// Mode Lapangan khusus Android Play Store (TWA) & URL /app/?mode=field:
// fokus pengumpulan data lapangan (quick-capture singkapan/sampel/struktur/foto, GPS tracklog, offline, share)
// tanpa mengubah perilaku maupun tata letak mode Desktop/Web standar (/app/).
import type maplibregl from "maplibre-gl";
import { esc } from "./detail";
import type { Fix } from "./gps";
import { getLang, t } from "./i18n";
import { styleReady } from "./layers";
import { kindOf, toGpx, type Waypoint, type WpKind } from "./waypoints";

export interface TrackPoint {
  lat: number;
  lng: number;
  elevM: number | null;
  accM: number | null;
  time: string;
}

const TRACK_KEY = "geoatlas.tracklog.v1";
const TRACK_SRC = "field-track-src";
const TRACK_LINE = "field-track-line";

export function isFieldModeUrl(search = typeof location !== "undefined" ? location.search : ""): boolean {
  try {
    return new URLSearchParams(search).get("mode") === "field";
  } catch {
    return false;
  }
}

export function haversineMeters(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const R = 6_371_000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const s1 = Math.sin(dLat / 2);
  const s2 = Math.sin(dLng / 2);
  const h = s1 * s1 + Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * s2 * s2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Tambah titik GPS baru bila akurasi layak (<= 65 m) dan berjarak >= minDistM dari titik terakhir. */
export function appendTrackPoint(
  points: readonly TrackPoint[],
  fix: Fix,
  minDistM = 8,
  nowIso = new Date().toISOString(),
): TrackPoint[] {
  if (!Number.isFinite(fix.lat) || !Number.isFinite(fix.lng)) return [...points];
  if (Number.isFinite(fix.acc) && fix.acc > 65) return [...points];
  const last = points[points.length - 1];
  if (last && haversineMeters(last.lat, last.lng, fix.lat, fix.lng) < minDistM) {
    return [...points];
  }
  return [
    ...points,
    {
      lat: fix.lat,
      lng: fix.lng,
      elevM: fix.alt,
      accM: fix.acc,
      time: nowIso,
    },
  ];
}

export function trackDistanceKm(points: readonly TrackPoint[]): number {
  let meters = 0;
  for (let i = 1; i < points.length; i++) {
    meters += haversineMeters(points[i - 1].lat, points[i - 1].lng, points[i].lat, points[i].lng);
  }
  return meters / 1000;
}

export function sampleTrackForTransect(points: readonly TrackPoint[], maxPts = 12): Array<{ lng: number; lat: number }> {
  if (points.length <= 2) return points.map((p) => ({ lng: p.lng, lat: p.lat }));
  if (points.length <= maxPts) return points.map((p) => ({ lng: p.lng, lat: p.lat }));
  const out: Array<{ lng: number; lat: number }> = [];
  const step = (points.length - 1) / (maxPts - 1);
  for (let i = 0; i < maxPts; i++) {
    const pt = points[Math.min(points.length - 1, Math.round(i * step))];
    out.push({ lng: pt.lng, lat: pt.lat });
  }
  return out;
}

export function trackToGpx(points: readonly TrackPoint[], name = "Orebit Field Traverse"): string {
  const safeName = name.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const seg = points
    .map(
      (p) =>
        `      <trkpt lat="${p.lat.toFixed(7)}" lon="${p.lng.toFixed(7)}">${p.elevM !== null ? `<ele>${p.elevM.toFixed(1)}</ele>` : ""}<time>${p.time}</time></trkpt>`,
    )
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Orebit GeoAtlas Field" xmlns="http://www.topografix.com/GPX/1/1">\n  <trk>\n    <name>${safeName}</name>\n    <trkseg>\n${seg}\n    </trkseg>\n  </trk>\n</gpx>\n`;
}

function loadTrack(): TrackPoint[] {
  try {
    const raw = JSON.parse(localStorage.getItem(TRACK_KEY) || "[]");
    if (!Array.isArray(raw)) return [];
    return raw.filter((p) => p && Number.isFinite(p.lat) && Number.isFinite(p.lng));
  } catch {
    return [];
  }
}

function persistTrack(points: readonly TrackPoint[]) {
  try {
    localStorage.setItem(TRACK_KEY, JSON.stringify(points));
  } catch {
    // Storage penuh/terblokir
  }
}

export async function shareOrDownloadFile(blob: Blob, filename: string, saveBlob: (b: Blob, n: string) => void): Promise<boolean> {
  try {
    const file = new File([blob], filename, { type: blob.type || "application/octet-stream" });
    const nav = navigator as Navigator & {
      canShare?: (data: { files?: File[] }) => boolean;
      share?: (data: { files?: File[]; title?: string }) => Promise<void>;
    };
    if (nav.canShare?.({ files: [file] }) && nav.share) {
      await nav.share({ files: [file], title: filename });
      return true;
    }
  } catch (err) {
    if ((err as { name?: string })?.name === "AbortError") return false;
  }
  saveBlob(blob, filename);
  return true;
}

export interface FieldModeDeps {
  map: maplibregl.Map;
  toast: (msg: string) => void;
  saveBlob: (blob: Blob, filename: string) => void;
  getWaypoints: () => readonly Waypoint[];
  quickAddWaypoint: (lng: number, lat: number, fix: Fix | null, kind: WpKind) => void;
  openWaypoint: (id: string) => void;
  getGpsFix: () => Fix | null;
  ensureGpsOn: () => void;
  setTransectPoints: (pts: Array<{ lng: number; lat: number }>) => void;
  toggleEsdm: (id: "wiup" | "hutan") => boolean;
  isEsdmOn: (id: "wiup" | "hutan") => boolean;
  isGeologyOn: () => boolean;
  setGeologyOn: (on: boolean) => void;
  switchBasemap: (base: "light" | "satellite" | "topo") => void;
  getBasemap: () => string;
}

export interface FieldModeController {
  enabled: boolean;
  onGpsFix: (fix: Fix) => void;
  refresh: () => void;
  closeSheet: () => void;
}

interface TrackGeoJson {
  type: "FeatureCollection";
  features: Array<{
    type: "Feature";
    properties: Record<string, never>;
    geometry: { type: "LineString"; coordinates: number[][] };
  }>;
}

export function initFieldMode(deps: FieldModeDeps): FieldModeController {
  if (!isFieldModeUrl()) {
    return { enabled: false, onGpsFix: () => {}, refresh: () => {}, closeSheet: () => {} };
  }

  document.documentElement.classList.add("is-field-mode");
  document.documentElement.style.setProperty("--sheet-h", "calc(62px + env(safe-area-inset-bottom, 0px))");
  let track = loadTrack();
  let recording = false;
  let activeTab: "map" | "capture" | "data" | "offline" = "map";

  // Floating track recording pill at top-left
  const trackPill = document.createElement("button");
  trackPill.type = "button";
  trackPill.className = "field-track-pill";
  trackPill.id = "fieldTrackPill";
  trackPill.hidden = true;
  document.body.appendChild(trackPill);

  // Sheet overlay above bottom nav
  const sheet = document.createElement("section");
  sheet.className = "field-sheet";
  sheet.id = "fieldSheet";
  sheet.hidden = true;
  document.body.appendChild(sheet);

  // Bottom 4-tab navigation bar
  const nav = document.createElement("nav");
  nav.className = "field-nav";
  nav.id = "fieldNav";
  nav.setAttribute("aria-label", "Navigasi lapangan");
  document.body.appendChild(nav);

  function drawTrack() {
    if (!styleReady(deps.map)) return;
    const coords = track.map((p) => [p.lng, p.lat]);
    const data: TrackGeoJson = {
      type: "FeatureCollection",
      features:
        coords.length >= 2
          ? [{ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: coords } }]
          : [],
    };
    const src = deps.map.getSource(TRACK_SRC) as maplibregl.GeoJSONSource | undefined;
    if (src) {
      src.setData(data as unknown as Parameters<maplibregl.GeoJSONSource["setData"]>[0]);
    } else if (coords.length >= 2) {
      deps.map.addSource(TRACK_SRC, { type: "geojson", data: data as unknown as Parameters<maplibregl.GeoJSONSource["setData"]>[0] });
      deps.map.addLayer({
        id: TRACK_LINE,
        type: "line",
        source: TRACK_SRC,
        paint: {
          "line-color": "#e8590c",
          "line-width": 3.5,
          "line-dasharray": [2, 1.5],
          "line-opacity": 0.92,
        },
      });
    }
  }

  function formatDist(km: number): string {
    return km < 1 ? `${Math.round(km * 1000)} m` : `${km.toFixed(2)} km`;
  }

  function syncTrackPill() {
    const isEn = getLang() === "en";
    if (!recording && !track.length) {
      trackPill.hidden = true;
      return;
    }
    trackPill.hidden = false;
    trackPill.classList.toggle("is-rec", recording);
    const dist = formatDist(trackDistanceKm(track));
    trackPill.textContent = recording
      ? `${isEn ? "REC Track" : "REKAM"} · ${dist} (${track.length})`
      : `${isEn ? "Track" : "Lintasan"} · ${dist}`;
  }

  function setTab(tab: typeof activeTab) {
    activeTab = activeTab === tab && tab !== "map" ? "map" : tab;
    renderNav();
    renderSheet();
  }

  function triggerQuickCapture(kind: WpKind) {
    const fix = deps.getGpsFix();
    const center = deps.map.getCenter();
    const lng = fix ? fix.lng : center.lng;
    const lat = fix ? fix.lat : center.lat;
    if (!fix) {
      deps.ensureGpsOn();
      deps.toast(t("fieldUsingCenter"));
    }
    activeTab = "map";
    renderNav();
    renderSheet();
    deps.quickAddWaypoint(lng, lat, fix, kind);
    if (kind === "photo") {
      window.setTimeout(() => {
        document.getElementById("wpPhotoCam")?.click();
      }, 120);
    }
  }

  function renderNav() {
    const wpCount = deps.getWaypoints().length;
    const badge = wpCount > 0 ? `<span class="field-badge">${wpCount}</span>` : "";
    nav.innerHTML = `
      <button type="button" class="field-tab${activeTab === "map" ? " is-active" : ""}" data-ftab="map">
        <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M3 6.5 9 4l6 2.5L21 4v13.5L15 20l-6-2.5L3 20Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>
        <span>${esc(t("fieldTabMap"))}</span>
      </button>
      <button type="button" class="field-tab field-tab-cta${activeTab === "capture" ? " is-active" : ""}" data-ftab="capture">
        <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>
        <span>${esc(t("fieldTabCapture"))}</span>
      </button>
      <button type="button" class="field-tab${activeTab === "data" ? " is-active" : ""}" data-ftab="data">
        <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h10" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>
        <span>${esc(t("fieldTabData"))}${badge}</span>
      </button>
      <button type="button" class="field-tab${activeTab === "offline" ? " is-active" : ""}" data-ftab="offline">
        <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M12 3v12m0 0-4-4m4 4 4-4M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>
        <span>${esc(t("fieldTabOffline"))}</span>
      </button>
    `;
    nav.querySelectorAll<HTMLButtonElement>("button[data-ftab]").forEach((btn) => {
      btn.addEventListener("click", () => setTab(btn.dataset.ftab as typeof activeTab));
    });
  }

  function renderSheet() {
    if (activeTab === "map") {
      sheet.hidden = true;
      sheet.innerHTML = "";
      return;
    }
    sheet.hidden = false;
    const isEn = getLang() === "en";

    if (activeTab === "capture") {
      const fix = deps.getGpsFix();
      const gpsNote = fix
        ? `${fix.lat.toFixed(5)}°, ${fix.lng.toFixed(5)}° · ±${Math.round(fix.acc)} m`
        : t("fieldGpsOffHint");
      sheet.innerHTML = `
        <div class="field-sheet-head">
          <h3>${esc(t("fieldCaptureTitle"))}</h3>
          <button type="button" class="icon-btn" id="fieldSheetClose" aria-label="Tutup">×</button>
        </div>
        <p class="field-sheet-sub">${esc(gpsNote)}</p>
        <div class="field-cap-grid">
          <button type="button" class="field-cap-card" data-cap="outcrop"><b>${esc(t("wpKind_outcrop"))}</b><small>${esc(isEn ? "Rock outcrop + unit" : "Singkapan + formasi")}</small></button>
          <button type="button" class="field-cap-card" data-cap="sample"><b>${esc(t("wpKind_sample"))}</b><small>${esc(isEn ? "Rock / assay sample" : "Sampel batuan / bijih")}</small></button>
          <button type="button" class="field-cap-card" data-cap="structure"><b>${esc(t("wpKind_structure"))}</b><small>${esc(isEn ? "Strike / Dip (RHR)" : "Strike / Dip (RHR)")}</small></button>
          <button type="button" class="field-cap-card" data-cap="photo"><b>${esc(t("wpKind_photo"))}</b><small>${esc(isEn ? "Camera + azimuth" : "Kamera + arah foto")}</small></button>
        </div>
        <button type="button" class="field-track-btn${recording ? " is-rec" : ""}" id="fieldTrackToggle">
          ${esc(recording ? t("fieldTrackStop") : t("fieldTrackStart"))}
          <span>${esc(formatDist(trackDistanceKm(track)))} · ${track.length} pts</span>
        </button>
      `;
      sheet.querySelectorAll<HTMLButtonElement>("button[data-cap]").forEach((btn) => {
        btn.addEventListener("click", () => triggerQuickCapture(btn.dataset.cap as WpKind));
      });
      document.getElementById("fieldTrackToggle")?.addEventListener("click", () => {
        recording = !recording;
        if (recording) {
          deps.ensureGpsOn();
          const cur = deps.getGpsFix();
          if (cur) {
            track = appendTrackPoint(track, cur, 0);
            persistTrack(track);
            drawTrack();
          }
          deps.toast(t("fieldTrackStarted"));
        } else {
          deps.toast(t("fieldTrackStopped"));
        }
        syncTrackPill();
        renderSheet();
      });
    } else if (activeTab === "data") {
      const wps = deps.getWaypoints();
      const dist = formatDist(trackDistanceKm(track));
      const wpHtml = wps.length
        ? `<ul class="field-wp-list">${wps
            .slice()
            .reverse()
            .map(
              (w) =>
                `<li><button type="button" data-fwp="${esc(w.id)}"><b>${esc(w.name)}</b><span>${esc(t(`wpKind_${kindOf(w)}` as Parameters<typeof t>[0]))} · ${esc(w.unit || `${w.lat.toFixed(4)}, ${w.lng.toFixed(4)}`)}</span></button></li>`,
            )
            .join("")}</ul>`
        : `<p class="muted">${esc(t("fieldNoData"))}</p>`;

      sheet.innerHTML = `
        <div class="field-sheet-head">
          <h3>${esc(t("fieldDataTitle"))} (${wps.length})</h3>
          <button type="button" class="icon-btn" id="fieldSheetClose" aria-label="Tutup">×</button>
        </div>
        <div class="field-share-row">
          <button type="button" class="btn primary" id="fieldShareZip" ${wps.length ? "" : "disabled"}>${esc(t("fieldShareZip"))}</button>
          <button type="button" class="btn" id="fieldShareGpx" ${wps.length ? "" : "disabled"}>${esc(t("fieldShareGpx"))}</button>
          <button type="button" class="btn" id="fieldImportPkg">${esc(t("fieldImportPkg"))}</button>
        </div>
        ${
          track.length >= 2
            ? `<div class="field-track-card">
                <div><b>${esc(t("fieldTrackLabel"))}</b><small>${esc(dist)} · ${track.length} pts</small></div>
                <div class="field-track-acts">
                  <button type="button" class="btn" id="fieldTrackSection">${esc(t("fieldTrackToSection"))}</button>
                  <button type="button" class="btn" id="fieldTrackGpx">GPX</button>
                  <button type="button" class="btn" id="fieldTrackClear">×</button>
                </div>
              </div>`
            : ""
        }
        ${wpHtml}
      `;
      sheet.querySelectorAll<HTMLButtonElement>("button[data-fwp]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const id = btn.dataset.fwp;
          const w = wps.find((x) => x.id === id);
          if (!w) return;
          activeTab = "map";
          renderNav();
          renderSheet();
          deps.map.flyTo({ center: [w.lng, w.lat], zoom: Math.max(deps.map.getZoom(), 14), duration: 700 });
          deps.openWaypoint(w.id);
        });
      });
      document.getElementById("fieldShareZip")?.addEventListener("click", () => {
        const shareBtn = document.getElementById("wpShare") as HTMLButtonElement | null;
        if (shareBtn && !shareBtn.hidden && !shareBtn.disabled) shareBtn.click();
        else document.getElementById("wpExportPkg")?.click();
      });
      document.getElementById("fieldImportPkg")?.addEventListener("click", () => {
        document.getElementById("wpImport")?.click();
      });
      document.getElementById("fieldShareGpx")?.addEventListener("click", () => {
        const stamp = new Date().toISOString().slice(0, 10);
        void shareOrDownloadFile(
          new Blob([toGpx(wps)], { type: "application/gpx+xml" }),
          `orebit-waypoints-${stamp}.gpx`,
          deps.saveBlob,
        );
      });
      document.getElementById("fieldTrackSection")?.addEventListener("click", () => {
        deps.setTransectPoints(sampleTrackForTransect(track));
        activeTab = "map";
        renderNav();
        renderSheet();
      });
      document.getElementById("fieldTrackGpx")?.addEventListener("click", () => {
        const stamp = new Date().toISOString().slice(0, 10);
        void shareOrDownloadFile(
          new Blob([trackToGpx(track)], { type: "application/gpx+xml" }),
          `orebit-track-${stamp}.gpx`,
          deps.saveBlob,
        );
      });
      document.getElementById("fieldTrackClear")?.addEventListener("click", () => {
        if (!window.confirm(t("fieldTrackClearConfirm"))) return;
        recording = false;
        track = [];
        persistTrack(track);
        drawTrack();
        syncTrackPill();
        renderSheet();
      });
    } else if (activeTab === "offline") {
      const base = deps.getBasemap();
      const geoOn = deps.isGeologyOn();
      const wiupOn = deps.isEsdmOn("wiup");
      const hutanOn = deps.isEsdmOn("hutan");
      sheet.innerHTML = `
        <div class="field-sheet-head">
          <h3>${esc(t("fieldOfflineTitle"))}</h3>
          <button type="button" class="icon-btn" id="fieldSheetClose" aria-label="Tutup">×</button>
        </div>
        <div class="field-off-block">
          <button type="button" class="btn primary" id="fieldSaveOfflineBtn">${esc(t("offSave"))}</button>
          <p class="field-sheet-sub">${esc(t("fieldOfflineHint"))}</p>
        </div>
        <div class="field-off-block">
          <p class="popover-label">${esc(t("basemapTitle"))}</p>
          <div class="field-base-row">
            <button type="button" class="btn${base === "light" ? " primary" : ""}" data-fbase="light">${esc(t("baseLight"))}</button>
            <button type="button" class="btn${base === "satellite" ? " primary" : ""}" data-fbase="satellite">${esc(t("baseSat"))}</button>
            <button type="button" class="btn${base === "topo" ? " primary" : ""}" data-fbase="topo">${esc(t("baseTopo"))}</button>
          </div>
        </div>
        <div class="field-off-block field-toggles">
          <label class="toggle"><input type="checkbox" id="fieldGeoCb" ${geoOn ? "checked" : ""} /> <span>${esc(t("geologyToggle"))}</span></label>
          <label class="toggle"><input type="checkbox" id="fieldWiupCb" ${wiupOn ? "checked" : ""} /> <span>${esc(isEn ? "Mining Permits / WIUP (Sep 2025)" : "WIUP Pertambangan (Sep 2025)")}</span></label>
          <label class="toggle"><input type="checkbox" id="fieldHutanCb" ${hutanOn ? "checked" : ""} /> <span>${esc(isEn ? "Forest Zones (Oct 2025)" : "Kawasan Hutan (Okt 2025)")}</span></label>
        </div>
        <div class="field-off-foot">
          <a href="/app/" class="link-btn">${esc(t("fieldOpenFullWeb"))}</a>
          <button type="button" class="link-btn" id="fieldAboutBtn">${esc(t("about"))}</button>
        </div>
      `;
      document.getElementById("fieldSaveOfflineBtn")?.addEventListener("click", () => {
        activeTab = "map";
        renderNav();
        renderSheet();
        document.getElementById("offSave")?.click();
      });
      sheet.querySelectorAll<HTMLButtonElement>("button[data-fbase]").forEach((b) => {
        b.addEventListener("click", () => {
          deps.switchBasemap(b.dataset.fbase as "light" | "satellite" | "topo");
          renderSheet();
        });
      });
      document.getElementById("fieldGeoCb")?.addEventListener("change", (ev) => {
        deps.setGeologyOn((ev.target as HTMLInputElement).checked);
      });
      document.getElementById("fieldWiupCb")?.addEventListener("change", () => {
        deps.toggleEsdm("wiup");
      });
      document.getElementById("fieldHutanCb")?.addEventListener("change", () => {
        deps.toggleEsdm("hutan");
      });
      document.getElementById("fieldAboutBtn")?.addEventListener("click", () => {
        document.getElementById("aboutBtn")?.click();
      });
    }

    document.getElementById("fieldSheetClose")?.addEventListener("click", () => setTab("map"));
  }

  trackPill.addEventListener("click", () => setTab("data"));

  // Render initial state
  renderNav();
  syncTrackPill();

  return {
    enabled: true,
    onGpsFix: (fix: Fix) => {
      if (!recording) return;
      const next = appendTrackPoint(track, fix);
      if (next.length !== track.length) {
        track = next;
        persistTrack(track);
        drawTrack();
        syncTrackPill();
      }
    },
    refresh: () => {
      drawTrack();
      renderNav();
      syncTrackPill();
      if (activeTab !== "map") renderSheet();
    },
    closeSheet: () => {
      if (activeTab !== "map") {
        activeTab = "map";
        renderNav();
        renderSheet();
      }
    },
  };
}
