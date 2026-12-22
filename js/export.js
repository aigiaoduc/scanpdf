/* Quét Tài Liệu — xuất PDF từ ảnh trang đã chỉnh */
(function () {
  'use strict';
  var Q = window.Q;
  var MM_PT = 72 / 25.4;

  /* Khổ trang xuất (điểm pt) theo lựa chọn; giữ tỷ lệ ảnh khi 'keep' */
  Q.pageSizePt = function (paper, imgW, imgH) {
    paper = paper || { type: 'keep' };
    var landscape = imgW > imgH;
    var size;
    if (paper.type === 'a4') size = { w: 210 * MM_PT, h: 297 * MM_PT };
    else if (paper.type === 'letter') size = { w: 216 * MM_PT, h: 279 * MM_PT };
    else if (paper.type === 'custom') size = { w: (paper.wMm || 210) * MM_PT, h: (paper.hMm || 297) * MM_PT };
    else {
      /* Giữ tỷ lệ: cạnh dài chuẩn A4 */
      var longPt = 297 * MM_PT, ratio = imgW / Math.max(1, imgH);
      size = ratio >= 1 ? { w: longPt, h: longPt / ratio } : { w: longPt * ratio, h: longPt };
      return size;
    }
    if (landscape && size.w < size.h) size = { w: size.h, h: size.w };
    if (!landscape && size.w > size.h) size = { w: size.h, h: size.w };
    return size;
  };
  function resolvePaper(exportPaper, page) {
    if (!exportPaper || exportPaper.type === 'page') return page.paper || { type: 'keep' };
    return exportPaper;
  }

  /* Xuất PDF. opts: {paper, onProgress(text,pct)} -> {blob} */
  Q.exportPdf = function (doc, opts) {
    opts = opts || {};
    if (!window.PDFLib) return Promise.reject(new Error('no-pdf-lib'));
    return PDFLib.PDFDocument.create().then(function (pdf) {
      pdf.setTitle(doc.name || 'Quét Tài Liệu');
      pdf.setCreator('Quét Tài Liệu — Thầy Trần Hồng Quân · aigiaoduc.io.vn');
      var chain = Promise.resolve();
      doc.pages.forEach(function (page, idx) {
        chain = chain.then(function () {
          if (opts.onProgress) opts.onProgress('Đang dựng trang ' + (idx + 1) + '/' + doc.pages.length + '…', idx / doc.pages.length * 100);
          var blob = page.processedBlob || page.warpedBlob || page.originalBlob;
          return blob.arrayBuffer().then(function (bytes) {
            return pdf.embedJpg(bytes).then(function (img) {
              var paper = resolvePaper(opts.paper, page);
              var size = Q.pageSizePt(paper, img.width, img.height);
              var pdfPage = pdf.addPage([size.w, size.h]);
              var scale = Math.min(size.w / img.width, size.h / img.height);
              var dw = img.width * scale, dh = img.height * scale;
              var dx = (size.w - dw) / 2, dy = (size.h - dh) / 2;
              pdfPage.drawRectangle({ x: 0, y: 0, width: size.w, height: size.h, color: PDFLib.rgb(1, 1, 1) });
              pdfPage.drawImage(img, { x: dx, y: dy, width: dw, height: dh });
            });
          });
        });
      });
      return chain.then(function () {
        if (opts.onProgress) opts.onProgress('Đang đóng gói tệp PDF…', 96);
        return pdf.save();
      }).then(function (bytes) {
        return { blob: new Blob([bytes], { type: 'application/pdf' }) };
      });
    });
  };
})();
