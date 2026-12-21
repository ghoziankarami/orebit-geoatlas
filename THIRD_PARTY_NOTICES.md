# Third-party notices

GeoAtlas is AGPL-3.0-only code (see LICENSE). The components and data below keep their own licences.

## Code dependencies (bundled in the web app)

| Package | Version | Licence |
|---|---|---|
| maplibre-gl | 5.x | BSD-3-Clause |
| pmtiles | 4.x | BSD-3-Clause |

Run `npm ls --all` in `app/` for the full transitive list; the licence of each package is in its own `package.json` and `LICENSE` file.

## Data and map services

| Data | Provider | Licence and obligations |
|---|---|---|
| Geologic Litology map service (1:250,000 compilations, status May 2018) | Pusat Survei Geologi (PSG) / Badan Geologi, ESDM | PSG open licence: attribute the source; **do not sell**. Check the original sheet before any technical use. |
| Macrostrat geologic units | Macrostrat | CC BY 4.0. May contain original sources with their own attribution terms. |
| Basemap | OpenStreetMap contributors, OpenFreeMap, OpenMapTiles | ODbL 1.0 (data) and the OpenMapTiles/OpenFreeMap terms. Keep the attribution shown on the map. |
| Terrain elevation tiles | Mapterhorn (Terrarium encoding) | See https://mapterhorn.com/attribution |
| Live ESDM Geoportal overlays (WIUP & WIUP×IPPKH Sep 2025 snapshot, WIUP×Forest Mar 2026 snapshot, Forest Zones Oct 2025, Coal Resources Jun 2026, 1:1M Active Faults Apr 2026, KRB Volcano Hazards Mar 2026) | Ministry of ESDM One Map (`geoportal.esdm.go.id`: Ditjen Minerba, KLHK, PSG, PVMBG) | Public ArcGIS REST map services (`access: public`, periodic snapshots — not live MODI sync), streamed live on demand in the user's browser; never scraped, stored, bundled, or sold by Orebit. Attribution required; reference only — check live permit status on `modi.esdm.go.id`, `sigap.menlhk.go.id`, and `magma.esdm.go.id`. |
| Live Metal Mineral Resources overlay (`Potensi_Sumber_Daya_dan_Cadangan_Mineral_Logam`) | PSDMBP, Badan Geologi, Ministry of ESDM (`geoportal.esdm.go.id`) | Public MapServer (`access: public`) carrying PSDMBP metadata notice: *"Akses data terbatas dan publik dapat melihat pada geoportal.esdm.go.id"*. GeoAtlas streams map tiles/inspect views directly from ESDM without downloading, caching, or exporting raw datasets. |
| Orebit-derived PMTiles and `reference/` tables | Orebit | Derived from the sources above; they inherit those terms. The GPL does not apply to them. |

Per-sheet source, publisher and licence are listed in `reference/sources.csv` and in the app under **About & sources**.

## Not an official map

GeoAtlas output is a harmonised compilation, not an official geological map and not a Mineral Resource or Reserve statement.
