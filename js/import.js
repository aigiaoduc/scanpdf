/* Quét Tài Liệu — nhập ảnh, dán ảnh, nhập PDF/Word/Excel/PowerPoint.
   Ưu tiên tự động: xử lý toàn bộ một lượt, bộ lọc mặc định 'paper' (Giấy trắng),
   trang yếu chỉ gắn dấu ! sửa sau — không mở màn kiểm tra góc chặn luồng. */
(function () {
  'use strict';
  var Q = window.Q;

  function pdfjsReady() {
    if (!window.pdfjsLib) return false;
    try {
      if (pdfjsLib.GlobalWorkerOptions && !pdfjsLib.GlobalWorkerOptions.workerSrc) {
        pdfjsLib.GlobalWorkerOptions.workerSrc = 'lib/pdf.worker.min.js';
      }
    } catch (e) { /* bỏ qua */ }
    return true;
  }
  Q.pdfjsReady = pdfjsReady;

  function newDoc(name, folderId) {
    return {
      id: Q.uid(), name: name || Q.docTitle('Tài liệu'),
      folderId: folderId || null, createdAt: Date.now(), updatedAt: Date.now(),
      pages: [], thumb: ''
    };
  }
  Q.newDoc = newDoc;

  /* Lưu tài liệu (mới hoặc thêm trang) rồi mở trình chỉnh */
  function finishDoc(doc, opts) {
    opts = opts || {};
    return Q.refreshDocThumb(doc).then(function () {
      return Q.persistDoc(doc);
    }).then(function (ok) {
      Q.busy(false);
      if (Q.refreshLibrary) Q.refreshLibrary();
      if (opts.open !== false && Q.openEditor) Q.openEditor(doc.id, opts.openTab || 'edit');
      return doc;
    });
  }
  Q.finishDoc = finishDoc;

  /* ---- Nhập nhiều ảnh: xử lý tuần tự, hiện tiến trình ---- */
  Q.importImageBlobs = function (blobs, opts) {
    opts = opts || {};
    if (!blobs.length) return Promise.resolve(null);
    var doc = opts.targetDoc || newDoc(opts.name, opts.folderId);
    var i = 0, failed = 0, added = 0, addedWeak = 0;
    if (Q.warmAI && Q.aiState !== 'ready') {
      Q.warmAI(function (ratio) {
        if (ratio < 1) Q.busy('Đang tải mô hình AI bắt mép lần đầu… ' + Math.round(ratio * 100) + '%', ratio * 100);
      });
    }
    Q.busy('Đang xử lý ảnh 1/' + blobs.length + '…', 0);
    var chain = Promise.resolve();
    blobs.forEach(function (blob) {
      chain = chain.then(function () {
        i++;
        Q.busy('Đang dò mép và nắn thẳng ảnh ' + i + '/' + blobs.length + '…', (i - 1) / blobs.length * 100);
        return Q.nextFrame().then(function () {
          var item = blob && blob.blob ? blob : { blob: blob, corners: null };
          return Q.pageFromImageBlob(item.blob, {
            filter: opts.filter || 'paper', corners: item.corners || undefined,
            cornerSource: item.cornerSource || undefined
          });
        }).then(function (page) {
          doc.pages.push(page);
          added++;
          if (page.needsCrop) addedWeak++;
        }).catch(function () { failed++; });
      });
    });
    return chain.then(function () {
      if (!doc.pages.length) {
        Q.busy(false);
        Q.toast('Không đọc được ảnh nào. Thầy cô thử ảnh khác giúp em nhé.', true);
        return null;
      }
      if (failed) Q.toast('Có ' + failed + ' ảnh không đọc được, em đã bỏ qua.', true);
      /* opts.confirmCrop (luồng cũ) cố tình bỏ qua: không chặn người dùng
         bằng màn kiểm tra 4 góc; trang yếu gắn dấu ! để sửa sau một lượt. */
      if (addedWeak) {
        Q.toast('Đã xong ' + added + ' trang. Có ' + addedWeak +
          ' trang dấu ! chưa dò rõ mép giấy — sửa sau trong mục Cắt góc nhé.');
      }
      return finishDoc(doc, opts);
    });
  };

  /* ---- Dán ảnh từ bộ nhớ tạm ---- */
  Q.pasteFromClipboard = function (opts) {
    if (!navigator.clipboard || !navigator.clipboard.read) {
      Q.toast('Trình duyệt chưa cho đọc bộ nhớ tạm. Thầy cô bấm Ctrl/Cmd + V để dán ảnh nhé.', true);
      return Promise.resolve(null);
    }
    return navigator.clipboard.read().then(function (items) {
      var blobs = [];
      var chain = Promise.resolve();
      items.forEach(function (item) {
        var type = (item.types || []).find(function (t) { return t.indexOf('image/') === 0; });
        if (type) chain = chain.then(function () {
          return item.getType(type).then(function (b) { blobs.push(b); });
        });
      });
      return chain.then(function () { return blobs; });
    }).then(function (blobs) {
      if (!blobs.length) {
        Q.toast('Bộ nhớ tạm chưa có ảnh. Thầy cô sao chép một ảnh rồi dán lại nhé.', true);
        return null;
      }
      return Q.importImageBlobs(blobs, opts);
    }).catch(function () {
      Q.toast('Chưa dán được ảnh. Thầy cô cho phép truy cập bộ nhớ tạm, hoặc bấm Ctrl/Cmd + V nhé.', true);
      return null;
    });
  };

  /* ---- PDF: render trang bằng PDF.js ---- */
  Q.loadPdf = function (arrayBuffer) {
    if (!pdfjsReady()) return Promise.reject(new Error('no-pdfjs'));
    /* PDF.js có thể "nuốt" buffer; luôn truyền bản sao */
    return pdfjsLib.getDocument({ data: new Uint8Array(arrayBuffer.slice(0)) }).promise;
  };
  function renderPdfPage(pdf, pageNum, targetLongEdge) {
    return pdf.getPage(pageNum).then(function (page) {
      var base = page.getViewport({ scale: 1 });
      var scale = (targetLongEdge || 1754) / Math.max(base.width, base.height);
      scale = Q.clamp(scale, 0.2, 4);
      var viewport = page.getViewport({ scale: scale });
      var canvas = Q.mkCanvas(viewport.width, viewport.height);
      var ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      return page.render({ canvasContext: ctx, viewport: viewport }).promise.then(function () {
        return canvas;
      });
    });
  }
  Q.renderPdfPage = renderPdfPage;
  Q.pdfThumbs = function (arrayBuffer, maxPages) {
    return Q.loadPdf(arrayBuffer).then(function (pdf) {
      var total = pdf.numPages;
      var count = maxPages ? Math.min(total, maxPages) : total;
      var thumbs = [];
      var chain = Promise.resolve();
      for (var n = 1; n <= count; n++) {
        (function (pageNum) {
          chain = chain.then(function () {
            return renderPdfPage(pdf, pageNum, 300).then(function (canvas) {
              thumbs[pageNum - 1] = canvas.toDataURL('image/jpeg', 0.72);
            }).catch(function () { thumbs[pageNum - 1] = ''; });
          });
        })(n);
      }
      return chain.then(function () { return { numPages: total, thumbs: thumbs }; });
    });
  };
  /* PDF -> các trang tài liệu. opts: {auto:boolean, pages:[số trang 1-based], onProgress} */
  Q.pdfToPages = function (arrayBuffer, opts) {
    opts = opts || {};
    return Q.loadPdf(arrayBuffer).then(function (pdf) {
      var pageNums = opts.pages && opts.pages.length
        ? opts.pages
        : Array.from({ length: pdf.numPages }, function (_, i) { return i + 1; });
      var pages = [], done = 0;
      var chain = Promise.resolve();
      pageNums.forEach(function (pageNum) {
        chain = chain.then(function () {
          if (opts.onProgress) opts.onProgress(done, pageNums.length);
          return renderPdfPage(pdf, pageNum, 1754).then(function (canvas) {
            return Q.canvasBlob(canvas, 'image/jpeg', 0.9);
          }).then(function (blob) {
            if (opts.auto) return Q.pageFromImageBlob(blob, { filter: 'paper' });
            return Q.pageFromImageBlob(blob, { filter: 'original', noDetect: true });
          }).then(function (page) {
            pages.push(page); done++;
          });
        });
      });
      return chain.then(function () { return pages; });
    });
  };

  function importPdfFile(file, opts) {
    return file.arrayBuffer().then(function (buf) {
      return Q.pdfThumbs(buf, 60).then(function (info) {
        return new Promise(function (resolve) {
          var checks = '';
          for (var n = 1; n <= info.numPages; n++) {
            var thumb = info.thumbs[n - 1];
            checks += '<label class="pt-page pdf-pick" data-page="' + n + '">' +
              (thumb ? '<img src="' + thumb + '" alt="Trang ' + n + '">' : '<div class="doc-thumb ph">' + Q.icon('pdf') + '</div>') +
              '<small>Trang ' + n + '</small>' +
              '<input type="checkbox" class="pdf-pick-check" value="' + n + '" checked data-testid="pdf-pick-' + n + '">' +
              '</label>';
          }
          var m = Q.modal(
            '<h2>Nhập PDF: ' + Q.esc(file.name) + '</h2>' +
            '<p>Tệp có ' + info.numPages + ' trang. Thầy cô chọn cách nhập:</p>' +
            '<div class="mode-grid">' +
            '<button class="mode-card active" data-mode="auto" data-testid="pdf-mode-auto"><strong>Tự động tối ưu trang scan</strong><small>Nhập mọi trang, tự nắn và làm rõ nét như bản scan</small></button>' +
            '<button class="mode-card" data-mode="custom" data-testid="pdf-mode-custom"><strong>Tùy chỉnh từng trang</strong><small>Chỉ nhập các trang được chọn, giữ nguyên hình</small></button>' +
            '</div>' +
            '<div id="pdf-pick-grid" class="pt-pages" hidden>' + checks + '</div>' +
            '<div class="modal-actions"><button class="btn btn-ghost" data-x="no">Hủy</button>' +
            '<button class="btn btn-primary" data-x="yes" data-testid="pdf-import-ok">Nhập PDF</button></div>');
          var mode = 'auto';
          Q.$$('.mode-card', m.box).forEach(function (card) {
            card.onclick = function () {
              mode = card.dataset.mode;
              Q.$$('.mode-card', m.box).forEach(function (c) { c.classList.toggle('active', c === card); });
              Q.$('#pdf-pick-grid', m.box).hidden = mode !== 'custom';
            };
          });
          m.box.querySelector('[data-x="no"]').onclick = function () { m.close(); resolve(null); };
          m.box.querySelector('[data-x="yes"]').onclick = function () {
            var selected = Q.$$('.pdf-pick-check', m.box)
              .filter(function (c) { return c.checked; })
              .map(function (c) { return +c.value; });
            if (mode === 'custom' && !selected.length) {
              Q.toast('Thầy cô chọn ít nhất một trang nhé.', true);
              return;
            }
            m.close();
            Q.busy('Đang nhập PDF…', 0);
            Q.pdfToPages(buf, {
              auto: mode === 'auto',
              pages: mode === 'custom' ? selected : null,
              onProgress: function (done, total) {
                Q.busy('Đang nhập trang ' + (done + 1) + '/' + total + '…', done / total * 100);
              }
            }).then(function (pages) {
              var doc = opts.targetDoc || newDoc(Q.safeName(file.name.replace(/\.pdf$/i, ''), Q.docTitle('Tài liệu PDF')), opts.folderId);
              pages.forEach(function (p) { doc.pages.push(p); });
              return finishDoc(doc, opts);
            }).then(resolve).catch(function (err) {
              Q.busy(false);
              Q.toast(Q.friendlyError(err, 'Không nhập được tệp PDF này. Tệp có thể bị khóa mật khẩu.'), true);
              resolve(null);
            });
          };
        });
      });
    });
  }

  /* ---- Word / Excel / PowerPoint: lấy nội dung chữ thành trang ---- */
  function textDoc(name, text, opts) {
    return Q.pageFromText(text).then(function (pages) {
      var doc = opts.targetDoc || newDoc(name, opts.folderId);
      pages.forEach(function (p) { doc.pages.push(p); });
      return finishDoc(doc, opts);
    });
  }
  function importDocx(file, opts) {
    if (!window.mammoth) return Promise.reject(new Error('no-mammoth'));
    Q.busy('Đang đọc tệp Word…', 30);
    return file.arrayBuffer().then(function (buf) {
      return mammoth.extractRawText({ arrayBuffer: buf });
    }).then(function (res) {
      var text = (res && res.value || '').trim();
      if (!text) throw new Error('empty');
      return textDoc(Q.safeName(file.name.replace(/\.docx$/i, ''), 'Tài liệu Word'), text, opts);
    });
  }
  function importXlsx(file, opts) {
    if (!window.XLSX) return Promise.reject(new Error('no-xlsx'));
    Q.busy('Đang đọc tệp Excel…', 30);
    return file.arrayBuffer().then(function (buf) {
      var wb = XLSX.read(buf, { type: 'array' });
      var parts = [];
      wb.SheetNames.forEach(function (sheetName) {
        var rows = XLSX.utils.sheet_to_json(wb.Sheets[sheetName], { header: 1, defval: '' });
        var lines = rows.map(function (row) {
          return row.map(function (c) { return String(c == null ? '' : c).trim(); })
            .filter(function (c, i, arr) { return c !== '' || i < arr.length - 1; })
            .join('   |   ');
        }).filter(function (l) { return l.replace(/[|\s]/g, ''); });
        parts.push('=== ' + sheetName + ' ===\n' + lines.join('\n'));
      });
      var text = parts.join('\n\n').trim();
      if (!text) throw new Error('empty');
      return textDoc(Q.safeName(file.name.replace(/\.(xlsx|xls)$/i, ''), 'Bảng tính'), text, opts);
    });
  }
  function importPptx(file, opts) {
    if (!window.JSZip) return Promise.reject(new Error('no-jszip'));
    Q.busy('Đang đọc tệp PowerPoint…', 30);
    return file.arrayBuffer().then(function (buf) { return JSZip.loadAsync(buf); }).then(function (zip) {
      var slideNames = Object.keys(zip.files)
        .filter(function (n) { return /^ppt\/slides\/slide\d+\.xml$/.test(n); })
        .sort(function (a, b) {
          return (+a.match(/slide(\d+)/)[1]) - (+b.match(/slide(\d+)/)[1]);
        });
      if (!slideNames.length) throw new Error('empty');
      var texts = [];
      var chain = Promise.resolve();
      slideNames.forEach(function (name, idx) {
        chain = chain.then(function () {
          return zip.file(name).async('string').then(function (xml) {
            var doc = new DOMParser().parseFromString(xml, 'application/xml');
            var paras = [];
            var pNodes = doc.getElementsByTagName('a:p');
            for (var i = 0; i < pNodes.length; i++) {
              var tNodes = pNodes[i].getElementsByTagName('a:t');
              var line = '';
              for (var j = 0; j < tNodes.length; j++) line += tNodes[j].textContent;
              if (line.trim()) paras.push(line.trim());
            }
            texts.push('=== Trang trình chiếu ' + (idx + 1) + ' ===\n' + paras.join('\n'));
          });
        });
      });
      return chain.then(function () {
        var text = texts.join('\n\n').trim();
        if (!text) throw new Error('empty');
        return textDoc(Q.safeName(file.name.replace(/\.pptx$/i, ''), 'Bài trình chiếu'), text, opts);
      });
    });
  }

  var OFFICE_NOTE = 'Lưu ý: Word, Excel, PowerPoint chỉ lấy nội dung chữ thành trang, không giữ nguyên bố cục gốc.';
  Q.importFile = function (file, opts) {
    opts = opts || {};
    var name = (file.name || '').toLowerCase();
    var run;
    if (/\.pdf$/.test(name) || file.type === 'application/pdf') run = importPdfFile(file, opts);
    else if (/\.docx$/.test(name)) { Q.toast(OFFICE_NOTE); run = importDocx(file, opts); }
    else if (/\.(xlsx|xls)$/.test(name)) { Q.toast(OFFICE_NOTE); run = importXlsx(file, opts); }
    else if (/\.pptx$/.test(name)) { Q.toast(OFFICE_NOTE); run = importPptx(file, opts); }
    else if ((file.type || '').indexOf('image/') === 0) run = Q.importImageBlobs([file], opts);
    else {
      Q.toast('Định dạng này chưa hỗ trợ. Thầy cô dùng ảnh, PDF, Word, Excel hoặc PowerPoint nhé.', true);
      return Promise.resolve(null);
    }
    return run.catch(function (err) {
      Q.busy(false);
      var msg = err && err.message === 'empty'
        ? 'Tệp không có nội dung chữ để nhập.'
        : Q.friendlyError(err, 'Không nhập được tệp này. Thầy cô kiểm tra lại tệp nhé.');
      Q.toast(msg, true);
      return null;
    });
  };

  /* Nhận một loạt tệp (chọn tệp / kéo thả): ảnh gộp một tài liệu, tệp khác nhập lần lượt */
  Q.handleIncoming = function (files, opts) {
    opts = opts || {};
    var list = Array.prototype.slice.call(files || []);
    if (!list.length) return Promise.resolve(null);
    var images = list.filter(function (f) { return (f.type || '').indexOf('image/') === 0; });
    var others = list.filter(function (f) { return (f.type || '').indexOf('image/') !== 0; });
    var chain = Promise.resolve(null);
    if (images.length) {
      chain = chain.then(function () {
        return Q.importImageBlobs(images, Object.assign({}, opts, {
          open: others.length ? false : opts.open
        }));
      });
    }
    others.forEach(function (file, idx) {
      chain = chain.then(function () {
        return Q.importFile(file, Object.assign({}, opts, {
          open: idx === others.length - 1 ? opts.open : false
        }));
      });
    });
    return chain;
  };
})();
