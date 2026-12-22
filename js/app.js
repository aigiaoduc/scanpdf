/* Quét Tài Liệu — khung ứng dụng: điều hướng, thư viện, công cụ, cài đặt, ngoại tuyến */
(function () {
  'use strict';
  var Q = window.Q;
  var currentView = 'home';
  var docs = [], folders = [];
  var libFolder = 'all'; /* 'all' | null (gốc) | folderId */
  var pickerOpts = null; /* ngữ cảnh cho input chọn tệp */

  function el(id) { return Q.$(id); }

  /* ================= Điều hướng ================= */
  Q.showView = function (name) {
    currentView = name;
    ['home', 'docs', 'tools', 'me', 'editor', 'camera', 'pdftools'].forEach(function (v) {
      el('#view-' + v).classList.toggle('active', v === name);
    });
    var overlay = name === 'editor' || name === 'camera' || name === 'pdftools';
    el('#bottom-nav').classList.toggle('hidden', overlay);
    Q.$$('#bottom-nav .nav-btn[data-nav]').forEach(function (b) {
      b.classList.toggle('active', b.dataset.nav === name);
    });
    window.scrollTo(0, 0);
    if (name === 'home' || name === 'docs' || name === 'me') Q.refreshLibrary();
  };

  /* ================= Thư viện ================= */
  Q.refreshLibrary = function () {
    return Promise.all([Q.db.listDocs(), Q.db.listFolders()]).then(function (res) {
      docs = res[0]; folders = res[1];
      renderRecent();
      renderLibrary();
      renderStats();
      return { docs: docs, folders: folders };
    }).catch(function (err) {
      Q.toast(Q.friendlyError(err, 'Chưa đọc được thư viện trên máy.'), true);
    });
  };
  function sortedDocs(list) {
    var sort = Q.settings.sort || 'new';
    var arr = list.slice();
    if (sort === 'old') arr.sort(function (a, b) { return a.createdAt - b.createdAt; });
    else if (sort === 'name') arr.sort(function (a, b) { return (a.name || '').localeCompare(b.name || '', 'vi'); });
    else if (sort === 'pages') arr.sort(function (a, b) { return b.pages.length - a.pages.length; });
    else arr.sort(function (a, b) { return b.updatedAt - a.updatedAt; });
    return arr;
  }
  function folderName(id) {
    if (!id) return 'Thư mục gốc';
    var f = folders.find(function (x) { return x.id === id; });
    return f ? f.name : 'Thư mục gốc';
  }
  function docCardHtml(d, asRow) {
    var thumb = d.thumb
      ? '<img class="doc-thumb" src="' + d.thumb + '" alt="">'
      : '<span class="doc-thumb ph">' + Q.icon('doc') + '</span>';
    return thumb +
      '<span class="doc-meta"><strong>' + Q.esc(d.name) + '</strong>' +
      '<small>' + Q.fmtTime(d.updatedAt) + ' · ' + d.pages.length + ' trang · ' + Q.esc(folderName(d.folderId)) + '</small></span>' +
      '<button class="doc-menu" data-menu="' + d.id + '" data-testid="doc-menu-' + d.id + '" aria-label="Tùy chọn">' + Q.icon('dots') + '</button>';
  }
  function bindDocCards(container) {
    Q.$$('[data-doc]', container).forEach(function (card) {
      card.addEventListener('click', function (e) {
        if (e.target.closest('[data-menu]')) return;
        Q.openEditor(card.dataset.doc, 'edit');
      });
    });
    Q.$$('[data-menu]', container).forEach(function (btn) {
      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        var d = docs.find(function (x) { return x.id === btn.dataset.menu; });
        if (d) docMenu(d);
      });
    });
  }
  function renderRecent() {
    var recent = sortedDocs(docs).slice(0, 6);
    var wrap = el('#recent-list');
    wrap.innerHTML = recent.map(function (d) {
      return '<div class="doc-row" data-doc="' + d.id + '" data-testid="recent-doc-' + d.id + '" role="button" tabindex="0">' + docCardHtml(d, true) + '</div>';
    }).join('');
    el('#recent-empty').hidden = recent.length > 0;
    bindDocCards(wrap);
  }
  function renderLibrary() {
    /* Chips thư mục */
    var chips = el('#folder-chips');
    var chipHtml = '<button class="chip-btn' + (libFolder === 'all' ? ' active' : '') + '" data-folder="all" data-testid="folder-all">' + Q.icon('folder') + ' Tất cả</button>' +
      '<button class="chip-btn' + (libFolder === null ? ' active' : '') + '" data-folder="root" data-testid="folder-root">Thư mục gốc</button>' +
      folders.map(function (f) {
        return '<button class="chip-btn' + (libFolder === f.id ? ' active' : '') + '" data-folder="' + f.id + '" data-testid="folder-chip-' + f.id + '">' +
          Q.icon('folder') + ' ' + Q.esc(f.name) + '</button>';
      }).join('') +
      '<button class="chip-btn" id="folder-new" data-testid="folder-new">' + Q.icon('plus') + ' Thư mục mới</button>' +
      (libFolder && libFolder !== 'all'
        ? '<button class="chip-btn" id="folder-manage" data-testid="folder-manage">' + Q.icon('edit') + ' Quản lý thư mục này</button>' : '');
    chips.innerHTML = chipHtml;
    Q.$$('[data-folder]', chips).forEach(function (btn) {
      btn.onclick = function () {
        libFolder = btn.dataset.folder === 'all' ? 'all' : btn.dataset.folder === 'root' ? null : btn.dataset.folder;
        renderLibrary();
      };
    });
    el('#folder-new').onclick = createFolder;
    var manage = el('#folder-manage');
    if (manage) manage.onclick = function () { folderMenu(libFolder); };

    var query = (el('#lib-search').value || '').trim().toLowerCase();
    var list = docs.filter(function (d) {
      if (libFolder !== 'all' && (d.folderId || null) !== libFolder) return false;
      if (query && (d.name || '').toLowerCase().indexOf(query) < 0) return false;
      return true;
    });
    list = sortedDocs(list);
    var grid = el('#lib-list');
    grid.className = 'doc-grid' + (Q.settings.viewMode === 'list' ? ' as-list' : '');
    grid.innerHTML = list.map(function (d) {
      return '<div class="doc-card" data-doc="' + d.id + '" data-testid="lib-doc-' + d.id + '" role="button" tabindex="0">' + docCardHtml(d) + '</div>';
    }).join('');
    el('#lib-empty').hidden = list.length > 0;
    el('#lib-empty-text').textContent = query
      ? 'Không tìm thấy tài liệu nào khớp với "' + el('#lib-search').value.trim() + '".'
      : 'Chưa có tài liệu nào ở đây. Thầy cô bấm nút quét ở giữa thanh dưới để bắt đầu.';
    bindDocCards(grid);
    el('#lib-sort').value = Q.settings.sort || 'new';
    el('#lib-grid-btn').classList.toggle('active', Q.settings.viewMode !== 'list');
    el('#lib-list-btn').classList.toggle('active', Q.settings.viewMode === 'list');
  }
  function createFolder() {
    return Q.promptText('Tên thư mục mới', '', 'Tạo thư mục', 'folder-name-input').then(function (name) {
      if (!name) return;
      var folder = { id: Q.uid(), name: name, createdAt: Date.now() };
      return Q.db.saveFolder(folder).then(function () {
        libFolder = folder.id;
        return Q.refreshLibrary();
      }).then(function () { Q.toast('Đã tạo thư mục "' + name + '".'); });
    });
  }
  function folderMenu(folderId) {
    var f = folders.find(function (x) { return x.id === folderId; });
    if (!f) return;
    Q.menu('Thư mục "' + f.name + '"', [
      { icon: 'edit', label: 'Đổi tên thư mục', value: 'rename', testid: 'folder-rename' },
      { icon: 'trash', label: 'Xóa thư mục', value: 'delete', danger: true, testid: 'folder-delete' }
    ]).then(function (choice) {
      if (choice === 'rename') {
        Q.promptText('Đổi tên thư mục', f.name, 'Lưu', 'folder-rename-input').then(function (name) {
          if (!name) return;
          f.name = name;
          Q.db.saveFolder(f).then(Q.refreshLibrary).then(function () { Q.toast('Đã đổi tên thư mục.'); });
        });
      } else if (choice === 'delete') {
        Q.confirm('Xóa thư mục "' + f.name + '"?',
          'Thư mục sẽ bị xóa, các tài liệu bên trong được chuyển về thư mục gốc (không mất tài liệu).',
          'Xóa thư mục', true).then(function (ok) {
          if (!ok) return;
          Q.db.deleteFolder(f.id).then(function () {
            libFolder = 'all';
            return Q.refreshLibrary();
          }).then(function () { Q.toast('Đã xóa thư mục, tài liệu đã về thư mục gốc.'); });
        });
      }
    });
  }
  Q.moveDocMenu = function (d) {
    var items = [{ icon: 'folder', label: 'Thư mục gốc' + (!d.folderId ? ' (hiện tại)' : ''), value: '__root__', testid: 'move-root' }]
      .concat(folders.map(function (f) {
        return { icon: 'folder', label: f.name + (d.folderId === f.id ? ' (hiện tại)' : ''), value: f.id };
      }));
    return Q.menu('Chuyển "' + d.name + '" tới', items).then(function (choice) {
      if (!choice) return false;
      d.folderId = choice === '__root__' ? null : choice;
      return Q.persistDoc(d).then(function () {
        Q.refreshLibrary();
        Q.toast('Đã chuyển tới ' + folderName(d.folderId) + '.');
        return true;
      });
    });
  };
  function docMenu(d) {
    Q.menu(d.name, [
      { icon: 'eye', label: 'Mở tài liệu', value: 'open', testid: 'doc-open' },
      { icon: 'edit', label: 'Đổi tên', value: 'rename', testid: 'doc-rename' },
      { icon: 'folder', label: 'Chuyển thư mục', value: 'move', testid: 'doc-move' },
      { icon: 'trash', label: 'Xóa tài liệu', value: 'delete', danger: true, testid: 'doc-delete' }
    ]).then(function (choice) {
      if (choice === 'open') Q.openEditor(d.id, 'edit');
      else if (choice === 'rename') {
        Q.promptText('Đổi tên tài liệu', d.name, 'Lưu', 'doc-rename-input').then(function (name) {
          if (!name) return;
          d.name = name;
          Q.persistDoc(d).then(Q.refreshLibrary).then(function () { Q.toast('Đã đổi tên tài liệu.'); });
        });
      } else if (choice === 'move') Q.moveDocMenu(d);
      else if (choice === 'delete') {
        Q.confirm('Xóa tài liệu "' + d.name + '"?',
          'Tài liệu gồm ' + d.pages.length + ' trang sẽ bị xóa hẳn khỏi máy này và không khôi phục được.',
          'Xóa tài liệu', true).then(function (ok) {
          if (!ok) return;
          Q.db.deleteDoc(d.id).then(Q.refreshLibrary).then(function () { Q.toast('Đã xóa tài liệu.'); });
        });
      }
    });
  }

  /* ================= Bộ chọn tệp ================= */
  Q.pickImages = function (opts) {
    pickerOpts = Object.assign({ kind: 'image' }, opts || {});
    el('#input-image').click();
  };
  Q.pickFiles = function (opts) {
    pickerOpts = Object.assign({ kind: 'file' }, opts || {});
    el('#input-file').click();
  };
  function onPicked(input) {
    var files = Array.prototype.slice.call(input.files || []);
    input.value = '';
    if (!files.length) return;
    var opts = pickerOpts || {};
    pickerOpts = null;
    if (opts.kind === 'image' && !opts.img2pdf) {
      if (files.length === 1) opts.confirmCrop = true;
      Q.importImageBlobs(files, opts);
    } else if (opts.img2pdf) {
      Q.importImageBlobs(files, Object.assign({}, opts, { openTab: 'export', name: Q.docTitle('Ảnh sang PDF') }));
    } else {
      Q.handleIncoming(files, opts);
    }
  }

  /* ================= Tác giả / Zalo / ủng hộ cà phê ================= */
  var ZALO_NUMBER = '0355213107';
  Q.copyZalo = function () {
    var done = function () { Q.toast('Đã sao chép số Zalo ' + ZALO_NUMBER + '.'); };
    var fallback = function () {
      var ta = document.createElement('textarea');
      ta.value = ZALO_NUMBER;
      ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); done(); }
      catch (e) { Q.toast('Số Zalo của thầy Quân: ' + ZALO_NUMBER); }
      ta.remove();
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(ZALO_NUMBER).then(done).catch(fallback);
    } else fallback();
  };
  Q.openCoffee = function () {
    var m = Q.modal(
      '<div class="coffee-modal">' +
      '<img class="coffee-hero" src="assets/icon-coffee.webp" alt="Ly cà phê bốc khói">' +
      '<h2>Ủng hộ thầy Quân một ly cà phê</h2>' +
      '<p>Ứng dụng này miễn phí cho thầy cô. Nếu thấy hữu ích, thầy cô mời thầy Quân một ly cà phê để có thêm động lực làm tiếp nhiều công cụ hay nhé!</p>' +
      '<img class="coffee-qr" src="assets/qr-ung-ho-ca-phe.png" alt="Mã QR ủng hộ qua Vietcombank" data-testid="coffee-qr">' +
      '<p class="coffee-bank">Vietcombank · Trần Hồng Quân</p>' +
      '<p class="coffee-note">Quét mã QR bằng ứng dụng ngân hàng, hoặc nhắn Zalo ' + ZALO_NUMBER + ' để góp ý cho ứng dụng.</p>' +
      '<div class="modal-actions">' +
      '<button class="btn btn-ghost" data-x="copy" data-testid="coffee-copy-zalo">' + Q.icon('copy') + ' Sao chép số Zalo</button>' +
      '<a class="btn btn-zalo" href="https://zalo.me/' + ZALO_NUMBER + '" target="_blank" rel="noopener" data-testid="coffee-zalo-link">' + Q.icon('chat') + ' Mở Zalo</a>' +
      '</div>' +
      '<div class="modal-actions"><button class="btn btn-primary" data-x="close" data-testid="coffee-close">Đóng</button></div>' +
      '</div>');
    m.box.querySelector('[data-x="copy"]').onclick = Q.copyZalo;
    m.box.querySelector('[data-x="close"]').onclick = m.close;
    return m;
  };

  /* ================= Tab Tôi ================= */
  function renderStats() {
    el('#stat-docs').textContent = docs.length;
    el('#stat-folders').textContent = folders.length;
    el('#stat-size').textContent = Q.fmtSize(Q.db.estimateSize(docs));
  }
  function syncSwitches() {
    el('#set-hires').setAttribute('aria-checked', String(!!Q.settings.hires));
  }
  function refreshOfflineStatus() {
    var status = el('#offline-status');
    if (Q.settings.offlineReady) {
      status.textContent = 'Đã sẵn sàng dùng ngoại tuyến trên máy này.';
      el('#btn-offline').textContent = 'Cập nhật bản ngoại tuyến';
    }
  }

  /* ================= Service worker & ngoại tuyến ================= */
  var swRegistration = null;
  var updateDismissed = false; /* "Để sau": ẩn trong phiên này, mở lại app sẽ nhắc lại */
  var updateAccepted = false;
  function showUpdateBanner(worker) {
    if (updateDismissed || document.querySelector('[data-testid="update-banner"]')) return;
    var bar = document.createElement('div');
    bar.dataset.testid = 'update-banner';
    bar.setAttribute('role', 'alertdialog');
    bar.setAttribute('aria-label', 'Đã có phiên bản mới');
    bar.style.cssText = 'position:fixed;left:12px;right:12px;bottom:calc(84px + env(safe-area-inset-bottom));z-index:300;' +
      'max-width:520px;margin:0 auto;background:linear-gradient(150deg,#2a1e57,#211847);border:1px solid #8b5cf6;' +
      'border-radius:18px;padding:14px 16px;box-shadow:0 14px 36px rgba(0,0,0,.55);color:#f3efff;' +
      'display:flex;flex-wrap:wrap;align-items:center;gap:10px;animation:slide-up .25s ease';
    bar.innerHTML = '<div style="flex:1;min-width:180px"><strong style="display:block;font-size:1rem">Đã có phiên bản mới</strong>' +
      '<span style="color:#b6a8e0;font-size:.86rem">Cập nhật để dùng bản mới nhất, tài liệu của thầy cô vẫn giữ nguyên.</span></div>' +
      '<button data-testid="update-later" style="padding:10px 14px;border-radius:12px;border:1px solid #3b2c72;background:#211847;color:#f3efff;font-weight:700;cursor:pointer">Để sau</button>' +
      '<button data-testid="update-now" style="padding:10px 16px;border-radius:12px;border:none;background:linear-gradient(120deg,#7c3aed,#c026d3);color:#fff;font-weight:800;cursor:pointer;box-shadow:0 8px 22px rgba(147,51,234,.45)">Cập nhật ngay</button>';
    document.body.appendChild(bar);
    bar.querySelector('[data-testid="update-later"]').onclick = function () {
      updateDismissed = true;
      bar.remove();
    };
    bar.querySelector('[data-testid="update-now"]').onclick = function () {
      updateAccepted = true;
      var btn = bar.querySelector('[data-testid="update-now"]');
      btn.disabled = true;
      btn.textContent = 'Đang cập nhật…';
      var target = worker || (swRegistration && swRegistration.waiting);
      if (target) target.postMessage({ type: 'SKIP_WAITING' });
      else window.location.reload();
    };
  }
  function registerSW() {
    if (!('serviceWorker' in navigator)) return;
    var reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', function () {
      /* Chỉ tải lại khi người dùng đã bấm "Cập nhật ngay"; lần cài đầu tiên
         và các trường hợp khác không cắt ngang thao tác. */
      if (!updateAccepted || reloaded) return;
      reloaded = true;
      window.location.reload();
    });
    navigator.serviceWorker.register('sw.js').then(function (reg) {
      swRegistration = reg;
      var checkWaiting = function () {
        /* Có worker mới đang chờ + đang có bản cũ điều khiển = bản cập nhật thật */
        if (reg.waiting && navigator.serviceWorker.controller) showUpdateBanner(reg.waiting);
      };
      checkWaiting();
      reg.addEventListener('updatefound', function () {
        var worker = reg.installing;
        if (!worker) return;
        worker.addEventListener('statechange', function () {
          if (worker.state === 'installed' && navigator.serviceWorker.controller) {
            showUpdateBanner(worker);
          }
        });
      });
      var checkUpdate = function () { reg.update().then(checkWaiting).catch(function () {}); };
      checkUpdate(); /* kiểm tra ngay khi mở app */
      setInterval(checkUpdate, 30 * 60 * 1000); /* định kỳ khi app đang mở */
      document.addEventListener('visibilitychange', function () {
        if (document.visibilityState === 'visible') checkUpdate();
      });
    }).catch(function () { /* chưa có sw.js hoặc không hỗ trợ: app vẫn chạy */ });
  }
  /* Yêu cầu SW cache toàn bộ app + thư viện để dùng ngoại tuyến */
  window.__quetOffline = function () {
    return new Promise(function (resolve) {
      if (!('serviceWorker' in navigator)) { resolve({ ok: false, sw: { ok: false, reason: 'no-sw' } }); return; }
      var target = (swRegistration && (swRegistration.active || swRegistration.waiting || swRegistration.installing)) ||
        navigator.serviceWorker.controller;
      if (!target) { resolve({ ok: false, sw: { ok: false, reason: 'sw-not-ready' } }); return; }
      var settled = false;
      var onMsg = function (e) {
        if (e.data && e.data.type === 'CACHE_ALL_DONE') {
          settled = true;
          navigator.serviceWorker.removeEventListener('message', onMsg);
          var ok = !!e.data.ok;
          if (ok) { Q.settings.offlineReady = true; Q.saveSettings(); }
          resolve({ ok: ok, sw: { ok: ok, reason: ok ? 'done' : 'sw-failed' } });
        }
      };
      navigator.serviceWorker.addEventListener('message', onMsg);
      try { target.postMessage({ type: 'CACHE_ALL' }); } catch (e) { /* bỏ qua */ }
      setTimeout(function () {
        if (!settled) {
          navigator.serviceWorker.removeEventListener('message', onMsg);
          resolve({ ok: false, sw: { ok: false, reason: 'timeout' } });
        }
      }, 60000);
    });
  };

  /* ================= Khởi tạo ================= */
  function init() {
    Q.hydrateIcons(document);
    Q.initCamera();
    Q.initEditor();
    Q.initPdfTools();
    registerSW();
    syncSwitches();
    refreshOfflineStatus();
    Q.refreshLibrary();
    /* Tải AI lần đầu ngay khi vào app (có khung tiến trình), lưu cache
       để các lần sau dùng ngay kể cả offline */
    setTimeout(function () { if (Q.warmAI) Q.warmAI(); }, 600);

    /* Điều hướng dưới */
    Q.$$('#bottom-nav .nav-btn[data-nav]').forEach(function (b) {
      b.onclick = function () { Q.showView(b.dataset.nav); };
    });
    el('#nav-scan').onclick = function () { Q.openCamera({}); };

    /* Trang chủ */
    el('#btn-scan-now').onclick = function () { Q.openCamera({}); };
    el('#btn-home-import-img').onclick = function () { Q.pickImages({}); };
    el('#btn-home-paste').onclick = function () { Q.pasteFromClipboard({}); };
    el('#btn-home-import-file').onclick = function () { Q.pickFiles({}); };
    el('#quick-merge').onclick = function () { Q.openPdfTools('merge'); };
    el('#quick-split').onclick = function () { Q.openPdfTools('split'); };
    el('#quick-img2pdf').onclick = function () { Q.pickImages({ img2pdf: true }); };
    el('#quick-paste').onclick = function () { Q.pasteFromClipboard({}); };
    el('#home-see-all').onclick = function () { Q.showView('docs'); };
    el('#home-search').addEventListener('input', function () {
      el('#lib-search').value = this.value;
      if (this.value.trim()) { Q.showView('docs'); renderLibrary(); el('#lib-search').focus(); }
    });

    /* Thư viện */
    el('#lib-search').addEventListener('input', renderLibrary);
    el('#lib-sort').onchange = function () {
      Q.settings.sort = this.value; Q.saveSettings(); renderLibrary();
    };
    el('#lib-grid-btn').onclick = function () {
      Q.settings.viewMode = 'grid'; Q.saveSettings(); renderLibrary();
    };
    el('#lib-list-btn').onclick = function () {
      Q.settings.viewMode = 'list'; Q.saveSettings(); renderLibrary();
    };

    /* Công cụ */
    el('#tool-scan').onclick = function () { Q.openCamera({}); };
    el('#tool-paste').onclick = function () { Q.pasteFromClipboard({}); };
    el('#tool-import-img').onclick = function () { Q.pickImages({}); };
    el('#tool-import-file').onclick = function () { Q.pickFiles({}); };
    el('#tool-pdf').onclick = function () { Q.openPdfTools('merge'); };

    /* Tôi */
    el('#me-manage').onclick = function () { Q.showView('docs'); };
    Q.$$('[data-coffee]').forEach(function (b) { b.onclick = Q.openCoffee; });
    Q.$$('[data-copy-zalo]').forEach(function (b) { b.onclick = Q.copyZalo; });
    el('#set-hires').onclick = function () {
      Q.settings.hires = !Q.settings.hires; Q.saveSettings(); syncSwitches();
      Q.toast(Q.settings.hires ? 'Camera độ phân giải cao: Đã bật.' : 'Camera độ phân giải cao: Đã tắt.');
    };
    el('#btn-offline').onclick = function () {
      var btn = this;
      btn.disabled = true;
      el('#offline-status').textContent = 'Đang tải ứng dụng về máy…';
      window.__quetOffline().then(function (res) {
        btn.disabled = false;
        if (res.ok) {
          el('#offline-status').textContent = 'Đã sẵn sàng dùng ngoại tuyến trên máy này.';
          btn.textContent = 'Cập nhật bản ngoại tuyến';
          Q.toast('Đã tải xong. Thầy cô dùng được cả khi không có mạng.');
        } else if (res.sw && res.sw.reason === 'sw-not-ready') {
          el('#offline-status').textContent = 'Ứng dụng vừa mở lần đầu, thầy cô tải lại trang một lần rồi bấm lại nút này nhé.';
          Q.toast('Cần tải lại trang một lần trước khi dùng ngoại tuyến.', true);
        } else {
          el('#offline-status').textContent = 'Chưa tải trọn được. Thầy cô kiểm tra mạng rồi thử lại nhé.';
          Q.toast('Chưa tải xong bản ngoại tuyến. Thầy cô thử lại khi mạng ổn định nhé.', true);
        }
      });
    };

    /* Bộ chọn tệp */
    el('#input-image').addEventListener('change', function () { onPicked(this); });
    el('#input-file').addEventListener('change', function () { onPicked(this); });

    /* Dán ảnh toàn cục (Ctrl/Cmd+V) khi không đang gõ */
    document.addEventListener('paste', function (e) {
      var t = e.target;
      var typing = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
      if (typing) return;
      var items = (e.clipboardData && e.clipboardData.items) || [];
      var blobs = [];
      for (var i = 0; i < items.length; i++) {
        if (items[i].type && items[i].type.indexOf('image/') === 0) {
          var b = items[i].getAsFile();
          if (b) blobs.push(b);
        }
      }
      if (blobs.length) {
        e.preventDefault();
        var opts = currentView === 'editor' && Q.currentDoc() ? { targetDoc: Q.currentDoc() } : {};
        Q.importImageBlobs(blobs, opts);
      }
    });

    /* Kéo thả tệp vào trang */
    var dragDepth = 0;
    document.addEventListener('dragenter', function (e) {
      if (e.dataTransfer && Array.from(e.dataTransfer.types || []).indexOf('Files') >= 0) {
        dragDepth++;
        el('#drop-overlay').hidden = false;
      }
    });
    document.addEventListener('dragleave', function () {
      dragDepth = Math.max(0, dragDepth - 1);
      if (!dragDepth) el('#drop-overlay').hidden = true;
    });
    document.addEventListener('dragover', function (e) { e.preventDefault(); });
    document.addEventListener('drop', function (e) {
      e.preventDefault();
      dragDepth = 0;
      el('#drop-overlay').hidden = true;
      var files = e.dataTransfer && e.dataTransfer.files;
      if (files && files.length) {
        var opts = currentView === 'editor' && Q.currentDoc() ? { targetDoc: Q.currentDoc() } : {};
        Q.handleIncoming(files, opts);
      }
    });
  }

  /* Móc kiểm thử tự động (chỉ trong trang, không gửi dữ liệu ra ngoài) */
  window.__quet = {
    listDocs: function () { return Q.db.listDocs(); },
    listFolders: function () { return Q.db.listFolders(); },
    version: '1.4.0'
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
