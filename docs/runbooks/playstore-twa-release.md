# Runbook Rilis Google Play Store (Android TWA) — Orebit GeoAtlas (`id.orebit.geoatlas`)

Panduan resmi untuk mengemas dan mempublikasikan **Orebit GeoAtlas** (`https://atlas.orebit.id/app/?source=pwa`) ke **Google Play Store** sebagai **Trusted Web Activity (TWA)** berbasis Bubblewrap tanpa perlu menulis ulang aplikasi.

---

## 1. Identitas Paket & Arsitektur TWA

- **Package ID:** `id.orebit.geoatlas`
- **Host terverifikasi:** `atlas.orebit.id`
- **Start URL (Play Store Field Mode):** `https://atlas.orebit.id/app/?mode=field&source=pwa` (juga dapat dibuka langsung lewat `https://atlas.orebit.id/field/`). Versi Desktop & Web lengkap di `https://atlas.orebit.id/app/` tetap 100% terpisah dan tidak berubah.
- **Konfigurasi TWA:** `android-twa/twa-manifest.json`
- **Location Delegation:** **Aktif** (`features.locationDelegation.enabled = true`) sehingga GPS Android diteruskan langsung ke fitur pelacakan lapangan & waypoint tanpa prompt ganda.
- **Digital Asset Links:** `app/public/.well-known/assetlinks.json` (disajikan live di `https://atlas.orebit.id/.well-known/assetlinks.json` agar *address bar* Chrome hilang sepenuhnya di dalam aplikasi).
- **Keamanan Keystore:** `android-twa/android.keystore` dan seluruh file `*.keystore`/`*.jks`/`*.aab`/`*.apk` sudah di-gitignore — **jangan pernah di-commit ke Git**; simpan cadangan keystore + passwordnya di password manager Anda.

---

## 2. Langkah Build AAB (`.aab`) di Komputer Anda

1. Pastikan JDK 17 tersedia (atau biarkan Bubblewrap mengunduh otomatis):
   ```bash
   brew install --cask temurin@17   # opsional di macOS
   ```
2. Jalankan skrip build TWA:
   ```bash
   bash ops/scripts/playstore/build-twa.sh
   ```
   Saat pertama kali berjalan, Bubblewrap akan meminta Anda membuat `android-twa/android.keystore` (catat password keystore & alias `orebit-geoatlas`). Output:
   - `android-twa/app-release-bundle.aab` (untuk diunggah ke Google Play Console)
   - `android-twa/app-release-signed.apk` (untuk uji lokal di HP Android Anda)

---

## 3. Verifikasi Digital Asset Links (Menghilangkan Address Bar Chrome)

1. Di **Google Play Console** → pilih aplikasi **Orebit GeoAtlas** → **Test and release → Setup → App signing**.
2. Salin **SHA-256 certificate fingerprint** dari **App signing key certificate** (dan opsional juga **Upload key certificate** untuk uji lokal).
3. Jalankan:
   ```bash
   python3 ops/scripts/playstore/set-assetlinks.py "<SHA256_PLAY_APP_SIGNING>" "<SHA256_UPLOAD_KEY>"
   ```
4. Commit `app/public/.well-known/assetlinks.json`, bangun `app/dist`, dan deploy ke `atlas.orebit.id`.
5. Verifikasi live:
   ```bash
   curl -fsS https://atlas.orebit.id/.well-known/assetlinks.json
   ```
   Pastikan `Content-Type: application/json` dan `package_name` adalah `id.orebit.geoatlas`.

---

## 4. Teks Listing Play Store (Siap Copy-Paste & Lolos Kebijakan Data Pemerintah)

### Nama Aplikasi (≤ 30 karakter)
`Orebit GeoAtlas`

### Deskripsi Singkat (≤ 80 karakter)
- **ID:** `Peta geologi Indonesia 1:250k, penampang, GPS lapangan & referensi WIUP ESDM.`
- **EN:** `Indonesia 1:250k geological atlas, cross-sections, field GPS & ESDM WIUP view.`

### Deskripsi Lengkap (ID — wajib menyertakan disclaimer non-pemerintah & sumber `.go.id`)
```text
Orebit GeoAtlas adalah peta geologi interaktif Indonesia (8 wilayah kepulauan: Sumatra, Bangka–Belitung, Jawa, Bali–Nusra, Kalimantan, Sulawesi, Maluku, dan Papua) yang dirancang untuk eksplorasi geologi, studi lapangan, dan pendidikan kebumian.

FITUR UTAMA
• Peta Geologi 1:250.000 & 1:1.000.000: filter interaktif berdasarkan skala waktu ICS (Kuarter hingga Prakambrium) dan 8 kelas litologi.
• Penampang Geologi (Cross-Section): tarik garis lintasan di peta untuk membuat profil topografi DTM & perlapisan batuan lengkap dengan perbesaran vertikal (VE 1×–10×) serta ekspor PNG/SVG.
• Mode Lapangan & Offline: GPS live (Lat/Lon + UTM), waypoint singkapan/sampel/struktur (strike/dip + foto), ekspor GPX/CSV/Paket Lapangan (.zip), dan simpan area peta offline.
• Overlay Publik Geoportal ESDM (Live View): 14 layer dalam 4 grup: izin & kawasan (WIUP, WIUP menurut fungsi hutan, WIUP yang beririsan PPKH, areal PPKH, kawasan hutan, karst), sumber daya (mineral logam, mineral bukan logam, batubara, panas bumi), bahaya geologi (patahan aktif, KRB gunung api, KRB gempa bumi), dan cekungan sedimen — dilengkapi pencarian perusahaan/WIUP dan ekspor PDF/PNG kartografis.
• Impor SHP / GeoJSON / KML langsung di perangkat (tanpa unggah ke server).
• Mode Peta Terang, Gelap, Topografi 3D, dan Satelit.

PERNYATAAN INDEPENDEN & SUMBER DATA RESMI
Orebit GeoAtlas adalah aplikasi independen yang dikembangkan oleh Orebit (https://orebit.id) dan TIDAK berafiliasi dengan, tidak disponsori oleh, serta tidak mewakili Kementerian ESDM, Badan Geologi, maupun Kementerian LHK Republik Indonesia.

Seluruh data geologi dan overlay publik bersumber langsung dari layanan terbuka resmi instansi terkait (tampilan referensi, bukan dokumen hukum perizinan):
• Peta Geologi Bersistem Indonesia (kompilasi Mei 2018): Pusat Survei Geologi, Badan Geologi — https://geologi.esdm.go.id/geomap
• Overlay Publik (snapshot berkala Geoportal ESDM One Map): https://geoportal.esdm.go.id/
• Verifikasi resmi izin pertambangan (live): MODI ESDM — https://modi.esdm.go.id/
• Verifikasi kawasan hutan: SIGAP KLHK — https://sigap.menlhk.go.id/
• Pantauan kebencanaan gunung api: MAGMA PVMBG — https://magma.esdm.go.id/
```

---

## 5. Pengisian Formulir Google Play Console

| Bagian Play Console | Jawaban yang Tepat |
|---|---|
| **App Access** | All functionality is available without special access (tanpa login wajib). |
| **Government Apps** | **No** (aplikasi independen; sumber data `.go.id` dan disclaimer non-afiliasi dicantumkan jelas di dalam aplikasi & deskripsi Play Store). |
| **Pricing** | **Free (Gratis)** — wajib gratis agar mematuhi lisensi terbuka PSG Badan Geologi (*tidak diperjualbelikan*). |
| **Category** | `Maps & Navigation` (atau `Education`). |
| **Privacy Policy URL** | `https://orebit.id/privacy/` |
| **Data Safety — Data Collected** | **No data collected by Orebit servers.** Lokasi (GPS), waypoint, foto singkapan, dan file SHP/KML diproses & disimpan 100% lokal di perangkat (IndexedDB / localStorage). |
| **Data Safety — Data Shared** | **No data shared** (permintaan tile peta/pencarian ke OpenFreeMap, Esri, Macrostrat, Geoportal ESDM, dan Nominatim dilakukan langsung dari perangkat sesuai kebutuhan tampilan peta). |
| **Content Rating (IARC)** | Everyone / 3+ (tidak ada iklan, tidak ada pembelian dalam aplikasi, tidak ada konten dewasa). |
| **Closed Testing (Akun Personal Baru)** | Minimal **12 penguji** aktif selama **14 hari berturut-turut** sebelum tombol *Apply for production* terbuka. |
