/* Quét Tài Liệu — tiện ích chung: toast, hộp thoại, cài đặt, tải tệp */
(function () {
  'use strict';
  var Q = window.Q = window.Q || {};
  Q.$ = function (s, r) { return (r || document).querySelector(s); };
  Q.$$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  Q.uid = function () { return Date.now().toString(36) + Math.random().toString(36).slice(2, 9); };
  Q.esc = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };
  Q.clamp = function (v, a, b) { return Math.max(a, Math.min(b, v)); };
  Q.fmtSize = function (n) {
    if (!n && n !== 0) return '—';
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(n < 10240 ? 1 : 0).replace('.', ',') + ' KB';
    return (n / 1048576).toFixed(2).replace('.', ',') + ' MB';
  };
  Q.fmtTime = function (ts) {
    var d = new Date(ts), now = new Date();
    var p = function (x) { return (x < 10 ? '0' : '') + x; };
    var hm = p(d.getHours()) + ':' + p(d.getMinutes());
    if (d.toDateString() === now.toDateString()) return 'Hôm nay ' + hm;
    var y = new Date(now); y.setDate(now.getDate() - 1);
    if (d.toDateString() === y.toDateString()) return 'Hôm qua ' + hm;
    return p(d.getDate()) + '/' + p(d.getMonth() + 1) + '/' + d.getFullYear() + ' ' + hm;
  };
  Q.safeName = function (name, fallback) {
    var s = String(name || '').normalize('NFC')
      .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
      .replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '');
    return s || fallback || 'tai-lieu';
  };
  Q.docTitle = function (prefix) {
    var d = new Date(), p = function (x) { return (x < 10 ? '0' : '') + x; };
    return (prefix || 'Tài liệu') + ' ' + p(d.getDate()) + '-' + p(d.getMonth() + 1) + '-' + d.getFullYear() +
      ' ' + p(d.getHours()) + 'h' + p(d.getMinutes());
  };

  /* ---- Cài đặt (localStorage) ---- */
  var SET_KEY = 'quet-tai-lieu-settings';
  Q.settings = { hires: true, sort: 'new', viewMode: 'grid', offlineReady: false };
  try {
    var saved = JSON.parse(localStorage.getItem(SET_KEY) || '{}');
    Object.keys(Q.settings).forEach(function (k) { if (k in saved) Q.settings[k] = saved[k]; });
  } catch (e) { /* bỏ qua */ }
  Q.saveSettings = function () {
    try { localStorage.setItem(SET_KEY, JSON.stringify(Q.settings)); } catch (e) { /* bỏ qua */ }
  };

  /* ---- Toast tiếng Việt ---- */
  Q.toast = function (msg, isError) {
    var root = Q.$('#toast-root');
    var el = document.createElement('div');
    el.className = 'toast' + (isError ? ' error' : '');
    el.textContent = msg;
    root.appendChild(el);
    setTimeout(function () { el.style.opacity = '0'; el.style.transition = 'opacity .3s'; }, 3200);
    setTimeout(function () { el.remove(); }, 3600);
  };
  Q.friendlyError = function (err, fallback) {
    var m = (err && err.message) || '';
    if (/quota|storage/i.test(m)) return 'Bộ nhớ trên máy đã đầy. Thầy cô hãy xóa bớt tài liệu cũ rồi thử lại.';
    if (/network|fetch|load/i.test(m)) return 'Mạng đang yếu hoặc mất kết nối. Thầy cô kiểm tra mạng rồi thử lại.';
    return fallback || 'Có trục trặc nhỏ, thầy cô thử lại giúp em nhé.';
  };

  /* ---- Lớp chờ toàn cục ---- */
  Q.busy = function (text, pct) {
    var b = Q.$('#busy');
    if (text === null || text === false) { b.hidden = true; return; }
    b.hidden = false;
    Q.$('#busy-text').textContent = text;
    Q.$('#busy-progress').style.width = (pct == null ? 0 : Q.clamp(pct, 0, 100)) + '%';
  };

  /* ---- Hộp thoại ---- */
  Q.modal = function (html, opts) {
    opts = opts || {};
    var root = Q.$('#modal-root');
    var back = document.createElement('div');
    back.className = 'modal-back';
    back.innerHTML = '<div class="modal" role="dialog" aria-modal="true">' + html + '</div>';
    root.appendChild(back);
    Q.hydrateIcons(back);
    var close = function () { back.remove(); if (opts.onClose) opts.onClose(); };
    back.addEventListener('pointerdown', function (e) { if (e.target === back && !opts.sticky) close(); });
    return { el: back, box: back.firstElementChild, close: close };
  };
  Q.confirm = function (title, body, okText, danger) {
    return new Promise(function (resolve) {
      var m = Q.modal('<h2>' + Q.esc(title) + '</h2><p>' + Q.esc(body) + '</p>' +
        '<div class="modal-actions"><button class="btn btn-ghost" data-x="no">Hủy</button>' +
        '<button class="btn ' + (danger ? 'btn-primary' : 'btn-primary') + '" data-x="yes" data-testid="confirm-yes">' + Q.esc(okText || 'Đồng ý') + '</button></div>');
      m.box.querySelector('[data-x="no"]').onclick = function () { m.close(); resolve(false); };
      m.box.querySelector('[data-x="yes"]').onclick = function () { m.close(); resolve(true); };
    });
  };
  Q.promptText = function (title, value, okText, testid) {
    return new Promise(function (resolve) {
      var m = Q.modal('<h2>' + Q.esc(title) + '</h2>' +
        '<input class="text-input" type="text" data-testid="' + (testid || 'prompt-input') + '" value="' + Q.esc(value || '') + '">' +
        '<div class="modal-actions"><button class="btn btn-ghost" data-x="no">Hủy</button>' +
        '<button class="btn btn-primary" data-x="yes" data-testid="prompt-ok">' + Q.esc(okText || 'Lưu') + '</button></div>');
      var input = m.box.querySelector('input');
      setTimeout(function () { input.focus(); input.select(); }, 60);
      var done = function (v) { m.close(); resolve(v); };
      m.box.querySelector('[data-x="no"]').onclick = function () { done(null); };
      m.box.querySelector('[data-x="yes"]').onclick = function () { done(input.value.trim()); };
      input.addEventListener('keydown', function (e) { if (e.key === 'Enter') done(input.value.trim()); });
    });
  };
  /* Menu lựa chọn: items = [{icon,label,danger,value}] -> Promise<value|null> */
  Q.menu = function (title, items) {
    return new Promise(function (resolve) {
      var html = (title ? '<h2>' + Q.esc(title) + '</h2>' : '') + '<div class="menu-list">' +
        items.map(function (it, i) {
          return '<button class="menu-item' + (it.danger ? ' danger' : '') + '" data-i="' + i + '"' +
            (it.testid ? ' data-testid="' + it.testid + '"' : '') + '>' + Q.icon(it.icon || 'doc') +
            '<span>' + Q.esc(it.label) + '</span></button>';
        }).join('') + '</div>';
      var settled = false;
      var done = function (v) { if (!settled) { settled = true; resolve(v); } };
      var m = Q.modal(html, { onClose: function () { done(null); } });
      Q.$$('.menu-item', m.box).forEach(function (btn) {
        btn.onclick = function () { var v = items[+btn.dataset.i].value; done(v); m.close(); };
      });
    });
  };

  /* ---- Tải tệp về máy + hộp "Hồ sơ đã sẵn sàng" ---- */
  Q.downloadBlob = function (blob, filename) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
  };
  Q.readyBox = function (blob, filename, extraNote) {
    var m = Q.modal('<h2>Hồ sơ đã sẵn sàng</h2>' +
      '<div class="ready-file">' + Q.icon('file') +
      '<span class="tr-tx"><strong data-testid="ready-name">' + Q.esc(filename) + '</strong>' +
      '<small>Dung lượng ' + Q.fmtSize(blob.size) + (extraNote ? ' · ' + Q.esc(extraNote) : '') + '</small></span></div>' +
      '<div class="modal-actions"><button class="btn btn-ghost" data-x="close">Đóng</button>' +
      '<button class="btn btn-primary" data-x="dl" data-testid="btn-download-ready">' + Q.icon('download') + ' Tải về máy</button></div>');
    m.box.querySelector('[data-x="close"]').onclick = m.close;
    m.box.querySelector('[data-x="dl"]').onclick = function () {
      Q.downloadBlob(blob, filename);
      Q.toast('Đang tải tệp về máy…');
    };
    return m;
  };

  Q.blobToDataURL = function (blob) {
    return new Promise(function (res, rej) {
      var r = new FileReader();
      r.onload = function () { res(r.result); };
      r.onerror = rej;
      r.readAsDataURL(blob);
    });
  };
  Q.canvasBlob = function (canvas, type, quality) {
    return new Promise(function (res, rej) {
      canvas.toBlob(function (b) { b ? res(b) : rej(new Error('canvas')); }, type || 'image/jpeg', quality == null ? 0.88 : quality);
    });
  };
  Q.loadImage = function (blobOrUrl) {
    return new Promise(function (res, rej) {
      var url = typeof blobOrUrl === 'string' ? blobOrUrl : URL.createObjectURL(blobOrUrl);
      var img = new Image();
      img.onload = function () { if (typeof blobOrUrl !== 'string') { /* giữ URL tới khi vẽ xong, caller tự thu hồi qua img._url */ img._url = url; } res(img); };
      img.onerror = function () { if (typeof blobOrUrl !== 'string') URL.revokeObjectURL(url); rej(new Error('image')); };
      img.src = url;
    });
  };
  Q.releaseImage = function (img) { if (img && img._url) URL.revokeObjectURL(img._url); };
  Q.sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  Q.nextFrame = function () { return new Promise(function (r) { requestAnimationFrame(function () { setTimeout(r, 0); }); }); };
})();
