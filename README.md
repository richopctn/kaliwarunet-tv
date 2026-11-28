# kaliwarunet TV

Website streaming TV statis (HTML + CSS + JavaScript) siap dipublish ke **GitHub Pages**.
Sudah termasuk playlist `playlist.m3u` hasil perbaikan (semua channel lama tetap ada + grup `CHANNEL | LOCAL FIX V3`).

> ⚠️ Website ini hanya **pemutar**. Saya tidak menyelipkan siaran berbayar/DRM. SCTV belum bisa diputar dari playlist ini — gunakan aplikasi resmi Vidio.

---

## 1. Isi folder

| File | Fungsi |
|---|---|
| `index.html` | Halaman utama |
| `styles.css` | Tampilan responsif (HP & desktop) |
| `app.js` | Parser M3U, daftar channel, pencarian, favorit, pemutar HLS/DASH |
| `config.js` | Pengaturan bawaan |
| `worker.js` | Cloudflare Worker (proxy header + CORS) |
| `playlist.m3u` | Daftar channel (salinan `richo5319_full_fixed_v3.m3u`) |
| `hls.min.js`, `dash.min.js` | Library pemutar (lokal, tidak bergantung CDN) |
| `.nojekyll` | Supaya GitHub Pages tidak memproses file dengan `_` |
| `server.ps1`, `jalankan.bat` | Server lokal untuk uji sebelum upload |

---

## 2. Upload ke GitHub

1. Buka https://github.com/new
2. **Repository name:** `kaliwarunet-tv`
3. Pilih **Public** (wajib kalau pakai GitHub Pages gratis)
4. **Jangan** centang “Add a README file” (folder ini sudah punya README)
5. Klik **Create repository**
6. Di halaman repo, klik **Add file → Upload files**
7. Drag & drop **semua file** dari folder ini ke halaman tersebut
8. Klik **Commit changes**

---

## 3. Aktifkan GitHub Pages

1. Di repo → **Settings**
2. Menu kiri → **Pages**
3. **Build and deployment**
   - Source: **Deploy from a branch**
   - Branch: **main**
   - Folder: **/(root)**
4. Klik **Save**
5. Tunggu 1–3 menit, lalu buka:

```
https://NAMA_USERNAME.github.io/kaliwarunet-tv/
```

Ganti `NAMA_USERNAME` dengan username GitHub Anda.

---

## 4. Pasang Cloudflare Worker (penting untuk RCTI/MNCTV/GTV)

Browser **tidak boleh** mengirim header `User-Agent` dan `Referer` lewat JavaScript. Karena itu channel yang memerlukan header tidak akan jalan kalau langsung diputar. Worker berfungsi menambahkan header itu di sisi server.

1. Login https://dash.cloudflare.com
2. **Workers & Pages → Create → Create Worker**
3. Nama bebas, misalnya `kaliwaru-proxy`
4. Klik **Deploy**
5. Klik **Edit code**, hapus semua isi, lalu paste seluruh isi `worker.js`
6. Klik **Deploy** lagi
7. Salin URL worker, biasanya:

```
https://kaliwaru-proxy.NAMA_AKUN.workers.dev
```

8. Buka website kaliwarunet TV → klik **⚙ Pengaturan**
9. Tempel URL worker ke kolom **URL Cloudflare Worker**
10. Pastikan **“Gunakan proxy untuk semua channel”** dicentang
11. Klik **Simpan**

Untuk deployment ini URL worker sudah ditanam di `config.js`:

```
https://kaliwarunet-tv-proxy.richokaliwaru.workers.dev
```

Jadi pengunjung tidak perlu mengisi manual. Kalau worker dibuat ulang dengan nama lain, edit `config.js` atau isi lewat menu ⚙ Pengaturan.

### Catatan worker
- Secara default `ALLOWED_HOSTS = []` artinya **semua host diizinkan**. Itu aman untuk pemakaian pribadi, tapi kalau URL worker bocor orang lain bisa memakainya. Isi daftar host jika mau membatasi.
- Free plan Cloudflare: 100.000 request/hari. Satu menit HLS bisa memuat puluhan segmen, jadi hemat-hati.
- Worker juga menyelesaikan masalah CORS untuk channel yang tidak mengirim header `Access-Control-Allow-Origin`.

---

## 5. Mengganti playlist

Upload ulang file `playlist.m3u` dengan nama sama, lalu klik tombol **↻** di website (atau buka ulang halaman).

Menu **⚙ Pengaturan → URL playlist** juga bisa diisi URL `.m3u` lain asal mengizinkan CORS.

---

## 6. Uji lokal dulu (opsional)

Kalau belum mau upload:

```bat
jalankan.bat
```

Lalu buka `http://localhost:8080`.

Ini perlu karena `fetch('playlist.m3u')` diblokir kalau file dibuka langsung dengan `file://`.

---

## 7. Fitur

- Daftar channel dikelompokkan sesuai `group-title`
- Grup **CHANNEL | LOCAL FIX** ditaruh paling atas
- Pencarian channel/grup
- Favorit (tersimpan di browser)
- Pemutar HLS (hls.js) dan DASH (dash.js)
- Fallback otomatis ke entri **"(backup)"** kalau mirror utama gagal
- Tombol VLC, salin URL, layar penuh
- Tetap ringan: library sudah disertakan lokal, tidak bergantung CDN

---

## 8. Batasan

- Channel dengan DRM (Widevine/CloudFront MPD) **tidak bisa** diputar di browser biasa.
- SCTV dari playlist ini masih mati (segmen `404`).
- Beberapa stream bisa berhenti kapan saja karena sumber pihak ketiga.
- GitHub Pages hanya melayani file statis; semua perhitungan/proxy terjadi di browser + Cloudflare Worker.
