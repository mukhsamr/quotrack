# Quotrack

Dashboard pribadi untuk beberapa akun Codex. SvelteKit berjalan di Cloudflare Workers bersama Static Assets. Setiap akun memakai Durable Object berbasis SQLite sendiri untuk menyimpan snapshot dan token terenkripsi serta menjalankan alarm auto-ping. Aplikasi tidak memerlukan D1 atau server lokal yang tetap menyala setelah deploy.

## Menjalankan lokal

Gunakan Bun 1.4.2 atau lebih baru. Jalankan `bun install --frozen-lockfile`. Salin `.dev.vars.example` ke `.dev.vars`, lalu isi kedua field dengan **nilai berbeda**. Untuk setiap field, buat nilai baru dengan perintah berikut.

```sh
bun -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"
```

Jalankan `bun dev` dan buka `http://localhost:1455`. Vite memuat ulang perubahan Svelte dan CSS tanpa build produksi. Wrangler menjalankan Durable Object Tracker lokal di proses terpisah dan memakai penyimpanan lokal yang sama dengan preview. Untuk menguji build produksi secara lokal, jalankan `bun run build` lalu `bun run preview`.

Gunakan `DASHBOARD_SECRET` sebagai kunci masuk dashboard. `TOKEN_KEY` dipakai untuk mengenkripsi token OAuth dan harus dipertahankan selama koneksi akun perlu dipakai. Jika kunci token hilang atau diganti, sambungkan ulang akun.

## Menghubungkan Codex

Buka **Tambah akun Codex**, isi nama akun untuk membedakannya di dashboard, lalu klik **Hubungkan Codex**. Pilih akun yang ingin dihubungkan pada layar OpenAI. Browser akan kembali lewat callback Codex di port 1455. Setiap kartu akun menampilkan sisa kuota, jendela tambahan yang dilaporkan akun, dan waktu reset dalam WIB.

Bank reset menampilkan saldo serta rincian jika tersedia. Tombol penukaran membutuhkan konfirmasi eksplisit. Auto-ping mati pada awalnya. Saat diaktifkan, alarm dijadwalkan berdasarkan reset sesi 5 jam dan menjalankan maksimal satu percobaan ping per waktu reset. Jika Codex belum membuka kuota, Worker memeriksa kembali setelah 15 menit. Jika sesi baru sudah dimulai, Worker menjadwalkan ulang tanpa ping. Satu ping yang diterima Codex menggunakan kuota.

Tombol keluar mengakhiri sesi dashboard pada browser. Tombol putuskan sambungan menghapus token dan data akun dari Quotrack serta membatalkan alarm.

## Deploy

```sh
bun run wrangler whoami
bun run deploy --secrets-file .wrangler/quotrack-secrets.json
```

Untuk login Google di deployment, jalankan helper sekali pada komputer yang membuka browser.

```sh
bun scripts/login-helper.mjs https://quotrack.example.workers.dev
```

Ganti alamat contoh dengan origin deployment Anda. Biarkan port lokal 1455 tersedia, lalu klik **Masuk dengan Codex** di deployment. Helper berhenti setelah meneruskan callback atau setelah 20 menit.

Simpan `DASHBOARD_SECRET` dan `TOKEN_KEY` di file JSON lokal yang diabaikan Git. Sertakan file itu pada setiap deployment agar secret tetap tersedia. Jika Wrangler belum punya sesi, jalankan `bun run wrangler login` terlebih dahulu. Pengaturan `CODEX_PING_MODEL` ada di `wrangler.jsonc`.

## Kompatibilitas

Login lokal memakai callback loopback Codex. Deployment memakai helper loopback. Untuk callback HTTPS langsung, gunakan klien OAuth OpenAI yang diizinkan untuk Codex. Daftarkan callback `https://domain-quotrack/auth/callback`, lalu atur `CODEX_OAUTH_ORIGIN` dan `CODEX_OAUTH_CLIENT_ID` pada Worker. Kuota, kredit reset, dan ping memakai endpoint backend yang digunakan Codex atau 9Router. Akses dan format respons dapat berubah. Uji login dan pembacaan kuota pada Worker tujuan sebelum mengaktifkan auto-ping.

- [Autentikasi Codex](https://learn.chatgpt.com/docs/auth)
- [Klien kuota dan reset Codex](https://github.com/openai/codex/blob/main/codex-rs/backend-client/src/client/rate_limit_resets.rs)
- [Cloudflare Durable Object Alarms](https://developers.cloudflare.com/durable-objects/api/alarms/)
