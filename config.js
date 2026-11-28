/*
 * kaliwarunet TV - konfigurasi bawaan.
 * Nilai di sini bisa ditimpa dari Pengaturan (disimpan di localStorage browser).
 */
window.KALIWARU_CONFIG = {
  siteName: 'kaliwarunet TV',

  // Playlist bawaan. Upload richo5319_full_fixed_v3.m3u sebagai playlist.m3u.
  playlistUrl: 'playlist.m3u',

  // URL Cloudflare Worker (tanpa trailing slash).
  // Worker sudah dipasang di akun richokaliwaru.
  proxyBase: 'https://kaliwarunet-tv-proxy.richokaliwaru.workers.dev',

  // Jangan ubah kalau belum tahu fungsinya.
  proxyEnabled: true,

  // Mode debug (tampilkan log di console)
  debug: false
};
