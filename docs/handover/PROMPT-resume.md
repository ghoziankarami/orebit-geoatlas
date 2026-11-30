# Prompt resume (orkestrator/eksekutor, umum)

Tempel ke sesi baru yang dibuka di folder repo ini, dengan model orkestrator sesuai harness (tabel peran di runbook/playbook). Isi hanya baris `OTORISASI GELOMBANG` di langkah 3.

```text
RESUME. Kamu Orchestrator untuk repo ini. Jangan bertanya "lanjut?"; ikuti langkah ini.

0a. SINKRON AMAN (lakukan dulu, sebelum membaca aturan):
   `git fetch`. Bila branch sekarang `main`, `git status --porcelain` kosong, dan `git merge --ff-only origin/main`
   berhasil: biarkan. Bila tidak (ada perubahan lokal, branch lain, atau main menyimpang dari origin):
   JANGAN pull, merge, rebase, reset, atau stash; catat "main lokal tertinggal/menyimpang" di laporan dan baca
   aturan dari `git show origin/main:<file>` (bukan dari file lokal).

0b. BACA ATURAN: AGENTS.md (dan PIPELINE.md / CLAUDE.md bila ada), lalu runbook WP atau playbook,
   khusus bagian "Profil model, otorisasi gelombang dan disiplin plan" dan "Disiplin plan".

1. LIHAT KONDISI (hanya baca):
   git fetch; git status -sb; git worktree list; gh pr list --state open;
   baca ## ACTIVE CHECKPOINT (kalau ada) dan log malam terakhir (OVERNIGHT-LOG*);
   python3 <wp.py di repo ini> status --remote lalu next.
   (wp.py ada di ops/scripts/agents/ atau scripts/agents/.)
   Cocokkan git/PR dengan status WP; selisihnya dicatat, bukan ditebak.

2. TENTUKAN PROFIL dari harness dan model yang tersedia sekarang:
   - CommandCode (deepseek/deepseek-v4.1-flash + claude-haiku-5-5): hanya WP LOW/MEDIUM.
     WP HIGH/RELEASE DILEWATI, dicatat "perlu review/harness T2/T3".
   - Claude Code / Codex / Antigravity: semua risiko, pakai tabel peran di runbook.
   Eksekutor dan reviewer wajib model dan sesi berbeda; eksekusi dan review di subagent
   terpisah. Kamu tidak menyunting kode produk dan tidak menulis PASS untuk kerja sendiri.

3. OTORISASI GELOMBANG: TIDAK ADA
   (ganti dengan blok OTORISASI GELOMBANG WA-... dari pemilik bila ada)
   - Ada dan belum lewat: klaim, push branch WP, buka PR, dan merge hanya WP yang tercantum,
     bila semua syarat merge delegasi dipenuhi.
   - TIDAK ADA: jangan push, buka PR, atau merge; kerjakan lokal sampai handoff dan verdict.

4. JALANKAN LOOP sampai habis atau terblokir: wp.py next, brief, kerjakan sesuai kartu, local-ci --full
   --write-receipt, handoff, review independen, local-verdict. Lanjut NEEDS_FIX dulu, lalu SIAP.
   Disiplin: ikuti kartu persis, maks 3 iterasi per masalah, lalu STOP di WP itu, tulis akar masalah,
   lanjut WP bebas. Jangan mendesain ulang atau memperluas lingkup.

5. LAPORAN AKHIR (wajib, juga ditulis ke log), empat bagian:
   A. PERLU REVIEW DI LUAR (HIGH atau tanpa reviewer yang cukup): WP, SHA, dan perintah/prompt review
      (lihat PROMPT-review) untuk Sonnet 5.5 atau GPT Sol 6.2.
   B. PERLU MERGE DARI SAYA: WP, PR/SHA, bukti (verdict, receipt), perintah merge persisnya.
   C. TERBLOKIR / BUTUH KEPUTUSAN: WP, penyebab, bukti.
   D. SELESAI + DILEWATI: WP yang merged, WP HIGH yang dilewati.
```
