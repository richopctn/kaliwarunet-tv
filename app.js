/* kaliwarunet TV - aplikasi frontend (tanpa build, langsung di GitHub Pages) */
(function () {
  'use strict';

  var PREF_KEY = 'kaliwaru-tv-prefs';
  var FAV_KEY = 'kaliwaru-tv-favorites';
  var CFG = Object.assign({}, window.KALIWARU_CONFIG || {}, readJSON(PREF_KEY, {}));

  var $ = function (id) { return document.getElementById(id); };
  var video = $('video');
  var channels = [];
  var state = { current: -1, filter: 'all', tried: {} };
  var hls = null;
  var dashPlayer = null;

  /* -------------------------------------------------- utils */
  function readJSON(key, fallback) {
    try { return JSON.parse(localStorage.getItem(key)) || fallback; }
    catch (e) { return fallback; }
  }
  function writeJSON(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* private mode */ }
  }
  function log() {
    if (CFG.debug && window.console) console.log.apply(console, ['[kaliwarunet]'].concat([].slice.call(arguments)));
  }
  function keyOf(ch) { return ch.name + '|' + ch.url; }
  function favorites() { return readJSON(FAV_KEY, []); }
  function isFav(ch) { return favorites().indexOf(keyOf(ch)) !== -1; }
  function toggleFav(ch) {
    var list = favorites();
    var k = keyOf(ch);
    var i = list.indexOf(k);
    if (i === -1) list.push(k); else list.splice(i, 1);
    writeJSON(FAV_KEY, list);
    render();
    updateNowPlaying();
    return i === -1;
  }

  function showNotice(msg, ok) {
    var el = $('notice');
    el.textContent = msg;
    el.className = 'notice' + (ok ? ' ok' : '');
    el.hidden = false;
  }
  function clearNotice() { $('notice').hidden = true; }

  /* -------------------------------------------------- DASH / DRM helpers */
  function isDash(ch) { return /\.mpd($|\?)/i.test(ch && ch.url || ''); }

  // Link .ts / tanpa ekstensi adalah MPEG-TS mentah. Browser & WebView tidak
  // bisa memutarnya langsung; hanya pemutar seperti VLC/ExoPlayer TS yang bisa.
  function isRawTs(ch) {
    var u = String((ch && ch.url) || '').split(/[?#]/)[0];
    return /\.ts$/i.test(u) ||
      !/\.(m3u8|mpd|mp4|m4v|mkv|avi|webm|flv)$/i.test(u);
  }

  function toHex(value) {
    var s = String(value || '').replace(/-/g, '+').replace(/_/g, '/');
    while (s.length % 4) s += '=';
    try {
      var bin = atob(s);
      var out = '';
      for (var i = 0; i < bin.length; i++) {
        out += ('0' + bin.charCodeAt(i).toString(16)).slice(-2);
      }
      return out;
    } catch (e) {
      return String(value || '');
    }
  }

  // Kunci ClearKey dari #KODIPROP:inputstream.adaptive.license_key
  function clearKeys(ch) {
    var raw = ch && ch.opts && ch.opts.licenseKey;
    var type = ch && ch.opts && ch.opts.licenseType || '';
    if (!raw || !/clearkey/i.test(type)) return null;

    var keys = {};
    if (raw.charAt(0) === '{') {
      try {
        var obj = JSON.parse(raw);
        (obj.keys || []).forEach(function (k) {
          if (k && k.kid && k.k) keys[toHex(k.kid)] = toHex(k.k);
        });
      } catch (e) { return null; }
    } else {
      var parts = raw.split(':');
      if (parts.length >= 2) keys[toHex(parts[0].trim())] = toHex(parts[1].trim());
    }
    return Object.keys(keys).length ? keys : null;
  }

  // Cek apakah MPD benar-benar punya proteksi (bukan menebak dari pesan error).
  function checkDrm(ch) {
    var hinted = /widevine|playready|clearkey/i.test(ch.opts.licenseType || '') ||
      /(^|\/)cenc\.mpd(\?|$)/i.test(ch.url) || /drm/i.test(ch.group || '');

    return new Promise(function (resolve) {
      var probe = playerURL(ch);
      var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      var settled = false;
      var timer = null;

      function finish(value) {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        resolve(value);
      }

      if (ctrl) timer = setTimeout(function () { ctrl.abort(); }, 5000);
      fetch(probe, ctrl ? { signal: ctrl.signal, cache: 'no-store' } : { cache: 'no-store' })
        .then(function (r) { return r.ok ? r.text() : null; })
        .then(function (text) {
          if (!text || !/<MPD\b/i.test(text)) return finish(hinted ? true : null);
          var pssh = /<cenc:pssh\b/i.test(text) || /<dashif:Laurl\b|licenseUrl=/i.test(text);
          var protection = /<ContentProtection\b/i.test(text);
          finish(pssh || (protection && !clearKeys(ch)));
        })
        .catch(function () { finish(hinted ? true : null); });
    });
  }

  function drmNotice() {
    return 'Channel ini dilindungi DRM (Widevine/PlayReady). Browser tidak bisa memutarnya tanpa lisensi resmi. ' +
      'Silakan buka aplikasi resmi layanan tersebut (mis. Vidio / Vision+ / aplikasi TV yang bersangkutan).';
  }

  /* -------------------------------------------------- M3U parser */
  function parseM3U(text) {
    var out = [];
    var cur = null;
    var lines = String(text).replace(/\r\n?/g, '\n').split('\n');

    lines.forEach(function (raw) {
      var line = raw.trim();
      if (!line) return;

      if (line.indexOf('#EXTINF:') === 0) {
        var rest = line.slice(8);
        var comma = rest.lastIndexOf(',');
        var attrsText = comma >= 0 ? rest.slice(0, comma) : rest;
        var name = (comma >= 0 ? rest.slice(comma + 1) : '').trim();
        var attrs = {};
        var re = /([A-Za-z0-9_-]+)="([^"]*)"/g;
        var m;
        while ((m = re.exec(attrsText))) attrs[m[1].toLowerCase()] = m[2];

        cur = {
          name: name || 'Channel tanpa nama',
          group: attrs['group-title'] || 'Lainnya',
          id: attrs['tvg-id'] || '',
          logo: attrs['tvg-logo'] || '',
          url: '',
          opts: {}
        };
        return;
      }

      if (line.indexOf('#EXTVLCOPT:') === 0) {
        if (!cur) return;
        var pair = line.slice(11).split('=', 2);
        if (pair.length < 2) return;
        var key = pair[0].trim().toLowerCase();
        var val = pair[1].trim();
        if (key === 'http-user-agent' || key === 'user-agent') cur.opts.userAgent = val;
        else if (key.indexOf('http-referer') === 0 || key === 'referer') cur.opts.referer = val;
        else if (key === 'http-origin' || key === 'origin') cur.opts.origin = val;
        return;
      }

      if (line.indexOf('#KODIPROP:') === 0) {
        if (!cur) return;
        var prop = line.slice(10);
        var eq = prop.indexOf('=');
        if (eq === -1) return;
        var pkey = prop.slice(0, eq).trim().toLowerCase();
        var pval = prop.slice(eq + 1).trim();
        if (pkey === 'inputstream.adaptive.license_type' || pkey === 'license_type') {
          cur.opts.licenseType = pval;
        } else if (pkey.indexOf('license_key') !== -1) {
          cur.opts.licenseKey = pval;
        }
        return;
      }

      if (line.indexOf('#EXTGRP:') === 0) {
        if (cur && !cur.group) cur.group = line.slice(8).trim();
        return;
      }

      if (line.charAt(0) === '#') return; // komentar, termasuk "# URL mati ..."

      if (!cur) return;
      var url = line.split('|')[0].trim(); // buang option gaya lama kalau ada
      if (!/^https?:\/\//i.test(url)) { cur = null; return; }
      cur.url = url;
      channels.push(cur);
      cur = null;
    });

    log('parsed', channels.length, 'channels');
    return channels;
  }

  /* -------------------------------------------------- proxy URL */
  function playerURL(ch) {
    var base = String(CFG.proxyBase || '').trim().replace(/\/+$/, '');
    if (!CFG.proxyEnabled || !base) return ch.url;
    try {
      var u = new URL(base + '/');
      u.search = '';
      u.searchParams.set('url', ch.url);
      if (ch.opts.userAgent) u.searchParams.set('ua', ch.opts.userAgent);
      if (ch.opts.referer) u.searchParams.set('ref', ch.opts.referer);
      if (ch.opts.origin) u.searchParams.set('origin', ch.opts.origin);
      return u.toString();
    } catch (e) {
      showNotice('URL Worker tidak valid. Cek menu ⚙ Pengaturan.');
      return ch.url;
    }
  }

  function proxyLabel() {
    if (!CFG.proxyEnabled) return 'dimatikan';
    return CFG.proxyBase ? 'aktif' : 'belum diatur';
  }

  /* -------------------------------------------------- render list */
  function render() {
    var q = $('search').value.trim().toLowerCase();
    var favOnly = state.filter === 'fav';
    var grouped = new Map();

    channels.forEach(function (ch, index) {
      if (favOnly && !isFav(ch)) return;
      if (state.filter === 'hls' && isDash(ch)) return;
      if (q && (ch.name + ' ' + ch.group).toLowerCase().indexOf(q) === -1) return;
      if (!grouped.has(ch.group)) grouped.set(ch.group, []);
      grouped.get(ch.group).push({ ch: ch, index: index });
    });

    var holder = $('groups');
    holder.textContent = '';
    $('channel-count').textContent = channels.length + ' channel' + (favOnly ? ' • favorit' : '');

    if (grouped.size === 0) {
      var empty = document.createElement('div');
      empty.className = 'empty';
      empty.textContent = q ? 'Tidak ada channel cocok dengan "' + $('search').value + '".' : 'Belum ada channel favorit.';
      holder.appendChild(empty);
      return;
    }

    var entries = Array.from(grouped.entries());
    entries.sort(function (a, b) {
      var af = /local fix/i.test(a[0]) ? 0 : 1;
      var bf = /local fix/i.test(b[0]) ? 0 : 1;
      return af - bf;
    });

    entries.forEach(function (entry) {
      var groupName = entry[0];
      var items = entry[1];

      var details = document.createElement('details');
      details.className = 'group';
      details.open = q.length > 0 || /local fix/i.test(groupName) || grouped.size === 1;

      var summary = document.createElement('summary');
      summary.appendChild(document.createTextNode(groupName));
      var count = document.createElement('span');
      count.className = 'count';
      count.textContent = String(items.length);
      summary.appendChild(count);
      details.appendChild(summary);

      var list = document.createElement('div');
      list.className = 'channel-list';

      items.forEach(function (item) {
        var btn = document.createElement('button');
        btn.className = 'channel';
        if (item.index === state.current) btn.classList.add('active');
        if (isFav(item.ch)) btn.classList.add('is-fav');
        btn.setAttribute('data-index', String(item.index));
        btn.title = item.ch.name + (item.ch.opts.userAgent ? ' (butuh header)' : '') +
          (isDash(item.ch) ? ' (DASH - bisa pakai DRM)' : '');

        var thumb = document.createElement('span');
        thumb.className = 'thumb';
        if (item.ch.logo && /^https?:\/\//i.test(item.ch.logo)) {
          var img = document.createElement('img');
          img.src = item.ch.logo;
          img.alt = '';
          img.loading = 'lazy';
          img.onerror = function () { thumb.textContent = '📺'; };
          thumb.appendChild(img);
        } else {
          thumb.textContent = '📺';
        }

        var name = document.createElement('span');
        name.className = 'name';
        name.textContent = item.ch.name +
          (isDash(item.ch) ? ' • DASH' : (isRawTs(item.ch) ? ' • TS' : ''));

        var favDot = document.createElement('span');
        favDot.className = 'fav-dot';
        favDot.textContent = '★';

        btn.appendChild(thumb);
        btn.appendChild(name);
        btn.appendChild(favDot);
        btn.addEventListener('click', function () { play(item.index); });
        list.appendChild(btn);
      });

      details.appendChild(list);
      holder.appendChild(details);
    });
  }

  /* -------------------------------------------------- player */
  function stopPlayer() {
    try { if (hls) { hls.destroy(); hls = null; } } catch (e) { /* noop */ }
    try { if (dashPlayer) { dashPlayer.reset(); dashPlayer = null; } } catch (e) { /* noop */ }
    video.pause();
    video.removeAttribute('src');
    video.load();
  }

  function updateNowPlaying() {
    var ch = channels[state.current];
    if (!ch) return;
    $('now-title').textContent = ch.name;
    $('now-meta').textContent = ch.group + (ch.opts.userAgent ? ' • header aktif' : '');
    var logo = $('now-logo');
    if (ch.logo && /^https?:\/\//i.test(ch.logo)) {
      logo.src = ch.logo;
      logo.hidden = false;
    } else {
      logo.hidden = true;
    }
    $('btn-fav-current').textContent = isFav(ch) ? '★' : '☆';
    $('btn-fav-current').classList.toggle('on', isFav(ch));
  }

  function baseName(name) { return name.replace(/\s*\(backup\)\s*$/i, '').trim().toLowerCase(); }

  function tryFallback(ch) {
    var bn = baseName(ch.name);
    for (var i = 0; i < channels.length; i++) {
      if (i === state.current) continue;
      if (baseName(channels[i].name) === bn && channels[i].url !== ch.url && !state.tried[channels[i].url]) {
        state.tried[channels[i].url] = true;
        log('fallback ->', channels[i].name, channels[i].url);
        play(i, true);
        showNotice('Channel utama gagal, mencoba mirror: ' + channels[i].name, true);
        return true;
      }
    }
    return false;
  }

  function startDash(ch, url) {
    dashPlayer = dashjs.MediaPlayer().create();

    var keys = clearKeys(ch);
    if (keys && typeof dashPlayer.setProtectionData === 'function') {
      log('clearkey', keys);
      dashPlayer.setProtectionData({ clearkeys: keys });
    }

    dashPlayer.initialize(video, url, false);

    // Beri batas waktu agar layar tidak terus "buffering" jika MPD diam saja.
    setTimeout(function () { $('buffering').hidden = true; }, 5000);

    dashPlayer.on(dashjs.MediaPlayer.events.ERROR, function (event) {
      $('buffering').hidden = true;
      var detail = '';
      try {
        detail = (event && event.error && event.error.message) || (event && event.message) || '';
      } catch (e) { /* noop */ }

      if (tryFallback(ch)) return; // mirror HLS lebih dulu

      var msg = 'Gagal memutar DASH';
      if (detail) msg += ': ' + String(detail).slice(0, 140);
      msg += '. Bisa jadi DRM, CORS, token kedaluwarsa, atau server mati. ' +
        'Coba mirror/VLC atau buka aplikasi resmi.';
      showNotice(msg);
    });
  }

  function play(index, fromFallback) {
    var ch = channels[index];
    if (!ch) return;

    if (!fromFallback) {
      state.current = index;
      state.tried = {};
      state.tried[ch.url] = true;
    } else {
      state.current = index;
      state.tried[ch.url] = true;
    }

    clearNotice();
    stopPlayer();
    updateNowPlaying();
    render();

    $('overlay').classList.add('hidden');
    $('buffering').hidden = false;

    var url = playerURL(ch);
    log('play', ch.name, url);

    if (isRawTs(ch)) {
      $('buffering').hidden = true;
      showNotice('Sumber channel ini berformat TS mentah, tidak bisa diputar di browser/WebView. ' +
        'Gunakan aplikasi VLC/ExoPlayer atau cari sumber HLS. (Bukan masalah Worker.)');
      return;
    }

    if (isDash(ch)) {
      if (!window.dashjs) {
        $('buffering').hidden = true;
        showNotice('DASH tidak didukung browser ini. Gunakan channel HLS atau aplikasi resmi.');
        return;
      }

      // Jangan langsung menyalahkan DRM. Cek isi MPD-nya dulu.
      showNotice('Mencoba stream DASH… jika tidak tampil, channel ini mungkin DRM atau source-nya bermasalah.', true);
      checkDrm(ch).then(function (drm) {
        if (drm && !clearKeys(ch)) {
          if (!tryFallback(ch)) showNotice(drmNotice());
          return;
        }
        startDash(ch, url);
      });
      return;
    }

    if (window.Hls && Hls.isSupported()) {
      hls = new Hls({
        enableWorker: true,
        lowLatencyMode: false,
        maxBufferLength: 30,
        backBufferLength: 30,
        xhrSetup: function (xhr) { xhr.timeout = 25000; }
      });
      hls.loadSource(url);
      hls.attachMedia(video);
      hls.on(Hls.Events.MANIFEST_PARSED, function () {
        $('buffering').hidden = true;
        video.play().catch(function () { /* autoplay diblokir, user tekan play */ });
      });
      hls.on(Hls.Events.ERROR, function (evt, data) {
        if (!data.fatal) return;
        $('buffering').hidden = true;
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
          if (!tryFallback(ch)) {
            showNotice('Gagal memuat stream. Bisa jadi sumber channel mati/terbatas, ' +
              'bukan Worker. Coba channel lain atau buka di VLC.');
          }
        } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
          showNotice('Media error. Mencoba pulihkan...', true);
          try { hls.recoverMediaError(); } catch (e) { /* noop */ }
        } else {
          showNotice('Stream tidak bisa diputar: ' + (data.details || 'error tidak diketahui'));
        }
      });
      return;
    }

    if (video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = url;
      video.addEventListener('loadedmetadata', function () { $('buffering').hidden = true; }, { once: true });
      video.play().catch(function () { /* noop */ });
      return;
    }

    $('buffering').hidden = true;
    showNotice('Browser ini tidak mendukung HLS. Gunakan Chrome/Edge/Firefox terbaru atau VLC.');
  }

  /* -------------------------------------------------- load playlist */
  function loadPlaylist() {
    var url = String(CFG.playlistUrl || 'playlist.m3u').trim();
    $('channel-count').textContent = 'Memuat playlist...';
    fetch(url, { cache: 'no-store' })
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.text();
      })
      .then(function (text) {
        channels = parseM3U(text);
        state.current = -1;
        state.tried = {};
        render();
        $('playlist-name').textContent = url.split('/').pop();
        $('proxy-status').textContent = proxyLabel();
        showNotice(channels.length + ' channel berhasil dimuat.', true);
      })
      .catch(function (err) {
        $('channel-count').textContent = 'Gagal memuat';
        showNotice('Gagal memuat playlist (' + err.message + '). ' +
          'Kalau dibuka dari file lokal, jalankan lewat server (jalankan.bat) atau upload ke GitHub Pages.');
      });
  }

  /* -------------------------------------------------- settings */
  function openSettings() {
    $('proxy-base').value = CFG.proxyBase || '';
    $('proxy-enabled').checked = !!CFG.proxyEnabled;
    $('playlist-url').value = CFG.playlistUrl || 'playlist.m3u';
    $('settings-modal').classList.remove('hidden');
  }
  function closeSettings() { $('settings-modal').classList.add('hidden'); }
  function saveSettings() {
    CFG.proxyBase = $('proxy-base').value.trim().replace(/\/+$/, '');
    CFG.proxyEnabled = $('proxy-enabled').checked;
    CFG.playlistUrl = $('playlist-url').value.trim() || 'playlist.m3u';
    writeJSON(PREF_KEY, {
      proxyBase: CFG.proxyBase,
      proxyEnabled: CFG.proxyEnabled,
      playlistUrl: CFG.playlistUrl
    });
    $('proxy-status').textContent = proxyLabel();
    closeSettings();
    loadPlaylist();
  }

  /* -------------------------------------------------- events */
  $('search').addEventListener('input', render);
  $('btn-reload').addEventListener('click', loadPlaylist);
  $('btn-fav').addEventListener('click', function () {
    state.filter = state.filter === 'fav' ? 'all' : 'fav';
    $('btn-fav').classList.toggle('active', state.filter === 'fav');
    Array.prototype.forEach.call(document.querySelectorAll('.chip'), function (c) {
      c.classList.toggle('active', c.getAttribute('data-filter') === state.filter);
    });
    render();
  });
  Array.prototype.forEach.call(document.querySelectorAll('.chip'), function (chip) {
    chip.addEventListener('click', function () {
      state.filter = chip.getAttribute('data-filter');
      $('btn-fav').classList.toggle('active', state.filter === 'fav');
      Array.prototype.forEach.call(document.querySelectorAll('.chip'), function (c) {
        c.classList.toggle('active', c === chip);
      });
      render();
    });
  });

  $('btn-fav-current').addEventListener('click', function () {
    var ch = channels[state.current];
    if (!ch) return;
    var added = toggleFav(ch);
    showNotice(added ? 'Ditambahkan ke favorit.' : 'Dihapus dari favorit.', true);
  });

  $('btn-vlc').addEventListener('click', function () {
    var ch = channels[state.current];
    if (!ch) return;
    if (ch.opts.userAgent || ch.opts.referer) {
      showNotice('Channel ini butuh header. Untuk VLC, salin entri dari playlist asli (grup LOCAL FIX V3) atau pakai proxy di browser.');
      return;
    }
    window.location.href = 'vlc://' + ch.url;
  });

  $('btn-copy').addEventListener('click', function () {
    var ch = channels[state.current];
    if (!ch) return;
    var text = ch.url;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () {
        showNotice('URL stream disalin.', true);
      }).catch(function () { showNotice('Gagal menyalin URL.'); });
    } else {
      showNotice('Clipboard tidak tersedia di browser ini.');
    }
  });

  $('btn-full').addEventListener('click', function () {
    var shell = document.querySelector('.video-shell');
    if (shell.requestFullscreen) shell.requestFullscreen();
    else if (video.requestFullscreen) video.requestFullscreen();
  });

  $('btn-settings').addEventListener('click', openSettings);
  $('btn-close-settings').addEventListener('click', closeSettings);
  $('btn-save-settings').addEventListener('click', saveSettings);
  $('btn-reset-settings').addEventListener('click', function () {
    localStorage.removeItem(PREF_KEY);
    CFG = Object.assign({}, window.KALIWARU_CONFIG || {});
    openSettings();
    closeSettings();
    loadPlaylist();
  });
  $('settings-modal').addEventListener('click', function (e) {
    if (e.target === $('settings-modal')) closeSettings();
  });

  document.addEventListener('keydown', function (e) {
    if (e.target && /INPUT|TEXTAREA/.test(e.target.tagName)) return;
    if (e.key === ' ') {
      e.preventDefault();
      if (video.paused) video.play().catch(function () {}); else video.pause();
    } else if (e.key.toLowerCase() === 'f') {
      var ch = channels[state.current];
      if (ch) toggleFav(ch);
    } else if (e.key === 'Escape') {
      closeSettings();
    }
  });

  /* -------------------------------------------------- init */
  $('proxy-status').textContent = proxyLabel();
  loadPlaylist();
})();
