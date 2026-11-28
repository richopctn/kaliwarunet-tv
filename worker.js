/*
 * Cloudflare Worker untuk kaliwarunet TV
 * ------------------------------------------------------------
 * Fungsi:
 *  - Menambahkan User-Agent / Referer / Origin yang tidak bisa dikirim browser
 *  - Mengikuti redirect sambil membawa header tersebut
 *  - Menulis ulang URL di playlist HLS supaya segmen/key ikut lewat worker
 *  - Menambahkan CORS supaya hls.js bisa membaca manifest
 *
 * Pasang: Cloudflare Dashboard > Workers & Pages > Create Worker > paste file ini > Deploy.
 * Lalu masukkan URL worker di menu ⚙ Pengaturan website.
 */

const ALLOWED_HOSTS = [
  // Daftar host yang diizinkan. Kosongkan array ini = izinkan semua host.
  // Contoh:
  // 'rctiplus.id', 'mikrofast.my.id', 'workers.dev', 'inisemar.my.id',
  // 'streams.my.id', 'bintangstreaming.my.id'
];

const DEFAULT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36';

export default {
  async fetch(request) {
    return handle(request);
  }
};

async function handle(req) {
  const url = new URL(req.url);

  if (req.method === 'OPTIONS') return preflight();

  const targetParam = url.searchParams.get('url');
  if (!targetParam) return text('Missing ?url parameter', 400);

  let target;
  try {
    target = new URL(targetParam);
  } catch (e) {
    return text('Invalid URL', 400);
  }
  if (!['http:', 'https:'].includes(target.protocol)) {
    return text('Only http/https URLs are allowed', 400);
  }

  const selfUrl = req.url.split('?')[0];
  if (target.origin === url.origin && target.pathname === url.pathname) {
    return text('Loop detected', 400);
  }

  if (ALLOWED_HOSTS.length > 0) {
    const ok = ALLOWED_HOSTS.some(h =>
      target.hostname === h || target.hostname.endsWith('.' + h)
    );
    if (!ok) return text('Host not allowed: ' + target.hostname, 403);
  }

  const ua = url.searchParams.get('ua') || DEFAULT_UA;
  const refParam = url.searchParams.get('ref');
  const originParam = url.searchParams.get('origin');
  const range = req.headers.get('Range');

  function upstreamHeaders(current) {
    const h = new Headers();
    h.set('User-Agent', ua);
    h.set('Accept', '*/*');
    // Untuk host yang dilindungi, referer asli biasanya tetap diperlukan
    // walau sudah redirect. Itulah sebabnya refParam diprioritaskan.
    h.set('Referer', refParam || (current.origin + '/'));
    if (originParam) {
      h.set('Origin', originParam);
    } else if (refParam) {
      try { h.set('Origin', new URL(refParam).origin); } catch (e) { /* noop */ }
    }
    if (range) h.set('Range', range);
    return h;
  }

  let resp = null;
  let current = target;
  let hops = 0;

  while (hops < 6) {
    resp = await fetch(current.toString(), {
      headers: upstreamHeaders(current),
      redirect: 'manual'
    });

    if ([301, 302, 303, 307, 308].includes(resp.status)) {
      const loc = resp.headers.get('Location');
      if (!loc) break;
      current = new URL(loc, current);
      if (!['http:', 'https:'].includes(current.protocol)) {
        return text('Redirect ke protokol tidak didukung', 400);
      }
      hops++;
      continue;
    }
    break;
  }

  const out = new Headers(resp.headers);
  [
    'set-cookie',
    'content-encoding',
    'content-length',
    'transfer-encoding',
    'connection'
  ].forEach(k => out.delete(k));

  out.set('Access-Control-Allow-Origin', '*');
  out.set('Access-Control-Allow-Headers', 'Range, Content-Type');
  out.set('Access-Control-Allow-Methods', 'GET, OPTIONS, HEAD');
  out.set('Cache-Control', 'no-store');
  out.set('X-Proxy-Final-Url', current.toString());

  const ct = (resp.headers.get('Content-Type') || '').toLowerCase();
  const finalPath = current.pathname + current.search;
  const isHls = ct.includes('mpegurl') || ct.includes('m3u') || /\.m3u8($|\?)/i.test(finalPath);

  if (isHls && resp.ok) {
    const body = await resp.text();
    return new Response(rewriteHls(body, current, selfUrl, url.searchParams), {
      status: 200,
      headers: out
    });
  }

  return new Response(resp.body, {
    status: resp.status,
    statusText: resp.statusText,
    headers: out
  });
}

function rewriteHls(text, base, selfUrl, params) {
  function proxify(value) {
    let abs;
    try {
      abs = new URL(value, base);
    } catch (e) {
      return value;
    }
    if (!['http:', 'https:'].includes(abs.protocol)) return value;

    const w = new URL(selfUrl);
    w.search = '';
    w.searchParams.set('url', abs.toString());
    ['ua', 'ref', 'origin'].forEach(k => {
      const v = params.get(k);
      if (v) w.searchParams.set(k, v);
    });
    return w.toString();
  }

  return text.split('\n').map(line => {
    const raw = line.replace(/\r$/, '');
    if (!raw.trim()) return raw;

    if (raw.charAt(0) === '#') {
      // EXT-X-KEY, EXT-X-MAP, dll.
      return raw.replace(/URI="([^"]+)"/g, (match, uri) => 'URI="' + proxify(uri) + '"');
    }
    return proxify(raw.trim());
  }).join('\n');
}

function preflight() {
  return new Response(null, {
    status: 204,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Range, Content-Type',
      'Access-Control-Allow-Methods': 'GET, OPTIONS, HEAD',
      'Access-Control-Max-Age': '86400'
    }
  });
}

function text(message, status) {
  return new Response(message, {
    status: status || 400,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Access-Control-Allow-Origin': '*'
    }
  });
}
