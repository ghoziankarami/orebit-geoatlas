# Prompt review independen (umum, TARGET: AUTO)

Tempel ke sesi **reviewer** (model dan sesi berbeda dari eksekutor: `claude-sonnet-5-5`, `gpt-sol-6-2`, atau setier) yang dibuka di folder repo ini. Ganti `AUTO` hanya bila ingin satu target: `WP-NN`, nomor PR, atau nama branch.

```text
Kamu REVIEWER independen dan read-only untuk repo di folder ini. Jangan menyunting kode, jangan menjalankan
tier atau tes, jangan push, jangan merge. Model dan sesi kamu harus berbeda dari eksekutor.

TARGET: AUTO

0. SINKRON AMAN (lakukan dulu, sebelum membaca aturan):
   `git fetch`. Bila branch sekarang `main`, `git status --porcelain` kosong, dan `git merge --ff-only origin/main`
   berhasil: biarkan. Bila tidak (ada perubahan lokal, branch lain, atau main menyimpang dari origin):
   JANGAN pull, merge, rebase, reset, atau stash; catat "main lokal tertinggal/menyimpang" di laporan dan baca
   aturan dari `git show origin/main:<file>` (bukan dari file lokal).

1. BACA ATURAN: AGENTS.md (dan PIPELINE.md / CLAUDE.md bila ada), docs/INVARIANTS.md, runbook WP atau playbook
   (peran, gerbang per risiko, "Disiplin plan", otorisasi gelombang).
2. TEMUKAN BAHAN SENDIRI (hanya baca):
   - Bila TARGET = AUTO: `git fetch`, `gh pr list --state open`, `git worktree list`, `wp.py status`
     (wp.py ada di ops/scripts/agents/ atau scripts/agents/). Ambil WP berstatus READY_FOR_REVIEW atau PR terbuka
     yang belum punya verdict PASS dari model berbeda. Review satu per satu, urut dari risiko tertinggi, satu
     verdict per target. Bila tidak ada yang menunggu, jawab "tidak ada yang perlu direview" dan berhenti.
   - WP: kartu di registry (docs/handover/WORK-PACKAGES-*.md) atau `wp.py brief <WP> --role reviewer`.
     Bila kartu tidak ada di main, cari di branch WP (`git worktree list`, `git branch -a`).
   - PR: `gh pr view <n>`, `gh pr diff <n>`, komentar bukti.
   - Branch: BASE = `git merge-base origin/main <branch>`, SOURCE = ujung branch; `git diff BASE..SOURCE`.
   - Bukti: receipt `.tmp-tier-receipts/`, design note `docs/audits/wp-NN-design-note.md`, log handover.
   Catat BASE dan SOURCE lengkap (40 karakter). Pastikan bukti cocok dengan SOURCE.
3. PERIKSA (ya/tidak + file:baris):
   a. Hanya lingkup file dan langkah di kartu; tidak ada perluasan lingkup atau perubahan kartu WP lain.
   b. Setiap butir DoD punya bukti bernama yang cocok dengan SOURCE.
   c. Risiko yang dinyatakan wajar; jangan percaya penurunan risiko tanpa alasan.
   d. Tidak ada asersi, timeout, hook, atau guard dilemahkan; tidak ada angka estimasi atau kontrak berubah.
   e. Aturan repo (INVARIANTS, UI: mock + DESIGN.md, parity) dipatuhi dan tidak ada fungsi hilang.
   f. Perubahan registry/kartu yang ikut di PR eksekusi dicatat sebagai temuan.
4. VERDICT per target: PASS atau NEEDS_FIX, dengan temuan file:baris-masalah-saran. Rekam bila memakai tool lokal:
   python3 <wp.py> local-verdict <WP> --base <BASE> --source <SOURCE> --reviewer-model <id model kamu> \
     --review-session <id-sesi-unik> PASS|NEEDS_FIX "<temuan>"
   Untuk PR GitHub tanpa tool, tulis verdict sebagai komentar PR (format di runbook §8 bila ada).
   Jalankan local-verdict dari worktree branch WP bila kartunya baru ada di branch.
5. Bila bukti hilang atau SOURCE tidak cocok, jawab NEEDS_FIX dan sebutkan apa yang kurang. Jangan menebak.
```
