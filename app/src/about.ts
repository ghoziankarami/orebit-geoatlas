// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Orebit (Ghozian Islam Karami)
import { getLang } from "./i18n";

/** Halaman "Tentang & sumber": sumber data, lisensi, metodologi stratigrafi, cakupan 8 wilayah. */
const CONTENT = {
  id: `
    <h2 id="aboutTitle">Tentang Orebit GeoAtlas</h2>
    <p>GeoAtlas adalah atlas geologi interaktif untuk seluruh 8 wilayah kepulauan Indonesia (Sumatra, Bangka–Belitung, Jawa, Bali–Nusra, Kalimantan, Sulawesi, Maluku, dan Papua).
    Dikembangkan oleh <a href="https://orebit.id" target="_blank" rel="noopener">Orebit</a> untuk eksplorasi geologi, pengecekan wilayah, dan pembuatan penampang geologi regional.
    <a href="https://github.com/ghoziankarami/orebit-geoatlas" target="_blank" rel="noopener">Lihat kode sumber di GitHub ↗</a>.</p>

    <h3>Sumber data</h3>
    <table>
      <thead><tr><th>Sumber</th><th>Cakupan &amp; kegunaan</th><th>Lisensi</th></tr></thead>
      <tbody>
        <tr><td><a href="https://geologi.esdm.go.id/geomap" target="_blank" rel="noopener">Peta Geologi Bersistem Indonesia (P3G / PSG, Badan Geologi)</a></td><td>Kompilasi lembar peta geologi regional skala 1:250.000 &amp; 1:1.000.000 (status kompilasi digital Mei 2018; lembar asli P3G 1995–1998) untuk 8 wilayah Indonesia</td><td>Atribusi sumber P3G / Pusat Survei Geologi, Badan Geologi (tidak diperjualbelikan)</td></tr>
        <tr><td><a href="https://macrostrat.org" target="_blank" rel="noopener">Macrostrat</a></td><td>Peta geologi tinjauan regional pada tingkat zoom global</td><td>CC-BY 4.0</td></tr>
        <tr><td><a href="https://mapterhorn.com/attribution" target="_blank" rel="noopener">Mapterhorn Terrarium DTM</a> &amp; <a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a></td><td>Model elevasi digital (DEM/DTM) untuk penampang geologi bawah permukaan &amp; relief 3D, serta peta dasar OpenStreetMap</td><td>ODbL / OpenMapTiles</td></tr>
        <tr><td><a href="https://geoportal.esdm.go.id/" target="_blank" rel="noopener">Geoportal ESDM One Map Indonesia</a> (Ditjen Minerba, KLHK, PSDMBP, PSG, PVMBG)</td><td>Layanan peta publik langsung (<em>live-streamed</em> saat dicentang, tidak disimpan ulang): WIUP (semua izin tambang) &amp; WIUP yang beririsan PPKH (Sep 2025), WIUP menurut fungsi hutan (Mar 2026), areal PPKH (SK s/d Agu 2023), kawasan hutan (Okt 2025), karst &amp; batugamping (Mei 2018), mineral logam &amp; batubara (Jun 2026), mineral bukan logam &amp; batuan (Mei 2018), panas bumi (Des 2020), patahan aktif 1:1 juta (Apr 2026), KRB gunung api (Mar 2026), KRB gempa bumi, dan cekungan sedimen (Agu 2020)</td><td>Layanan publik terbuka Kementerian ESDM (UU KIP / Satu Data Indonesia); wajib atribusi, tidak diperjualbelikan, bukan sync real-time MODI &amp; bukan dokumen hukum. Khusus Potensi Mineral Logam mengikuti catatan PSDMBP (akses data unduhan terbatas; tampilan publik via Geoportal ESDM). Cek status izin terkini di <a href="https://modi.esdm.go.id/" target="_blank" rel="noopener">MODI ESDM</a> &amp; <a href="https://sigap.menlhk.go.id/" target="_blank" rel="noopener">SIGAP KLHK</a>.</td></tr>
      </tbody>
    </table>

    <h3>Metodologi stratigrafi &amp; penampang geologi</h3>
    <ol>
      <li><strong>Standarisasi Skala Waktu (ICS):</strong> Setiap formasi dan satuan batuan diselaraskan ke rentang umur <em>International Chronostratigraphic Chart</em> (dalam jutaan tahun lalu / Ma) dari Kuarter hingga Prakambrium.</li>
      <li><strong>Klasifikasi Litologi &amp; Struktur:</strong> Satuan batuan dikelompokkan ke dalam 8 kelas litologi utama (Endapan Permukaan, Karbonat, Sedimen Klastik, Vulkanik, Plutonik Felsik, Plutonik Mafik–Ultramafik, Metamorf, dan Melange) beserta struktur sesar, lipatan, kelurusan, dan kontak geologi.</li>
      <li><strong>Penampang Geologi &amp; Cek Lokasi SHP:</strong> Menggabungkan profil topografi DTM, arsitektur perlapisan batuan berdasarkan hukum superposisi &amp; hubungan potong-memotong (<em>cross-cutting</em>), perpotongan bidang sesar, serta tumpang-susun (<em>overlay</em>) poligon SHP/GeoJSON/KML langsung di browser.</li>
    </ol>

    <h3>Batasan penggunaan &amp; status independen</h3>
    <p>Orebit GeoAtlas adalah aplikasi independen buatan <a href="https://orebit.id" target="_blank" rel="noopener">Orebit</a> dan <strong>tidak berafiliasi maupun mewakili Kementerian ESDM, Badan Geologi, atau KLHK</strong>.
    Peta ini merupakan kompilasi referensi skala regional dan bukan peta resmi untuk keputusan hukum perizinan atau rekayasa tapak detail.
    Selalu rujuk lembar peta geologi asli Badan Geologi serta <a href="https://modi.esdm.go.id/" target="_blank" rel="noopener">MODI ESDM</a> untuk keputusan resmi.</p>
  `,
  en: `
    <h2 id="aboutTitle">About Orebit GeoAtlas</h2>
    <p>GeoAtlas is an interactive regional geologic atlas covering all 8 Indonesian archipelago regions (Sumatra, Bangka–Belitung, Java, Bali–Nusra, Kalimantan, Sulawesi, Maluku, and Papua).
    Built by <a href="https://orebit.id" target="_blank" rel="noopener">Orebit</a> for geological exploration, concession location checking, and regional geological cross-sections.
    <a href="https://github.com/ghoziankarami/orebit-geoatlas" target="_blank" rel="noopener">View source code on GitHub ↗</a>.</p>

    <h3>Data sources</h3>
    <table>
      <thead><tr><th>Source</th><th>Coverage &amp; usage</th><th>License</th></tr></thead>
      <tbody>
        <tr><td><a href="https://geologi.esdm.go.id/geomap" target="_blank" rel="noopener">Systematic Geological Map of Indonesia (P3G / PSG, Geological Agency)</a></td><td>1:250,000 &amp; 1:1,000,000 regional geological map compilation (digital compilation status May 2018; original P3G sheets 1995–1998) across all 8 regions</td><td>Attribution to P3G / Center for Geological Survey (non-commercial)</td></tr>
        <tr><td><a href="https://macrostrat.org" target="_blank" rel="noopener">Macrostrat</a></td><td>Global-scale overview geology at low zoom levels</td><td>CC-BY 4.0</td></tr>
        <tr><td><a href="https://mapterhorn.com/attribution" target="_blank" rel="noopener">Mapterhorn Terrarium DTM</a> &amp; <a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a></td><td>Digital elevation model (DEM/DTM) for subsurface geological cross-sections &amp; 3D terrain, plus OpenStreetMap basemaps</td><td>ODbL / OpenMapTiles</td></tr>
        <tr><td><a href="https://geoportal.esdm.go.id/" target="_blank" rel="noopener">ESDM One Map Geoportal</a> (Minerba, KLHK, PSDMBP, PSG, PVMBG)</td><td>On-demand live-streamed public map services (never re-hosted or bundled): WIUP (all mining permits) &amp; WIUP overlapping a PPKH (Sep 2025), WIUP by forest function (Mar 2026), PPKH areas (decrees to Aug 2023), forest zones (Oct 2025), karst &amp; limestone (May 2018), metallic minerals &amp; coal (Jun 2026), non-metallic minerals &amp; rocks (May 2018), geothermal (Dec 2020), 1:1M active faults (Apr 2026), volcanic hazard zones (Mar 2026), earthquake hazard zones, and sedimentary basins (Aug 2020)</td><td>Public Ministry of ESDM web services (Indonesia Public Information / One Data framework); attribution required, non-commercial reference only, not live MODI sync and not a legal permit document. Metal Mineral layer carries PSDMBP restricted-download notice (public viewing via ESDM Geoportal). Check live permit status on <a href="https://modi.esdm.go.id/" target="_blank" rel="noopener">MODI ESDM</a> &amp; <a href="https://sigap.menlhk.go.id/" target="_blank" rel="noopener">KLHK SIGAP</a>.</td></tr>
      </tbody>
    </table>

    <h3>Stratigraphic methodology &amp; geological cross-sections</h3>
    <ol>
      <li><strong>ICS Chronostratigraphic Standardization:</strong> Every formation and rock unit is harmonized to the <em>International Chronostratigraphic Chart</em> age intervals (in Ma, from Quaternary to Precambrian).</li>
      <li><strong>Lithological &amp; Structural Classification:</strong> Rock units are organized into 8 primary lithology classes (Unconsolidated, Carbonate, Siliciclastic, Volcanic, Felsic Plutonic, Mafic–Ultramafic Plutonic, Metamorphic, and Melange) alongside fault, fold, lineament, and contact structures.</li>
      <li><strong>Geological Cross-Sections &amp; SHP Location Check:</strong> Combines DTM elevation profiles, subsurface stratigraphic superposition &amp; plutonic cross-cutting relationships, fault plane intersections, and client-side SHP/GeoJSON/KML polygon overlay.</li>
    </ol>

    <h3>Limitations &amp; independent status</h3>
    <p>Orebit GeoAtlas is an independent app built by <a href="https://orebit.id" target="_blank" rel="noopener">Orebit</a> and is <strong>not affiliated with or representing the Ministry of ESDM, Geological Agency, or KLHK</strong>.
    This compilation is intended for regional geological reference and preliminary exploration, not legal permitting or site-specific engineering design.
    Always consult original Geological Agency map sheets and <a href="https://modi.esdm.go.id/" target="_blank" rel="noopener">MODI ESDM</a> for official decisions.</p>
  `,
} as const;

export function renderAbout() {
  document.getElementById("aboutBody")!.innerHTML = CONTENT[getLang()];
}
