# Prompt lanjutan: layer ESDM, penampang, dan UI/UX

Salin seluruh isi di bawah garis ke agen baru. Kondisi per 27 Desember 2026.

---

Lanjutkan pekerjaan GeoAtlas di `/Users/ghoziankarami/0. Projects/orebit-geoatlas`. Balas dalam bahasa Indonesia yang singkat. Baca `CLAUDE.md`, `PIPELINE.md`, `AGENTS.md`, lalu `ACTIVE CHECKPOINT` di `docs/handover/HANDOVER-geoatlas.md`.

## Permintaan pemilik

1. Audit dan perbaiki seluruh UI/UX desktop dan mobile.
2. Periksa ulang layer waypoint, strike/dip, dan penampang.
3. Cari layer data Indonesia yang bisa ditampilkan, lalu tambahkan.
4. Nama formasi dan data geologi harus benar. Deskripsi batuan dinilai belum lengkap.
5. Terbaru: pastikan semua layer bisa dibuka, karena pemilik menemukan layer yang tidak muncul. Layer yang sedang dimuat harus menampilkan keterangan progres.

Pemilik lalu meminta pekerjaan dihentikan dan diserahkan lewat prompt ini.

## Kondisi kode

Semua perubahan ada di working tree branch `main` di atas `a184d14`. Belum ada commit, push, atau deploy. Jangan `git reset`, `git checkout --`, atau `git stash` tanpa izin, karena itu menghilangkan pekerjaan ini.

Sudah dikerjakan:

- Data: `reference/esdm_attributes.csv` dan `pipeline/reconcile_esdm.py` mencocokkan nama dan umur dengan atribut ESDM. Hasilnya 2.109 unit (1.938 auto, 88 flagged, 83 curated) dan 2.144 entri indeks. Sekitar 542 umur dan 243 nama berubah; 15 pasangan crosswalk yang tertukar diperbaiki. 46 unit tidak punya nama di sumber mana pun.
- Garis struktur dipisah menjadi sesar, kontak, kelurusan, dan antiklin.
- Tile lokal `data/out/all/all.pmtiles` (335.627.757 byte, gitignored) sudah dibangun ulang dari data baru.
- Penampang mengambil geologi langsung dari PMTiles (`app/src/section_geology.ts`), memakai azimuth lokal, dan menerima dip 0.
- Waypoint: simbol datar/tegak, pratinjau strike/dip, simpan otomatis saat ditutup, tombol tampil/sembunyi.
- Layer: legenda garis struktur, bar loading peta `#mapBusy`, dan 9 overlay baru di `app/src/esdm_overlays.ts` (total 23): `wk_migas`, `wkp`, `fm_batubara`, `gerakan_tanah`, `tsunami`, `geologi_ga`, `cat`, `tanah_lunak`, `lempung`. `minZoom` membatasi `gerakan_tanah` (7) dan `cat` (5).

Pemeriksaan terakhir: `npx tsc --noEmit` bersih dan `node tests/test_app_contracts.mjs` lulus, keduanya setelah 9 layer ditambahkan. Overlay baru belum dilihat di browser. Belum dijalankan: `npm run build`, `tests/test_pipeline_contracts.py`, `tests/test_browser_uiux.py`, tes offline dan PWA, `local-ci.sh`.

## Hasil tes 23 layer

Setiap URL tile diminta dari browser (termasuk CORS) pada zoom 5, 8, dan 11, dua titik per zoom, batas 45 detik, enam antrean paralel.

| Hasil | Layer |
|---|---|
| HTTP 200 tetapi isinya `text/plain`, bukan gambar, di semua titik | `wiup`, `wiup_ippkh`, `ppkh` |
| PNG kosong di semua titik | `hutan`, `wiup_hutan` |
| Sebagian besar melewati 45 detik | `cekungan` (5 dari 6), `gunungapi` (3 dari 6) |
| Berhasil tetapi lambat atau kadang habis waktu | `gempa` (11–15 detik, 1 gagal), `cat` (3–19 detik, 1 gagal), `gerakan_tanah` (1–34 detik) |
| Tampil | `batubara`, `fm_batubara`, `geologi_ga`, `karst`, `lempung`, `mineral`, `nonlogam`, `panasbumi`, `patahan`, `tanah_lunak`, `wk_migas`, `wkp` |
| Merespons, hampir kosong di titik uji | `tsunami` (sumber hanya memuat sebagian pesisir di 12 provinsi) |

Penyebab kegagalan belum diselidiki. Petunjuk: `wiup`, `wiup_ippkh`, dan `ppkh` sama-sama memakai `dynamicLayers`, tetapi `fm_batubara` dan `cat` juga memakainya dan berhasil. Isi balasan `text/plain` belum dibaca. Waktu habis bisa juga dipengaruhi beban enam antrean, jadi ukur ulang satu per satu. Lima layer yang gagal total itu sudah ada sebelum pekerjaan ini, sehingga produksi mungkin ikut terdampak; itu belum diperiksa.

## Sisa pekerjaan

1. Perbaiki layer yang gagal. Baca balasan server, metadata layanan (`?f=json`), dan coba tanpa `dynamicLayers`. Uji ulang ke-23 layer di aplikasi pada lokasi yang memang punya data, bukan hanya lewat URL.
2. Status per layer di menu Layer: memuat (jumlah tile selesai dari total), gagal dengan tombol coba lagi, "perbesar ke zoom N" untuk `minZoom`, dan "tidak ada data di area ini". Event MapLibre yang tersedia: `sourcedataloading`, `sourcedata`, `sourcedataabort`, `error`. Teks ID dan EN harus punya kunci yang sama.
3. Penampang:
   - Celah sangat pendek antar poligon muncul sebagai "Laut / tanpa data peta" di darat.
   - Ada blok merah kecil dekat permukaan di sekitar km 1; penyebab belum diketahui.
   - Label `60°*`, badge unit, "0 m (MSL)", dan "Interpretasi di kedalaman" bertabrakan atau sulit dibaca.
   - Nama di badge terpotong.
   - Periksa apakah pilihan VE "1×" sesuai dengan judul "VE ≈".
4. Layout: baris aksi penampang jatuh di bawah panel pada 1366×768; ikon `▾` terlalu kecil di samping `✕`; tampilan awal HP memotong Sumatra dan Papua karena `maxBounds`.
5. Lihat hasil di 1366×768, 1920, tablet 820, HP 375 dan 360, serta landscape.
6. Tes: `tests/test_pipeline_contracts.py` masih mengharapkan 2.096 baris unit, sekarang 2.109. Periksa juga harapan umur TML/TMM/TMU. Tambahkan tes untuk pencocokan umur ESDM, crosswalk unik, jenis garis, `structureKind`, `defaultFaultDip`, `apparentDip` 0°, `dipDirectionText`, `azimuthAt`, `findStructureIntersections`, `insideRings`, dan `pickZoom`.
7. Dokumen: catat pencocokan ESDM dan jenis garis di `docs/audit-validasi-geologi.md`. Cek angka unit di `app/index.html` (masih 2.130).
8. Jalankan build, semua tes di atas, lalu `bash ops/scripts/ci/local-ci.sh --fast` dan `--full`.

## Fakta yang perlu disampaikan ke pemilik

- Pemerian batuan lengkap per formasi tidak ditemukan dalam bentuk data yang bisa dibaca mesin. Litologi unit non-curated ditandai sebagai perkiraan. Pengecualian: `geologi_ga` memuat pemerian batuan untuk 15 gunung api.
- Tile produksi masih memakai nama, umur, dan jenis garis lama. Tile dan aplikasi harus dirilis bersama.

## Batasan

- Commit atau push hanya bila pemilik meminta, dan buat branch lebih dulu. Deploy produksi hanya setelah pemilik menjawab "ya" secara eksplisit (PIPELINE §4). Jangan menambah baris atribusi AI di commit atau PR.
- Jangan edit `app/dist/`. Indeks unit hanya dibuat lewat `make index`. Jangan menghapus penanda `[AUTO]` atau menyamarkan unit auto sebagai curated. Jangan melemahkan tes atau guard.
- Ukuran huruf CSS memakai token `--fs-*`. Data dari luar harus melewati `esc()`. Panel tidak boleh bertumpuk pada 1366×768, dan di 375×812 kotak pencarian serta chip tetap terlihat.
- Python dengan geopandas: `~/.venvs/data/bin/python`. Playwright: `~/.venvs/orebit-ops/bin/python`. Jalankan pekerjaan lambat secara paralel tanpa membebani server ESDM.
- Dev server sudah dihentikan; nyalakan dengan konfigurasi `geoatlas` (port 5173).
- Skrip bantu, bila belum terhapus: `/private/tmp/claude-501/s/847695469770/scratchpad/live.py` (tes 23 layer) dan `/private/tmp/claude-501/s/847695469770/scratchpad/audit.py` (tangkapan layar enam ukuran memakai tile lokal). Tile lama ada di `/private/tmp/claude-501/s/847695469770/scratchpad/all.before.pmtiles`.
