/* Quét Tài Liệu — trình chỉnh một khung hình kiểu CapCut: thanh công cụ dưới,
   bấm mục nào panel mục đó hiện ngay trên thanh công cụ, ảnh luôn nhìn thấy */
(function () {
  'use strict';
  var Q = window.Q;
  var doc = null, pageIdx = 0, tool = null; /* panel đang mở: pages|crop|filter|rotate|paper|export|null */
  var exportPaper = { type: 'page', wMm: 210, hMm: 297 };
  var stageUrl = null, thumbUrls = [], previewCache = {};
  var saveChain = Promise.resolve();

  function el(id) { return Q.$(id); }
  function page() { return doc && doc.pages[pageIdx]; }

  Q.currentDoc = function () { return doc; };

  Q.openEditor = function (docId, openTab) {
    return Q.db.getDoc(docId).then(function (found) {
      if (!found) { Q.toast('Không tìm thấy tài liệu này.', true); return; }
      doc = found;
      pageIdx = 0;
      el('#ed-name').value = doc.name || '';
      Q.pendingCropConfirm = false; /* không chặn luồng bằng màn kiểm tra góc nữa */
      Q.showView('editor');
      setTab(openTab || 'edit');
      renderAll();
    }).catch(function (err) {
      Q.toast(Q.friendlyError(err, 'Không mở được tài liệu.'), true);
    });
  };
  /* Mở thẳng từ đối tượng đã có trong bộ nhớ (sau khi nhập) */
  Q.openEditorDoc = function (d, openTab) {
    doc = d; pageIdx = 0;
    el('#ed-name').value = doc.name || '';
    Q.pendingCropConfirm = false;
    Q.showView('editor');
    setTab(openTab || 'edit');
    renderAll();
  }

  function save() {
    if (!doc) return Promise.resolve();
    var target = doc;
    saveChain = saveChain.then(function () {
      return Q.refreshDocThumb(target).then(function () {
        return Q.persistDoc(target);
      }).then(function () { if (Q.refreshLibrary) Q.refreshLibrary(); });
    }).catch(function () { /* lỗi đã báo qua toast trong persistDoc */ });
    return saveChain;
  }
  Q.saveCurrentDoc = save;

  var TOOLS = ['pages', 'crop', 'filter', 'rotate', 'paper', 'export'];
  function panelEl(name) { return el(name === 'export' ? '#panel-export' : '#edpanel-' + name); }
  /* Mở một panel ngay trên thanh công cụ; bấm lại mục đang mở thì thu panel
     cho ảnh to ra. Ảnh chính luôn nằm trong cùng khung hình, trang không cuộn. */
  function setTool(name) {
    tool = TOOLS.indexOf(name) >= 0 ? name : null;
    var view = el('#view-editor');
    view.classList.toggle('tool-open', !!tool);
    view.dataset.tool = tool || '';
    TOOLS.forEach(function (t) {
      var panel = panelEl(t);
      if (panel) { panel.hidden = t !== tool; panel.classList.toggle('active', t === tool); }
    });
    Q.$$('#view-editor .ed-tool').forEach(function (b) {
      var on = b.dataset.tool === tool;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    if (tool === 'filter') scrollFilterActive();
  }
  function toggleTool(name) { setTool(tool === name ? null : name); }
  /* Tương thích lời gọi cũ: 'export' mở panel Xuất, 'edit'/khác đóng panel
     (ảnh to nhất); tên panel mới truyền thẳng. */
  function setTab(name) { setTool(TOOLS.indexOf(name) >= 0 ? name : null); }
  function scrollFilterActive() {
    var grid = el('#filter-grid');
    var active = grid && grid.querySelector('.filter-item.active');
    if (!grid || !active) return;
    grid.scrollLeft = Math.max(0, active.offsetLeft - grid.clientWidth / 2 + active.clientWidth / 2);
  }

  /* ================= Hiển thị ================= */
  function renderAll() {
    renderStage();
    renderThumbs();
    renderEditPanel();
  }
  function renderStage() {
    var p = page();
    el('#ed-page-label').textContent = doc && doc.pages.length
      ? 'Trang ' + (pageIdx + 1) + '/' + doc.pages.length : 'Chưa có trang';
    var img = el('#ed-img');
    if (!p) { img.removeAttribute('src'); return; }
    var banner = el('#crop-banner');
    if (banner) banner.hidden = !p.needsCrop;
    var pill = el('#crop-pill');
    if (pill) pill.hidden = !p.needsCrop;
    var weak = doc ? doc.pages.filter(function (pg) { return pg.needsCrop; }).length : 0;
    var badge = el('#edtool-crop-badge');
    if (badge) { badge.hidden = !weak; badge.textContent = weak > 1 ? String(weak) : '!'; }
    var fixWeak = el('#pages-fix-weak');
    if (fixWeak) {
      fixWeak.hidden = !weak;
      var lbl = el('#pages-fix-weak-label');
      if (lbl) lbl.textContent = 'Sửa ' + weak + ' trang !';
    }
    var blob = p.processedBlob || p.warpedBlob || p.originalBlob;
    if (stageUrl) URL.revokeObjectURL(stageUrl);
    stageUrl = URL.createObjectURL(blob);
    img.src = stageUrl;
  }
  function renderThumbs() {
    thumbUrls.forEach(function (u) { URL.revokeObjectURL(u); });
    thumbUrls = [];
    var strip = el('#thumb-strip');
    strip.innerHTML = '';
    (doc ? doc.pages : []).forEach(function (p, i) {
      var item = document.createElement('button');
      item.className = 'thumb-item' + (i === pageIdx ? ' active' : '');
      item.dataset.testid = 'thumb-page-' + (i + 1);
      var url = URL.createObjectURL(p.processedBlob || p.warpedBlob || p.originalBlob);
      thumbUrls.push(url);
      item.innerHTML = '<img src="' + url + '" alt="Trang ' + (i + 1) + '">' +
        (p.needsCrop ? '<span class="thumb-warn" title="Chưa dò rõ mép giấy">!</span>' : '') +
        '<small>' + (i + 1) + '</small>';
      item.onclick = function () { pageIdx = i; renderAll(); };
      strip.appendChild(item);
    });
    var add = document.createElement('button');
    add.className = 'thumb-add';
    add.dataset.testid = 'thumb-add';
    add.title = 'Thêm trang';
    add.innerHTML = Q.icon('plus');
    add.onclick = addPageMenu;
    strip.appendChild(add);
    var activeThumb = strip.querySelector('.thumb-item.active');
    if (activeThumb) {
      strip.scrollLeft = Math.max(0,
        activeThumb.offsetLeft - strip.clientWidth / 2 + activeThumb.clientWidth / 2);
    }
    el('#page-up').disabled = pageIdx <= 0;
    el('#page-down').disabled = !doc || pageIdx >= doc.pages.length - 1;
    el('#page-del').disabled = !doc || doc.pages.length <= 1;
  }

  function renderEditPanel() {
    var p = page();
    if (!p) return;
    Q.$$('#intensity-seg .seg-btn').forEach(function (b) {
      b.classList.toggle('active', b.dataset.intensity === p.intensity);
    });
    Q.$$('#paper-seg .seg-btn').forEach(function (b) {
      b.classList.toggle('active', b.dataset.paper === (p.paper && p.paper.type));
    });
    el('#paper-custom').hidden = !(p.paper && p.paper.type === 'custom');
    if (p.paper) {
      el('#paper-w').value = p.paper.wMm || 210;
      el('#paper-h').value = p.paper.hMm || 297;
    }
    var rs = el('#rotate-state');
    if (rs) {
      var deg = ((p.rotation || 0) % 360 + 360) % 360;
      rs.textContent = deg ? 'Trang đang xoay ' + deg + '° so với ảnh gốc.' : 'Trang đang thẳng.';
    }
    renderFilterGrid(p);
  }
  function renderFilterGrid(p) {
    var grid = el('#filter-grid');
    var keepScroll = grid.scrollLeft;
    grid.innerHTML = Q.FILTERS.map(function (f) {
      return '<button class="filter-item' + (f.id === p.filter ? ' active' : '') + '" data-filter="' + f.id +
        '" data-testid="filter-' + f.id + '"><img alt="' + f.label + '"><span>' + f.label + '</span></button>';
    }).join('');
    Q.$$('.filter-item', grid).forEach(function (btn) {
      btn.onclick = function () { setFilter(btn.dataset.filter, false); };
    });
    grid.scrollLeft = keepScroll;
    /* Ảnh xem trước thật: render từng bộ màu trên bản thu nhỏ của trang */
    var key = p.id + ':' + (p.warpedBlob ? p.warpedBlob.size : 0) + ':' + p.rotation;
    var apply = function (previews) {
      Q.$$('.filter-item', grid).forEach(function (btn) {
        var img = btn.querySelector('img');
        if (previews[btn.dataset.filter]) img.src = previews[btn.dataset.filter];
      });
    };
    if (previewCache[key]) { apply(previewCache[key]); return; }
    Q.loadImage(p.warpedBlob || p.originalBlob).then(function (img) {
      var k = Math.min(1, 240 / img.naturalWidth);
      var base = Q.mkCanvas(img.naturalWidth * k, img.naturalHeight * k);
      base.getContext('2d').drawImage(img, 0, 0, base.width, base.height);
      Q.releaseImage(img);
      var rotated = Q.rotateCanvas(base, p.rotation);
      var previews = {};
      Q.FILTERS.forEach(function (f) {
        previews[f.id] = Q.filterCanvas(rotated, f.id, p.intensity).toDataURL('image/jpeg', 0.72);
      });
      previewCache = {}; previewCache[key] = previews;
      if (page() === p) apply(previews);
    }).catch(function () {});
  }
  function setFilter(filterId, allPages) {
    var targets = allPages ? doc.pages : [page()];
    if (allPages) Q.busy('Đang áp dụng bộ lọc cho ' + targets.length + ' trang…', 40);
    var chain = Promise.resolve();
    targets.forEach(function (p) {
      chain = chain.then(function () {
        p.filter = filterId;
        return Q.renderPage(p);
      });
    });
    return chain.then(function () {
      if (allPages) Q.busy(false);
      renderAll();
      return save();
    }).catch(function (err) {
      Q.busy(false);
      Q.toast(Q.friendlyError(err, 'Chưa áp dụng được bộ lọc.'), true);
    });
  }

  /* ================= Cắt 4 góc ================= */
  function openCrop(isConfirm) {
    var p = page();
    if (!p || !p.originalBlob) return;
    var url = URL.createObjectURL(p.originalBlob);
    var corners = (p.corners || Q.fullCorners()).map(function (c) { return { x: c.x, y: c.y }; });
    var weak = p.needsCrop;
    var m = Q.modal('<h2>' + (isConfirm ? 'Kiểm tra 4 góc giấy' : 'Cắt 4 góc') + '</h2><p>' +
      (weak ? 'Em chưa dò rõ mép giấy ở trang này. Thầy cô kéo 4 chấm tròn tới đúng góc giấy giúp em nhé.'
            : 'Kéo 4 chấm tròn tới đúng góc giấy nếu cần chỉnh lại, hoặc bấm Áp dụng để nắn thẳng.') + '</p>' +
      '<div class="crop-wrap" data-testid="crop-wrap"><img src="' + url + '" alt="Ảnh gốc">' +
      '<svg class="crop-svg" preserveAspectRatio="none"><polygon points=""/></svg>' +
      '<div class="crop-loupe" data-testid="crop-loupe" hidden></div></div>' +
      '<p class="crop-warn" data-testid="crop-warn" hidden>4 góc đang lệch nhiều, nắn ra sẽ méo. Thầy cô kéo lại cho gần vuông nhé.</p>' +
      '<div class="modal-actions wrap"><button class="btn btn-ghost" data-x="detect" data-testid="crop-detect">Tìm mép</button>' +
      '<button class="btn btn-ghost" data-x="full" data-testid="crop-full">Dùng toàn bộ ảnh</button>' +
      '<button class="btn btn-ghost" data-x="no">Hủy</button>' +
      '<button class="btn btn-primary" data-x="yes" data-testid="crop-apply">Áp dụng</button></div>',
      { onClose: function () { URL.revokeObjectURL(url); } });
    var wrap = m.box.querySelector('.crop-wrap');
    var img = wrap.querySelector('img');
    var poly = wrap.querySelector('polygon');
    var dots = corners.map(function (_, i) {
      var d = document.createElement('div');
      d.className = 'crop-dot';
      d.dataset.testid = 'crop-dot-' + i;
      wrap.appendChild(d);
      return d;
    });
    var loupe = wrap.querySelector('.crop-loupe');
    var warn = m.box.querySelector('[data-testid="crop-warn"]');
    function draw() {
      if (warn) warn.hidden = Q.quadLooksValid(corners);
      var w = wrap.clientWidth, h = wrap.clientHeight;
      poly.setAttribute('viewBox', '0 0 ' + w + ' ' + h);
      poly.setAttribute('points', corners.map(function (c) {
        return (c.x * w).toFixed(1) + ',' + (c.y * h).toFixed(1);
      }).join(' '));
      dots.forEach(function (d, i) {
        d.style.left = corners[i].x * w + 'px';
        d.style.top = corners[i].y * h + 'px';
      });
    }
    img.onload = draw;
    setTimeout(draw, 60);
    window.addEventListener('resize', draw);
    dots.forEach(function (dot, i) {
      dot.addEventListener('pointerdown', function (e) {
        e.preventDefault();
        dot.setPointerCapture(e.pointerId);
        var move = function (ev) {
          var rect = wrap.getBoundingClientRect();
          corners[i].x = Q.clamp((ev.clientX - rect.left) / rect.width, 0, 1);
          corners[i].y = Q.clamp((ev.clientY - rect.top) / rect.height, 0, 1);
          draw();
          /* Kính lúp phóng to quanh chấm đang kéo */
          if (loupe) {
            var zoom = 2.4, lw = 118;
            loupe.hidden = false;
            loupe.style.backgroundImage = 'url("' + url + '")';
            loupe.style.backgroundSize = (rect.width * zoom) + 'px ' + (rect.height * zoom) + 'px';
            loupe.style.backgroundPosition =
              (-(corners[i].x * rect.width * zoom - lw / 2)) + 'px ' +
              (-(corners[i].y * rect.height * zoom - lw / 2)) + 'px';
            loupe.style.left = Q.clamp(corners[i].x * rect.width - lw / 2, 0, Math.max(0, rect.width - lw)) + 'px';
            loupe.style.top = (corners[i].y * rect.height > lw + 30
              ? corners[i].y * rect.height - lw - 26
              : corners[i].y * rect.height + 30) + 'px';
          }
        };
        var up = function () {
          if (loupe) loupe.hidden = true;
          dot.removeEventListener('pointermove', move);
          dot.removeEventListener('pointerup', up);
        };
        dot.addEventListener('pointermove', move);
        dot.addEventListener('pointerup', up);
      });
    });
    m.box.querySelector('[data-x="detect"]').onclick = function () {
      Q.loadImage(p.originalBlob).then(function (im) {
        var detectP = Q.detectFinal
          ? Q.detectFinal(im, im.naturalWidth, im.naturalHeight)
          : Promise.resolve(null);
        return detectP.then(function (found) {
          Q.releaseImage(im);
          if (found && found.corners) { corners = found.corners; draw(); Q.toast('Đã tìm thấy mép giấy.'); }
          else Q.toast('Chưa dò rõ mép giấy, thầy cô kéo chấm thủ công giúp em nhé.', true);
        });
      });
    };
    m.box.querySelector('[data-x="full"]').onclick = function () {
      corners = Q.fullCorners(); draw();
    };
    m.box.querySelector('[data-x="no"]').onclick = function () {
      window.removeEventListener('resize', draw);
      m.close();
    };
    m.box.querySelector('[data-x="yes"]').onclick = function () {
      window.removeEventListener('resize', draw);
      p.corners = Q.orderCorners(corners);
      p.needsCrop = false;
      m.close();
      Q.busy('Đang nắn thẳng trang…', 50);
      Q.rewarpPage(p).then(function () {
        Q.busy(false);
        previewCache = {};
        renderAll();
        return save();
      }).then(function () { Q.toast('Đã nắn lại trang theo 4 góc mới.'); })
        .catch(function (err) {
          Q.busy(false);
          Q.toast(Q.friendlyError(err, 'Chưa nắn được trang.'), true);
        });
    };
  }

  /* Áp dụng 4 góc mới rồi nắn lại trang (dùng cho tìm mép lại / toàn bộ ảnh) */
  function applyCorners(p, corners, msg) {
    p.corners = Q.orderCorners(corners);
    p.needsCrop = false;
    Q.busy('Đang nắn thẳng trang…', 50);
    return Q.rewarpPage(p).then(function () {
      Q.busy(false);
      previewCache = {};
      renderAll();
      return save();
    }).then(function () { if (msg) Q.toast(msg); })
      .catch(function (err) {
        Q.busy(false);
        Q.toast(Q.friendlyError(err, 'Chưa nắn được trang.'), true);
      });
  }
  function redetectPage() {
    var p = page();
    if (!p || !p.originalBlob) return;
    Q.busy('Đang tìm lại mép giấy…', 40);
    Q.loadImage(p.originalBlob).then(function (im) {
      var detectP = Q.detectFinal
        ? Q.detectFinal(im, im.naturalWidth, im.naturalHeight)
        : Promise.resolve(null);
      return detectP.then(function (found) {
      var corners = found && found.corners ? found.corners : null;
      Q.releaseImage(im);
      Q.busy(false);
      if (corners && Q.quadLooksValid(corners)) {
        applyCorners(p, corners, 'Đã tìm thấy mép giấy và nắn lại trang.');
      } else {
        Q.toast('Em vẫn chưa dò rõ mép trang này. Thầy cô bấm Kéo 4 góc giúp em nhé.', true);
      }
      });
    }).catch(function () {
      Q.busy(false);
      Q.toast('Chưa tìm lại được mép giấy, thầy cô kéo 4 góc giúp em nhé.', true);
    });
  }
  function rotatePage(dir) {
    var p = page();
    if (!p) return;
    p.rotation = (((p.rotation || 0) + dir * 90) % 360 + 360) % 360;
    previewCache = {};
    Q.renderPage(p).then(function () { renderAll(); return save(); });
  }

  /* ================= Thêm trang / thao tác trang ================= */
  function addPageMenu() {
    return Q.menu('Thêm trang', [
      { icon: 'camera', label: 'Chụp bằng camera', value: 'camera', testid: 'add-page-camera' },
      { icon: 'image', label: 'Nhập ảnh', value: 'image', testid: 'add-page-image' },
      { icon: 'clipboard', label: 'Dán ảnh', value: 'paste', testid: 'add-page-paste' },
      { icon: 'file', label: 'Nhập tập tin', value: 'file', testid: 'add-page-file' }
    ]).then(function (choice) {
      if (!choice) return;
      if (choice === 'camera') Q.openCamera({ targetDoc: doc });
      else if (choice === 'image') Q.pickImages({ targetDoc: doc });
      else if (choice === 'paste') Q.pasteFromClipboard({ targetDoc: doc });
      else if (choice === 'file') Q.pickFiles({ targetDoc: doc });
    });
  }
  Q.addPageMenu = addPageMenu;

  function movePage(dir) {
    var j = pageIdx + dir;
    if (!doc || j < 0 || j >= doc.pages.length) return;
    var tmp = doc.pages[pageIdx];
    doc.pages[pageIdx] = doc.pages[j];
    doc.pages[j] = tmp;
    pageIdx = j;
    renderAll();
    save();
  }

  /* ================= Xuất tệp ================= */
  function exportProgress(show, text, pct) {
    el('#export-progress-wrap').hidden = !show;
    if (show) {
      el('#export-progress').style.width = Q.clamp(pct || 0, 0, 100) + '%';
      el('#export-progress-text').textContent = text + (pct != null ? ' ' + Math.round(pct) + '%' : '');
    }
  }
  function currentExportPaper() {
    if (exportPaper.type === 'custom') {
      exportPaper.wMm = Q.clamp(+el('#epaper-w').value || 210, 30, 1000);
      exportPaper.hMm = Q.clamp(+el('#epaper-h').value || 297, 30, 1000);
    }
    return exportPaper;
  }
  function doExport() {
    if (!doc) return;
    var base = Q.safeName(doc.name, 'tai-lieu');
    exportProgress(true, 'Đang chuẩn bị…', 2);
    Q.exportPdf(doc, {
      paper: currentExportPaper(),
      onProgress: function (text, pct) { exportProgress(true, text, pct); }
    }).then(function (res) {
      exportProgress(false);
      Q.readyBox(res.blob, base + '.pdf', doc.pages.length + ' trang');
    }).catch(function (err) {
      exportProgress(false);
      Q.toast(Q.friendlyError(err, 'Chưa xuất được tệp. Thầy cô thử lại giúp em nhé.'), true);
    });
  }
  Q.exportCurrent = doExport;

  /* ================= Khởi tạo sự kiện ================= */
  Q.initEditor = function () {
    el('#ed-back').onclick = function () {
      save().then(function () { Q.showView('docs'); if (Q.refreshLibrary) Q.refreshLibrary(); });
    };
    el('#ed-name').addEventListener('change', function () {
      if (!doc) return;
      doc.name = this.value.trim() || doc.name;
      this.value = doc.name;
      save();
    });
    el('#ed-move').onclick = function () {
      if (doc && Q.moveDocMenu) Q.moveDocMenu(doc).then(function () { save(); });
    };
    el('#ed-quick-pdf').onclick = function () {
      if (!doc) return;
      Q.busy('Đang tạo PDF…', 30);
      Q.exportPdf(doc, { paper: { type: 'page' } }).then(function (res) {
        Q.busy(false);
        Q.readyBox(res.blob, Q.safeName(doc.name, 'tai-lieu') + '.pdf', doc.pages.length + ' trang');
      }).catch(function (err) {
        Q.busy(false);
        Q.toast(Q.friendlyError(err, 'Chưa tạo được PDF.'), true);
      });
    };
    /* Thanh công cụ dưới: bấm mục nào panel mục đó hiện, bấm lại để thu */
    Q.$$('#view-editor .ed-tool').forEach(function (b) {
      b.onclick = function () { toggleTool(b.dataset.tool); };
    });
    el('#crop-pill').onclick = function () { setTool('crop'); };
    el('#pages-fix-weak').onclick = function () {
      if (!doc) return;
      var i = doc.pages.findIndex(function (pg) { return pg.needsCrop; });
      if (i < 0) return;
      pageIdx = i;
      renderAll();
      setTool('crop');
    };
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && tool && el('#view-editor').classList.contains('active')) setTool(null);
    });
    /* Vuốt trái/phải trên ảnh để chuyển trang khi rà soát hàng loạt */
    var swipeX = null, swipeY = null;
    var stageWrap = el('#stage-wrap');
    stageWrap.addEventListener('touchstart', function (e) {
      var t = e.changedTouches[0];
      swipeX = t.clientX; swipeY = t.clientY;
    }, { passive: true });
    stageWrap.addEventListener('touchend', function (e) {
      if (swipeX == null || !doc) return;
      var t = e.changedTouches[0];
      var dx = t.clientX - swipeX, dy = t.clientY - swipeY;
      swipeX = swipeY = null;
      if (Math.abs(dx) < 56 || Math.abs(dy) > 48) return;
      var next = pageIdx + (dx < 0 ? 1 : -1);
      if (next < 0 || next >= doc.pages.length) return;
      pageIdx = next;
      renderAll();
    }, { passive: true });
    /* So với ảnh gốc: giữ để xem, thả ra quay lại */
    var compareBtn = el('#ed-compare');
    var origUrl = null;
    var showOrig = function () {
      var p = page();
      if (!p || !p.originalBlob) return;
      if (origUrl) URL.revokeObjectURL(origUrl);
      origUrl = URL.createObjectURL(p.originalBlob);
      el('#ed-img').src = origUrl;
      compareBtn.classList.add('active');
    };
    var showProcessed = function () {
      renderStage();
      compareBtn.classList.remove('active');
    };
    compareBtn.addEventListener('pointerdown', showOrig);
    compareBtn.addEventListener('pointerup', showProcessed);
    compareBtn.addEventListener('pointercancel', showProcessed);
    compareBtn.addEventListener('pointerleave', function () {
      if (compareBtn.classList.contains('active')) showProcessed();
    });
    compareBtn.addEventListener('click', function (e) { e.preventDefault(); });
    el('#ed-zoom').onclick = function () {
      var p = page();
      if (!p) return;
      var url = URL.createObjectURL(p.processedBlob || p.warpedBlob);
      var zoomed = false;
      var m = Q.modal('<h2>Trang ' + (pageIdx + 1) + '</h2>' +
        '<div class="zoom-wrap"><img src="' + url + '" alt="Trang phóng to" data-testid="zoom-img"></div>' +
        '<p class="hint">Bấm vào ảnh để phóng to/thu nhỏ, kéo để xem các phần.</p>' +
        '<div class="modal-actions"><button class="btn btn-primary" data-x="close">Đóng</button></div>',
        { onClose: function () { URL.revokeObjectURL(url); } });
      var img = m.box.querySelector('img');
      img.onclick = function () {
        zoomed = !zoomed;
        img.style.width = zoomed ? '220%' : '100%';
      };
      m.box.querySelector('[data-x="close"]').onclick = m.close;
    };
    el('#page-up').onclick = function () { movePage(-1); };
    el('#page-down').onclick = function () { movePage(1); };
    el('#page-del').onclick = function () {
      if (!doc || doc.pages.length <= 1) return;
      Q.confirm('Xóa trang ' + (pageIdx + 1) + '?', 'Trang này sẽ bị xóa khỏi tài liệu.', 'Xóa trang', true)
        .then(function (ok) {
          if (!ok) return;
          doc.pages.splice(pageIdx, 1);
          pageIdx = Math.min(pageIdx, doc.pages.length - 1);
          renderAll();
          save();
          Q.toast('Đã xóa trang.');
        });
    };
    /* Chỉnh trang */
    el('#btn-crop').onclick = function () { openCrop(false); };
    var cb = el('#crop-banner-btn'); if (cb) cb.onclick = function () { openCrop(false); };
    el('#btn-redetect').onclick = redetectPage;
    el('#btn-fullframe').onclick = function () {
      var p = page();
      if (p) applyCorners(p, Q.fullCorners(), 'Đã dùng toàn bộ ảnh cho trang này.');
    };
    Q.$$('#intensity-seg .seg-btn').forEach(function (b) {
      b.onclick = function () {
        var p = page();
        if (!p) return;
        p.intensity = b.dataset.intensity;
        previewCache = {};
        Q.renderPage(p).then(function () { renderAll(); return save(); });
      };
    });
    el('#filter-all').onclick = function () {
      var p = page();
      if (p) setFilter(p.filter, true).then(function () { Q.toast('Đã áp dụng bộ lọc cho tất cả trang.'); });
    };
    Q.$$('#paper-seg .seg-btn').forEach(function (b) {
      b.onclick = function () {
        var p = page();
        if (!p) return;
        p.paper = p.paper || { wMm: 210, hMm: 297 };
        p.paper.type = b.dataset.paper;
        renderEditPanel();
        save();
      };
    });
    el('#paper-apply').onclick = function () {
      var p = page();
      if (!p) return;
      p.paper = {
        type: 'custom',
        wMm: Q.clamp(+el('#paper-w').value || 210, 30, 1000),
        hMm: Q.clamp(+el('#paper-h').value || 297, 30, 1000)
      };
      save();
      Q.toast('Đã đặt khổ giấy ' + p.paper.wMm + ' × ' + p.paper.hMm + ' mm cho trang này.');
    };
    el('#paper-all').onclick = function () {
      var p = page();
      if (!p || !doc) return;
      var paper = p.paper || { type: 'a4', wMm: 210, hMm: 297 };
      doc.pages.forEach(function (pg) {
        pg.paper = { type: paper.type, wMm: paper.wMm, hMm: paper.hMm };
      });
      save();
      Q.toast('Đã áp dụng khổ giấy cho tất cả ' + doc.pages.length + ' trang.');
    };
    el('#btn-rotate').onclick = function () { rotatePage(1); };
    el('#btn-rotate-left').onclick = function () { rotatePage(-1); };
    /* Xuất tệp */
    Q.$$('#export-paper-seg .seg-btn').forEach(function (b) {
      b.onclick = function () {
        exportPaper.type = b.dataset.epaper;
        Q.$$('#export-paper-seg .seg-btn').forEach(function (x) {
          x.classList.toggle('active', x === b);
        });
        el('#export-paper-custom').hidden = exportPaper.type !== 'custom';
      };
    });
    el('#btn-export-pdf').onclick = function () { doExport(); };
    /* Panel Trang */
    el('#edbar-add').onclick = addPageMenu;
    el('#edbar-paste').onclick = function () { Q.pasteFromClipboard({ targetDoc: doc }); };
  };
})();
