/* Quét Tài Liệu — xử lý ảnh: dò mép giấy, nắn phối cảnh, bộ màu, xoay trang
   Kiến trúc trang: originalBlob (gốc) + corners (0..1) -> warpedBlob (đã nắn, chưa lọc)
   + filter/intensity/rotation -> processedBlob (hiển thị/xuất). Xoay luôn render lại
   từ warpedBlob nên xoay 4 lần về đúng hướng ban đầu, không tích lũy méo. */
(function () {
  'use strict';
  var Q = window.Q;
  var MAX_EDGE = 2000;

  Q.FILTERS = [
    { id: 'original', label: 'Gốc' },
    { id: 'brighten', label: 'Làm sáng' },
    { id: 'vivid', label: 'Màu đậm' },
    { id: 'scan', label: 'Scan rõ nét' },
    { id: 'soft', label: 'Màu dịu' },
    { id: 'bw', label: 'Đen trắng' },
    { id: 'ink', label: 'Nét mực' },
    { id: 'gray', label: 'Thang xám' },
    { id: 'invert', label: 'Âm bản' }
  ];
  Q.INTENSITIES = { light: 0.6, medium: 1, strong: 1.5 };
  Q.PAPERS = {
    a4: { label: 'A4', wMm: 210, hMm: 297 },
    letter: { label: 'Letter', wMm: 216, hMm: 279 }
  };

  function mkCanvas(w, h) {
    var c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h));
    return c;
  }
  Q.mkCanvas = mkCanvas;

  /* ================= Dò 4 mép giấy (v1.2.0) =================
     Nguyên nhân lỗi hình thoi ở bản cũ: gom MỌI điểm sáng trong khung
     (kể cả phản chiếu bàn kính, đèn, nền sáng) thành một bao lồi rồi lấy
     4 điểm cực trị chéo — ra tứ giác xoay chéo, không hề kiểm tra góc.
     Bộ dò mới, tự viết theo nguyên lý chung của các app scan:
       1. Thu nhỏ khung phân tích, thang xám, làm mờ.
       2. Nhiều ngưỡng sáng/tối -> mặt nạ -> đóng hình thái -> tách
          THÀNH PHẦN LIÊN THÔNG (mỗi tờ giấy là một vùng riêng, phản
          chiếu rời rạc bị loại vì không cùng vùng với giấy).
       3. Mỗi vùng sinh vài tứ giác ứng viên (rút gọn bao lồi, hình chữ
          nhật bao nhỏ nhất, điểm cực trị) + ứng viên từ cạnh Sobel.
       4. CỔNG HỢP LỆ bắt buộc: lồi, không tự cắt, 4 góc 55°–125°,
          diện tích 12%–98% khung, cạnh đối không lệch quá 2,2 lần,
          vùng giấy lấp đầy tứ giác, cạnh có biên thật, trong/ngoài
          tương phản. Không qua cổng -> trả null, KHÔNG vẽ khung bậy,
          KHÔNG nắn méo; giao diện để người dùng kéo góc thủ công.
       5. Chấm điểm ứng viên, chọn điểm cao nhất; tinh chỉnh cạnh bám
          đỉnh gradient rồi mới trả góc. */
  function toGray(imgData) {
    var d = imgData.data, n = imgData.width * imgData.height, g = new Float32Array(n);
    for (var i = 0; i < n; i++) {
      var j = i * 4;
      g[i] = 0.299 * d[j] + 0.587 * d[j + 1] + 0.114 * d[j + 2];
    }
    return g;
  }
  function blurGray(g, w, h) {
    var tmp = new Float32Array(g.length), out = new Float32Array(g.length), x, y, i;
    for (y = 0; y < h; y++) for (x = 0; x < w; x++) {
      i = y * w + x;
      tmp[i] = (g[y * w + Math.max(0, x - 1)] + 2 * g[i] + g[y * w + Math.min(w - 1, x + 1)]) / 4;
    }
    for (y = 0; y < h; y++) for (x = 0; x < w; x++) {
      i = y * w + x;
      out[i] = (tmp[Math.max(0, y - 1) * w + x] + 2 * tmp[i] + tmp[Math.min(h - 1, y + 1) * w + x]) / 4;
    }
    return out;
  }
  function otsu(g) {
    var hist = new Array(256).fill(0), i;
    for (i = 0; i < g.length; i++) hist[Q.clamp(Math.round(g[i]), 0, 255)]++;
    var total = g.length, sum = 0;
    for (i = 0; i < 256; i++) sum += i * hist[i];
    var sumB = 0, wB = 0, max = -1, thr = 127;
    for (i = 0; i < 256; i++) {
      wB += hist[i]; if (!wB) continue;
      var wF = total - wB; if (!wF) break;
      sumB += i * hist[i];
      var mB = sumB / wB, mF = (sum - sumB) / wF;
      var between = wB * wF * (mB - mF) * (mB - mF);
      if (between > max) { max = between; thr = i; }
    }
    return thr;
  }
  function percentile(sorted, p) {
    return sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(p * sorted.length)))];
  }
  function convexHull(points) {
    var pts = points.slice().sort(function (a, b) { return a.x - b.x || a.y - b.y; });
    var ded = [];
    pts.forEach(function (p) {
      var last = ded[ded.length - 1];
      if (!last || last.x !== p.x || last.y !== p.y) ded.push(p);
    });
    pts = ded;
    if (pts.length < 3) return pts;
    var cross = function (o, a, b) { return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x); };
    var lower = [], upper = [], i, p;
    for (i = 0; i < pts.length; i++) {
      p = pts[i];
      while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
      lower.push(p);
    }
    for (i = pts.length - 1; i >= 0; i--) {
      p = pts[i];
      while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
      upper.push(p);
    }
    lower.pop(); upper.pop();
    return lower.concat(upper);
  }
  function polyArea(poly) {
    var a = 0;
    for (var i = 0; i < poly.length; i++) {
      var p = poly[i], q = poly[(i + 1) % poly.length];
      a += p.x * q.y - q.x * p.y;
    }
    return Math.abs(a / 2);
  }
  function signedArea(poly) {
    var a = 0;
    for (var i = 0; i < poly.length; i++) {
      var p = poly[i], q = poly[(i + 1) % poly.length];
      a += p.x * q.y - q.x * p.y;
    }
    return a / 2;
  }
  /* Sắp 4 điểm thành [trái-trên, phải-trên, phải-dưới, trái-dưới] theo góc
     quanh tâm — đúng cả khi giấy xoay/ngang, khác cách cộng-trừ tọa độ cũ
     vốn đảo góc khi tứ giác xoay chéo. */
  Q.orderCorners = function (pts) {
    var cx = 0, cy = 0;
    pts.forEach(function (p) { cx += p.x; cy += p.y; });
    cx /= pts.length; cy /= pts.length;
    var sorted = pts.slice().sort(function (a, b) {
      return Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx);
    });
    if (signedArea(sorted) < 0) sorted.reverse();
    var tl = 0;
    for (var i = 1; i < sorted.length; i++) {
      if (sorted[i].x + sorted[i].y < sorted[tl].x + sorted[tl].y) tl = i;
    }
    return sorted.slice(tl).concat(sorted.slice(0, tl));
  };
  function approxQuad(hull) {
    var pts = hull.slice(), guard = 0;
    while (pts.length > 4 && guard++ < 4000) {
      var minI = -1, minA = Infinity;
      for (var i = 0; i < pts.length; i++) {
        var a = pts[(i - 1 + pts.length) % pts.length], b = pts[i], c = pts[(i + 1) % pts.length];
        var area = Math.abs((b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y)) / 2;
        if (area < minA) { minA = area; minI = i; }
      }
      pts.splice(minI, 1);
    }
    return pts.length === 4 ? pts : null;
  }
  function minAreaRect(hull) {
    var best = null, i, j;
    for (i = 0; i < hull.length; i++) {
      var a = hull[i], b = hull[(i + 1) % hull.length];
      var ang = Math.atan2(b.y - a.y, b.x - a.x);
      var cos = Math.cos(-ang), sin = Math.sin(-ang);
      var minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9;
      for (j = 0; j < hull.length; j++) {
        var rx = hull[j].x * cos - hull[j].y * sin;
        var ry = hull[j].x * sin + hull[j].y * cos;
        if (rx < minX) minX = rx; if (rx > maxX) maxX = rx;
        if (ry < minY) minY = ry; if (ry > maxY) maxY = ry;
      }
      var area = (maxX - minX) * (maxY - minY);
      if (!best || area < best.area) best = { area: area, ang: ang, minX: minX, maxX: maxX, minY: minY, maxY: maxY };
    }
    if (!best) return null;
    var c2 = Math.cos(best.ang), s2 = Math.sin(best.ang);
    return [[best.minX, best.minY], [best.maxX, best.minY], [best.maxX, best.maxY], [best.minX, best.maxY]]
      .map(function (p) { return { x: p[0] * c2 - p[1] * s2, y: p[0] * s2 + p[1] * c2 }; });
  }
  function extremeQuad(hull) {
    var score = [
      function (p) { return -(p.x + p.y); },
      function (p) { return p.x - p.y; },
      function (p) { return p.x + p.y; },
      function (p) { return -(p.x - p.y); }
    ];
    var out = [null, null, null, null];
    hull.forEach(function (p) {
      for (var i = 0; i < 4; i++) if (!out[i] || score[i](p) > score[i](out[i])) out[i] = p;
    });
    var seen = {};
    for (var i = 0; i < 4; i++) {
      var k = out[i].x + ',' + out[i].y;
      if (seen[k]) return null;
      seen[k] = 1;
    }
    return out;
  }
  /* Đóng hình thái bán kính 1: lấp lỗ chữ/hố nhỏ trong vùng giấy */
  function morphClose(mask, w, h) {
    var tmp = new Uint8Array(w * h), dil = new Uint8Array(w * h);
    var tmp2 = new Uint8Array(w * h), out = new Uint8Array(w * h), x, y, i;
    for (y = 0; y < h; y++) for (x = 0; x < w; x++) {
      i = y * w + x;
      tmp[i] = mask[i] || (x > 0 && mask[i - 1]) || (x < w - 1 && mask[i + 1]) ? 1 : 0;
    }
    for (y = 0; y < h; y++) for (x = 0; x < w; x++) {
      i = y * w + x;
      dil[i] = tmp[i] || (y > 0 && tmp[i - w]) || (y < h - 1 && tmp[i + w]) ? 1 : 0;
    }
    for (y = 0; y < h; y++) for (x = 0; x < w; x++) {
      i = y * w + x;
      tmp2[i] = dil[i] && (x === 0 || dil[i - 1]) && (x === w - 1 || dil[i + 1]) ? 1 : 0;
    }
    for (y = 0; y < h; y++) for (x = 0; x < w; x++) {
      i = y * w + x;
      out[i] = tmp2[i] && (y === 0 || tmp2[i - w]) && (y === h - 1 || tmp2[i + w]) ? 1 : 0;
    }
    return out;
  }
  /* Tách thành phần liên thông; trả các vùng lớn nhất kèm điểm biên */
  function components(mask, w, h, minArea) {
    var label = new Int32Array(w * h).fill(-1);
    var comps = [], stack = new Int32Array(w * h);
    for (var s = 0; s < w * h; s++) {
      if (!mask[s] || label[s] >= 0) continue;
      var id = comps.length, sp = 0, area = 0;
      var minX = w, maxX = 0, minY = h, maxY = 0;
      stack[sp++] = s; label[s] = id;
      while (sp > 0) {
        var cur = stack[--sp], cx = cur % w, cy = (cur / w) | 0;
        area++;
        if (cx < minX) minX = cx; if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy; if (cy > maxY) maxY = cy;
        if (cx > 0 && mask[cur - 1] && label[cur - 1] < 0) { label[cur - 1] = id; stack[sp++] = cur - 1; }
        if (cx < w - 1 && mask[cur + 1] && label[cur + 1] < 0) { label[cur + 1] = id; stack[sp++] = cur + 1; }
        if (cy > 0 && mask[cur - w] && label[cur - w] < 0) { label[cur - w] = id; stack[sp++] = cur - w; }
        if (cy < h - 1 && mask[cur + w] && label[cur + w] < 0) { label[cur + w] = id; stack[sp++] = cur + w; }
      }
      comps.push({ id: id, area: area, minX: minX, maxX: maxX, minY: minY, maxY: maxY });
    }
    comps = comps.filter(function (c) { return c.area >= minArea; })
      .sort(function (a, b) { return b.area - a.area; }).slice(0, 4);
    comps.forEach(function (c) {
      var pts = [], step = Math.max(1, Math.floor(Math.min(w, h) / 220));
      for (var y = c.minY; y <= c.maxY; y += step) for (var x = c.minX; x <= c.maxX; x += step) {
        if (label[y * w + x] !== c.id) continue;
        var edge = x === 0 || y === 0 || x === w - 1 || y === h - 1 ||
          label[y * w + x - 1] !== c.id || label[y * w + x + 1] !== c.id ||
          label[(y - 1) * w + x] !== c.id || label[(y + 1) * w + x] !== c.id;
        if (edge) pts.push({ x: x, y: y });
      }
      c.boundary = pts;
    });
    return comps;
  }
  function quadAngles(q) {
    return q.map(function (p, i) {
      var a = q[(i + 3) % 4], b = q[(i + 1) % 4];
      var v1x = a.x - p.x, v1y = a.y - p.y, v2x = b.x - p.x, v2y = b.y - p.y;
      var d = Math.hypot(v1x, v1y) * Math.hypot(v2x, v2y);
      if (!d) return 0;
      return Math.acos(Q.clamp((v1x * v2x + v1y * v2y) / d, -1, 1)) * 180 / Math.PI;
    });
  }
  function edgeLens(q) {
    return q.map(function (p, i) {
      var n = q[(i + 1) % 4];
      return Math.hypot(n.x - p.x, n.y - p.y);
    });
  }
  function pointInQuad(x, y, q) {
    var sign = 0;
    for (var i = 0; i < 4; i++) {
      var a = q[i], b = q[(i + 1) % 4];
      var cr = (b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x);
      if (Math.abs(cr) < 1e-9) continue;
      var s = cr > 0 ? 1 : -1;
      if (sign && s !== sign) return false;
      sign = s;
    }
    return true;
  }
  /* Cổng hợp lệ + chấm điểm một ứng viên. ctx: {g,mag,w,h,thr,bright} */
  function scoreCandidate(rawQuad, compArea, ctx) {
    if (!rawQuad || rawQuad.length !== 4) return null;
    var q = Q.orderCorners(rawQuad.map(function (p) {
      return { x: Q.clamp(p.x, 0, ctx.w - 1), y: Q.clamp(p.y, 0, ctx.h - 1) };
    }));
    var frame = ctx.w * ctx.h;
    var area = polyArea(q), areaRatio = area / frame;
    if (areaRatio < 0.12 || areaRatio > 0.985) return null;
    /* Lồi + không tự cắt: 4 tích chéo cùng dấu */
    var sign = 0, i;
    for (i = 0; i < 4; i++) {
      var a = q[i], b = q[(i + 1) % 4], c = q[(i + 2) % 4];
      var cr = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
      if (Math.abs(cr) < 1e-6) return null;
      var s = cr > 0 ? 1 : -1;
      if (sign && s !== sign) return null;
      sign = s;
    }
    var angles = quadAngles(q);
    for (i = 0; i < 4; i++) if (angles[i] < 55 || angles[i] > 125) return null;
    var lens = edgeLens(q);
    var minEdge = Math.min(ctx.w, ctx.h) * 0.14;
    for (i = 0; i < 4; i++) if (lens[i] < minEdge) return null;
    var opp1 = Math.max(lens[0], lens[2]) / Math.min(lens[0], lens[2]);
    var opp2 = Math.max(lens[1], lens[3]) / Math.min(lens[1], lens[3]);
    if (opp1 > 2.2 || opp2 > 2.2) return null;
    var adjRatio = Math.max(lens[0], lens[1], lens[2], lens[3]) /
      Math.min(lens[0], lens[1], lens[2], lens[3]);
    if (adjRatio > 3.4) return null;
    /* Vùng giấy phải lấp đầy tứ giác (hình thoi gom điểm sáng rời có fill thấp) */
    var fill = compArea ? compArea / area : 0.8;
    if (fill < 0.6 || fill > 1.12) return null;
    /* Biên thật dọc 4 cạnh: gradient mạnh gần đường cạnh */
    var edgeHit = 0, edgeTotal = 0, magSum = 0;
    for (i = 0; i < 4; i++) {
      var p0 = q[i], p1 = q[(i + 1) % 4];
      var ex = p1.x - p0.x, ey = p1.y - p0.y, el = Math.hypot(ex, ey) || 1;
      var nx = -ey / el, ny = ex / el;
      for (var t = 0.06; t <= 0.94; t += 0.04) {
        var bx = p0.x + ex * t, by = p0.y + ey * t, best = 0;
        for (var off = -3; off <= 3; off++) {
          var sx = Math.round(bx + nx * off), sy = Math.round(by + ny * off);
          if (sx < 0 || sy < 0 || sx >= ctx.w || sy >= ctx.h) continue;
          var mv = ctx.mag[sy * ctx.w + sx];
          if (mv > best) best = mv;
        }
        edgeTotal++; magSum += Math.min(best, 160);
        if (best > ctx.edgeThr) edgeHit++;
      }
    }
    var edgeSupport = edgeTotal ? edgeHit / edgeTotal : 0;
    if (edgeSupport < 0.3) return null;
    /* Tương phản trong/ngoài + độ tinh khiết vùng trong */
    var inSum = 0, inN = 0, outSum = 0, outN = 0, pureN = 0;
    var minX = Math.max(0, Math.floor(Math.min(q[0].x, q[1].x, q[2].x, q[3].x)));
    var maxX = Math.min(ctx.w - 1, Math.ceil(Math.max(q[0].x, q[1].x, q[2].x, q[3].x)));
    var minY = Math.max(0, Math.floor(Math.min(q[0].y, q[1].y, q[2].y, q[3].y)));
    var maxY = Math.min(ctx.h - 1, Math.ceil(Math.max(q[0].y, q[1].y, q[2].y, q[3].y)));
    var step = Math.max(4, Math.floor(Math.min(ctx.w, ctx.h) / 55));
    for (var y = minY; y <= maxY; y += step) for (var x = minX; x <= maxX; x += step) {
      var v = ctx.g[y * ctx.w + x];
      if (pointInQuad(x, y, q)) {
        inSum += v; inN++;
        if (ctx.bright ? v > ctx.thr - 18 : v < ctx.thr + 18) pureN++;
      }
    }
    /* Vòng ngoài: nới tứ giác quanh tâm 8% rồi lấy điểm ngoài tứ giác gốc */
    var cx = (q[0].x + q[1].x + q[2].x + q[3].x) / 4;
    var cy = (q[0].y + q[1].y + q[2].y + q[3].y) / 4;
    var grown = q.map(function (p) {
      return { x: cx + (p.x - cx) * 1.09, y: cy + (p.y - cy) * 1.09 };
    });
    for (y = Math.max(0, minY - 14); y <= Math.min(ctx.h - 1, maxY + 14); y += step) {
      for (x = Math.max(0, minX - 14); x <= Math.min(ctx.w - 1, maxX + 14); x += step) {
        if (pointInQuad(x, y, grown) && !pointInQuad(x, y, q)) {
          outSum += ctx.g[y * ctx.w + x]; outN++;
        }
      }
    }
    var inMean = inN ? inSum / inN : 0, outMean = outN ? outSum / outN : inMean;
    var contrast = ctx.bright ? inMean - outMean : outMean - inMean;
    if (outN > 12 && contrast < 6) return null;
    var purity = inN ? pureN / inN : 0;
    /* Điểm tổng 0..1 */
    var angleScore = 1 - angles.reduce(function (s2, an) { return s2 + Math.abs(an - 90); }, 0) / 4 / 45;
    var areaScore = areaRatio < 0.3 ? 0.55 + areaRatio : (areaRatio > 0.93 ? 0.8 : 1);
    var fillScore = Q.clamp(1 - Math.abs(fill - 0.92) * 1.6, 0, 1);
    var contrastScore = Q.clamp(contrast / 70, 0, 1);
    var centerDist = Math.hypot(cx - ctx.w / 2, cy - ctx.h / 2) / Math.hypot(ctx.w, ctx.h);
    var score = 0.24 * edgeSupport + 0.2 * fillScore + 0.16 * angleScore +
      0.14 * areaScore + 0.14 * purity + 0.12 * contrastScore - centerDist * 0.12;
    return {
      quad: q, score: score, areaRatio: areaRatio, angles: angles,
      edgeSupport: edgeSupport, fill: fill, contrast: contrast, purity: purity
    };
  }
  /* Tinh chỉnh từng cạnh bám đỉnh gradient, giao tuyến cho góc mới */
  function refineQuad(cand, ctx) {
    var q = cand.quad, lines = [], i;
    for (i = 0; i < 4; i++) {
      var p0 = q[i], p1 = q[(i + 1) % 4];
      var ex = p1.x - p0.x, ey = p1.y - p0.y, el = Math.hypot(ex, ey) || 1;
      var nx = -ey / el, ny = ex / el;
      var bestOff = 0, bestVal = -1;
      for (var off = -6; off <= 6; off++) {
        var sum = 0, n = 0;
        for (var t = 0.08; t <= 0.92; t += 0.04) {
          var sx = Math.round(p0.x + ex * t + nx * off);
          var sy = Math.round(p0.y + ey * t + ny * off);
          if (sx < 0 || sy < 0 || sx >= ctx.w || sy >= ctx.h) continue;
          sum += Math.min(ctx.mag[sy * ctx.w + sx], 160); n++;
        }
        var val = n ? sum / n : 0;
        if (val > bestVal) { bestVal = val; bestOff = off; }
      }
      lines.push({
        px: p0.x + nx * bestOff, py: p0.y + ny * bestOff,
        dx: ex / el, dy: ey / el
      });
    }
    var corners = [];
    for (i = 0; i < 4; i++) {
      var l1 = lines[(i + 3) % 4], l2 = lines[i];
      var den = l1.dx * l2.dy - l1.dy * l2.dx;
      if (Math.abs(den) < 1e-6) return cand;
      var t2 = ((l2.px - l1.px) * l2.dy - (l2.py - l1.py) * l2.dx) / den;
      corners.push({ x: l1.px + l1.dx * t2, y: l1.py + l1.dy * t2 });
    }
    var refined = scoreCandidate(corners, cand.fill * polyArea(cand.quad), ctx);
    return (refined && refined.score >= cand.score - 0.03) ? refined : cand;
  }
  /* Lõi dò mép trên thang xám — tách riêng để kiểm thử bằng ảnh thật */
  Q.detectQuadGray = function (gIn, w, h) {
    try {
      var g = blurGray(blurGray(gIn, w, h), w, h);
      var mag = new Float32Array(w * h), x, y, i;
      for (y = 1; y < h - 1; y++) for (x = 1; x < w - 1; x++) {
        i = y * w + x;
        var gx = (g[i - w + 1] + 2 * g[i + 1] + g[i + w + 1]) - (g[i - w - 1] + 2 * g[i - 1] + g[i + w - 1]);
        var gy = (g[i + w - 1] + 2 * g[i + w] + g[i + w + 1]) - (g[i - w - 1] + 2 * g[i - w] + g[i - w + 1]);
        mag[i] = Math.hypot(gx, gy) / 4;
      }
      var sortedGray = Float32Array.from(g).sort();
      var sortedMag = Float32Array.from(mag).sort();
      var thr = otsu(g);
      var edgeThr = Math.max(14, percentile(sortedMag, 0.9));
      var brightCount = 0;
      for (i = 0; i < g.length; i++) if (g[i] > thr) brightCount++;
      /* Trang sáng chiếm gần hết khung: lấy toàn khung, không cắt chữ rìa */
      if (brightCount / (w * h) > 0.82) {
        return { corners: Q.fullCorners(), score: 0.95, areaRatio: 1, fullFrame: true };
      }
      var candidates = [];
      var tryMask = function (mask, bright, maskThr, weight) {
        var closed = morphClose(mask, w, h);
        var comps = components(closed, w, h, w * h * 0.05);
        var ctx = { g: g, mag: mag, w: w, h: h, thr: maskThr, bright: bright, edgeThr: edgeThr };
        comps.forEach(function (comp) {
          if (comp.boundary.length < 24) return;
          var hull = convexHull(comp.boundary);
          if (hull.length < 4) return;
          [approxQuad(hull), minAreaRect(hull), extremeQuad(hull)].forEach(function (quad) {
            var cand = scoreCandidate(quad, comp.area, ctx);
            if (cand) { cand.score *= weight; cand.ctx = ctx; candidates.push(cand); }
          });
        });
      };
      var thresholds = [thr, percentile(sortedGray, 0.68)]
        .map(function (t) { return Math.round(Q.clamp(t, 30, 235)); })
        .filter(function (t, idx, arr) { return arr.indexOf(t) === idx; });
      thresholds.forEach(function (t, idx) {
        var mask = new Uint8Array(w * h);
        for (var j = 0; j < g.length; j++) mask[j] = g[j] > t ? 1 : 0;
        tryMask(mask, true, t, idx === 0 ? 1 : 0.97);
      });
      var bestSoFar = candidates.reduce(function (m, c) { return Math.max(m, c.score); }, 0);
      if (bestSoFar < 0.88) {
      /* Giấy sẫm trên nền sáng: vùng tối, ưu tiên thấp hơn */
      var darkMask = new Uint8Array(w * h);
      for (i = 0; i < g.length; i++) darkMask[i] = g[i] <= thr ? 1 : 0;
      tryMask(darkMask, false, thr, 0.9);
      /* Ứng viên từ cạnh: khi tương phản vùng yếu nhưng biên giấy rõ */
      var edgeMask = new Uint8Array(w * h);
      var eThr = Math.max(20, percentile(sortedMag, 0.93));
      for (i = 0; i < mag.length; i++) edgeMask[i] = mag[i] > eThr ? 1 : 0;
      var edgeClosed = morphClose(morphClose(edgeMask, w, h), w, h);
      var eComps = components(edgeClosed, w, h, w * h * 0.02);
      var eCtx = { g: g, mag: mag, w: w, h: h, thr: thr, bright: true, edgeThr: edgeThr };
      eComps.forEach(function (comp) {
        if (comp.boundary.length < 24) return;
        var hull = convexHull(comp.boundary);
        if (hull.length < 4) return;
        var hullArea = polyArea(hull);
        [approxQuad(hull), minAreaRect(hull)].forEach(function (quad) {
          /* fill của ứng viên cạnh tính theo bao lồi vùng cạnh */
          var cand = scoreCandidate(quad, hullArea * 0.92, eCtx);
          if (cand) { cand.score *= 0.94; cand.ctx = eCtx; candidates.push(cand); }
        });
      });
      }
      if (!candidates.length) return null;
      candidates.sort(function (a, b) { return b.score - a.score; });
      var best = candidates[0];
      if (best.score < 0.5) return null;
      best = refineQuad(best, best.ctx);
      if (best.score < 0.48) return null;
      return {
        corners: best.quad.map(function (p) {
          return { x: Q.clamp(p.x / w, 0, 1), y: Q.clamp(p.y / h, 0, 1) };
        }),
        score: Math.round(best.score * 1000) / 1000,
        areaRatio: Math.round(best.areaRatio * 1000) / 1000,
        angles: best.angles.map(function (a) { return Math.round(a); }),
        edgeSupport: Math.round(best.edgeSupport * 100) / 100
      };
    } catch (e) { return null; }
  };
  /* Dò tài liệu trên canvas/ảnh/video -> {corners, score,...} hoặc null */
  Q.detectDocument = function (source, sw, sh) {
    try {
      var scale = Math.min(1, ((arguments[3] && arguments[3].maxSide) || 440) / Math.max(sw, sh));
      var w = Math.max(8, Math.round(sw * scale)), h = Math.max(8, Math.round(sh * scale));
      var c = mkCanvas(w, h), ctx = c.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(source, 0, 0, w, h);
      return Q.detectQuadGray(toGray(ctx.getImageData(0, 0, w, h)), w, h);
    } catch (e) { return null; }
  };
  Q.detectCorners = function (source, sw, sh) {
    var found = Q.detectDocument(source, sw, sh);
    return found ? found.corners : null;
  };
  /* Tứ giác người dùng kéo tay có hợp lệ không (để cảnh báo trước khi nắn) */
  Q.quadLooksValid = function (corners) {
    if (!corners || corners.length !== 4) return false;
    var q = corners.map(function (p) { return { x: p.x * 1000, y: p.y * 1000 }; });
    var angles = quadAngles(Q.orderCorners(q));
    return angles.every(function (a) { return a >= 40 && a <= 140; }) &&
      polyArea(q) > 1000 * 1000 * 0.04;
  };
  Q.insetCorners = function (m) {
    m = m == null ? 0.04 : m;
    return [{ x: m, y: m }, { x: 1 - m, y: m }, { x: 1 - m, y: 1 - m }, { x: m, y: 1 - m }];
  };
  Q.fullCorners = function () {
    return [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }];
  };

  /* ================= Nắn phối cảnh (bilinear inverse mapping) ================= */
  Q.warpCanvas = function (img, corners) {
    var sw = img.naturalWidth || img.width, sh = img.naturalHeight || img.height;
    var src = mkCanvas(sw, sh), sctx = src.getContext('2d', { willReadFrequently: true });
    sctx.drawImage(img, 0, 0);
    var sData = sctx.getImageData(0, 0, sw, sh).data;
    var px = corners.map(function (p) { return { x: p.x * (sw - 1), y: p.y * (sh - 1) }; });
    var dist = function (a, b) { return Math.hypot(a.x - b.x, a.y - b.y); };
    var outW = Math.round(Math.max(dist(px[0], px[1]), dist(px[3], px[2])));
    var outH = Math.round(Math.max(dist(px[0], px[3]), dist(px[1], px[2])));
    outW = Q.clamp(outW, 16, MAX_EDGE * 2); outH = Q.clamp(outH, 16, MAX_EDGE * 2);
    var longEdge = Math.max(outW, outH);
    if (longEdge > MAX_EDGE) {
      var k = MAX_EDGE / longEdge;
      outW = Math.round(outW * k); outH = Math.round(outH * k);
    }
    var out = mkCanvas(outW, outH), octx = out.getContext('2d');
    var oImg = octx.createImageData(outW, outH), od = oImg.data;
    var tl = px[0], tr = px[1], br = px[2], bl = px[3];
    for (var y = 0; y < outH; y++) {
      var v = outH === 1 ? 0 : y / (outH - 1);
      /* Điểm trên cạnh trái/phải tại v */
      var lx = tl.x + (bl.x - tl.x) * v, ly = tl.y + (bl.y - tl.y) * v;
      var rx = tr.x + (br.x - tr.x) * v, ry = tr.y + (br.y - tr.y) * v;
      for (var x = 0; x < outW; x++) {
        var u = outW === 1 ? 0 : x / (outW - 1);
        var sx = lx + (rx - lx) * u, sy = ly + (ry - ly) * u;
        var x0 = Math.floor(sx), y0 = Math.floor(sy);
        var fx = sx - x0, fy = sy - y0;
        var oi = (y * outW + x) * 4;
        for (var ch = 0; ch < 3; ch++) {
          var p00 = sData[(Q.clamp(y0, 0, sh - 1) * sw + Q.clamp(x0, 0, sw - 1)) * 4 + ch];
          var p10 = sData[(Q.clamp(y0, 0, sh - 1) * sw + Q.clamp(x0 + 1, 0, sw - 1)) * 4 + ch];
          var p01 = sData[(Q.clamp(y0 + 1, 0, sh - 1) * sw + Q.clamp(x0, 0, sw - 1)) * 4 + ch];
          var p11 = sData[(Q.clamp(y0 + 1, 0, sh - 1) * sw + Q.clamp(x0 + 1, 0, sw - 1)) * 4 + ch];
          od[oi + ch] = (p00 * (1 - fx) + p10 * fx) * (1 - fy) + (p01 * (1 - fx) + p11 * fx) * fy;
        }
        od[oi + 3] = 255;
      }
    }
    octx.putImageData(oImg, 0, 0);
    return out;
  };

  /* ================= Bộ màu ================= */
  function applyFilterData(imgData, filter, k) {
    var d = imgData.data, n = d.length;
    if (filter === 'original') return imgData;
    var i, r, g, b, gray;
    if (filter === 'bw' || filter === 'ink') {
      /* Ngưỡng Otsu trên thang xám */
      var hist = new Array(256).fill(0), total = n / 4;
      for (i = 0; i < n; i += 4) hist[Q.clamp(Math.round(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]), 0, 255)]++;
      var sum = 0; for (i = 0; i < 256; i++) sum += i * hist[i];
      var sumB = 0, wB = 0, max = -1, thr = 150;
      for (i = 0; i < 256; i++) {
        wB += hist[i]; if (!wB) continue;
        var wF = total - wB; if (!wF) break;
        sumB += i * hist[i];
        var mB = sumB / wB, mF = (sum - sumB) / wF;
        var between = wB * wF * (mB - mF) * (mB - mF);
        if (between > max) { max = between; thr = i; }
      }
      var soft = filter === 'ink' ? 26 * k : 2;
      var inkVal = filter === 'ink' ? 28 : 0;
      for (i = 0; i < n; i += 4) {
        gray = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
        var t = Q.clamp((gray - (thr - soft)) / (2 * soft + 1), 0, 1);
        var val = inkVal + (255 - inkVal) * t;
        d[i] = d[i + 1] = d[i + 2] = val;
      }
      return imgData;
    }
    for (i = 0; i < n; i += 4) {
      r = d[i]; g = d[i + 1]; b = d[i + 2];
      gray = 0.299 * r + 0.587 * g + 0.114 * b;
      switch (filter) {
        case 'brighten': {
          var f = 1 + 0.22 * k, add = 14 * k;
          r = r * f + add; g = g * f + add; b = b * f + add; break;
        }
        case 'vivid': {
          var sat = 1 + 0.55 * k, con = 1 + 0.18 * k;
          r = gray + (r - gray) * sat; g = gray + (g - gray) * sat; b = gray + (b - gray) * sat;
          r = (r - 128) * con + 128; g = (g - 128) * con + 128; b = (b - 128) * con + 128; break;
        }
        case 'scan': {
          /* Làm trắng nền giấy, đậm chữ, giữ chút màu */
          var desat = 0.55 * k;
          r = r + (gray - r) * desat; g = g + (gray - g) * desat; b = b + (gray - b) * desat;
          var lo = 42 * k, hi = 255 - 58 * k;
          var stretch = function (v) { return (v - lo) * 255 / Math.max(1, hi - lo); };
          r = stretch(r); g = stretch(g); b = stretch(b);
          var boost = function (v) { return v > 205 ? v + (255 - v) * 0.55 * k : v; };
          r = boost(r); g = boost(g); b = boost(b); break;
        }
        case 'soft': {
          var s2 = 1 - 0.35 * k;
          r = gray + (r - gray) * s2; g = gray + (g - gray) * s2; b = gray + (b - gray) * s2;
          r = r * (1 + 0.08 * k) + 10 * k; g = g * (1 + 0.08 * k) + 10 * k; b = b * (1 + 0.08 * k) + 12 * k; break;
        }
        case 'gray': {
          var c2 = 1 + 0.12 * k, gv = (gray - 128) * c2 + 128 + 6 * k;
          r = g = b = gv; break;
        }
        case 'invert': {
          r = 255 - r; g = 255 - g; b = 255 - b; break;
        }
      }
      d[i] = Q.clamp(r, 0, 255); d[i + 1] = Q.clamp(g, 0, 255); d[i + 2] = Q.clamp(b, 0, 255);
    }
    return imgData;
  }
  /* Áp bộ màu lên canvas nguồn, trả canvas mới */
  Q.filterCanvas = function (sourceCanvas, filter, intensity) {
    var k = Q.INTENSITIES[intensity] || 1;
    var c = mkCanvas(sourceCanvas.width, sourceCanvas.height);
    var ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(sourceCanvas, 0, 0);
    if (filter !== 'original') {
      var data = ctx.getImageData(0, 0, c.width, c.height);
      ctx.putImageData(applyFilterData(data, filter, k), 0, 0);
    }
    return c;
  };
  Q.rotateCanvas = function (sourceCanvas, rotation) {
    var rot = ((rotation % 360) + 360) % 360;
    if (!rot) {
      var copy = mkCanvas(sourceCanvas.width, sourceCanvas.height);
      copy.getContext('2d').drawImage(sourceCanvas, 0, 0);
      return copy;
    }
    var swap = rot === 90 || rot === 270;
    var c = mkCanvas(swap ? sourceCanvas.height : sourceCanvas.width, swap ? sourceCanvas.width : sourceCanvas.height);
    var ctx = c.getContext('2d');
    ctx.translate(c.width / 2, c.height / 2);
    ctx.rotate(rot * Math.PI / 180);
    ctx.drawImage(sourceCanvas, -sourceCanvas.width / 2, -sourceCanvas.height / 2);
    return c;
  };

  /* ================= Tự xoay thẳng theo hướng dòng chữ (deskew) =================
     Ảnh chụp thật thường sách/tài liệu mở chiếm gần hết khung, dò mép giấy
     không tách được trang nên chữ vẫn nghiêng chéo sau khi nắn. Ước lượng
     góc nghiêng của dòng chữ bằng projection profile trên điểm cạnh:
     góc nào làm các dòng chữ dồn thành hàng ngang rõ nhất thì đó là góc
     nghiêng. Chỉ xoay khi góc đủ lớn và đỉnh điểm đủ rõ để không xoay bừa
     trang đã thẳng. */
  Q.estimateSkew = function (sourceCanvas) {
    try {
      var sw = sourceCanvas.width, sh = sourceCanvas.height;
      var scale = Math.min(1, 800 / Math.max(sw, sh));
      var w = Math.max(8, Math.round(sw * scale)), h = Math.max(8, Math.round(sh * scale));
      var c = mkCanvas(w, h), ctx = c.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(sourceCanvas, 0, 0, w, h);
      var g = blurGray(toGray(ctx.getImageData(0, 0, w, h)), w, h);
      var mag = new Float32Array(w * h), hist = new Array(512).fill(0), x, y, i, m;
      for (y = 1; y < h - 1; y++) for (x = 1; x < w - 1; x++) {
        i = y * w + x;
        m = Math.abs(g[i + 1] - g[i - 1]) + Math.abs(g[i + w] - g[i - w]);
        mag[i] = m;
        hist[Math.min(511, Math.round(m))]++;
      }
      /* Ngưỡng cạnh: phân vị 92 — điểm cạnh chữ chiếm ưu thế */
      var target = w * h * 0.92, acc = 0, thr = 20;
      for (i = 0; i < 512; i++) { acc += hist[i]; if (acc >= target) { thr = Math.max(12, i); break; } }
      var pts = [];
      for (y = 1; y < h - 1; y++) for (x = 1; x < w - 1; x++) {
        if (mag[y * w + x] > thr) pts.push(x - w / 2, y - h / 2);
      }
      var n = pts.length / 2;
      if (n < 800) return null;
      var stride = Math.max(1, Math.floor(n / 50000));
      var score = function (deg) {
        var a = deg * Math.PI / 180, sin = Math.sin(a), cos = Math.cos(a);
        var bins = {}, minB = Infinity, maxB = -Infinity, j, r, b;
        for (j = 0; j < n; j += stride) {
          r = -pts[j * 2] * sin + pts[j * 2 + 1] * cos;
          b = Math.round(r / 2);
          bins[b] = (bins[b] || 0) + 1;
          if (b < minB) minB = b;
          if (b > maxB) maxB = b;
        }
        var len = maxB - minB + 1, arr = new Float64Array(len), k;
        for (k = 0; k < len; k++) arr[k] = bins[minB + k] || 0;
        /* Làm mượt histogram 2 lượt để tránh đỉnh giả do lưới điểm nguyên */
        for (var pass = 0; pass < 2; pass++) {
          var sm = new Float64Array(len);
          for (k = 0; k < len; k++) {
            sm[k] = 0.25 * (k > 0 ? arr[k - 1] : 0) + 0.5 * arr[k] + 0.25 * (k < len - 1 ? arr[k + 1] : 0);
          }
          arr = sm;
        }
        var s = 0;
        for (k = 1; k < len; k++) { var d = arr[k] - arr[k - 1]; s += d * d; }
        return s;
      };
      var best = 0, bestScore = -1, deg, sc;
      for (deg = -45; deg <= 45; deg += 1) {
        sc = score(deg);
        if (sc > bestScore) { bestScore = sc; best = deg; }
      }
      for (deg = best - 1.5; deg <= best + 1.5; deg += 0.25) {
        sc = score(deg);
        if (sc > bestScore) { bestScore = sc; best = deg; }
      }
      var ratio = bestScore / Math.max(1e-9, score(0));
      return { angle: best, ratio: ratio };
    } catch (e) { return null; }
  };
  /* Xoay canvas cho dòng chữ nằm ngang nếu nghiêng rõ; trả {canvas, appliedDeg}
     appliedDeg là góc đã xoay (dương = xoay theo chiều kim đồng hồ). */
  Q.deskewCanvas = function (sourceCanvas) {
    var est = Q.estimateSkew(sourceCanvas);
    if (!est || Math.abs(est.angle) < 2.5 || Math.abs(est.angle) > 25 || est.ratio < 1.8) {
      return { canvas: sourceCanvas, appliedDeg: 0, estimate: est };
    }
    var rot = -est.angle;
    var rad = rot * Math.PI / 180;
    var cos = Math.abs(Math.cos(rad)), sin = Math.abs(Math.sin(rad));
    var nw = Math.round(sourceCanvas.width * cos + sourceCanvas.height * sin);
    var nh = Math.round(sourceCanvas.width * sin + sourceCanvas.height * cos);
    var c = mkCanvas(nw, nh), ctx = c.getContext('2d');
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, nw, nh);
    ctx.translate(nw / 2, nh / 2);
    ctx.rotate(rad);
    ctx.drawImage(sourceCanvas, -sourceCanvas.width / 2, -sourceCanvas.height / 2);
    return { canvas: c, appliedDeg: Math.round(rot * 10) / 10, estimate: est };
  };

  /* ================= Trang tài liệu ================= */
  Q.newPage = function (fields) {
    return Object.assign({
      id: Q.uid(), originalBlob: null, warpedBlob: null, processedBlob: null,
      corners: Q.fullCorners(), filter: 'scan', intensity: 'medium',
      rotation: 0, skewDeg: 0, needsCrop: false, detectScore: 0, paper: { type: 'keep', wMm: 210, hMm: 297 },
      width: 0, height: 0
    }, fields || {});
  };
  /* Render ảnh hiển thị từ warpedBlob + filter + rotation, lưu cache processedBlob */
  Q.renderPage = function (page) {
    var src = page.warpedBlob || page.originalBlob;
    if (!src) return Promise.reject(new Error('no-image'));
    return Q.loadImage(src).then(function (img) {
      var base = mkCanvas(img.naturalWidth, img.naturalHeight);
      base.getContext('2d').drawImage(img, 0, 0);
      Q.releaseImage(img);
      var filtered = Q.filterCanvas(base, page.filter, page.intensity);
      var rotated = Q.rotateCanvas(filtered, page.rotation);
      page.width = rotated.width; page.height = rotated.height;
      return Q.canvasBlob(rotated, 'image/jpeg', 0.88).then(function (blob) {
        page.processedBlob = blob;
        return blob;
      });
    });
  };
  /* Nắn lại từ ảnh gốc theo corners rồi render */
  Q.rewarpPage = function (page) {
    return Q.loadImage(page.originalBlob).then(function (img) {
      var warped = Q.warpCanvas(img, page.corners);
      Q.releaseImage(img);
      var straight = Q.deskewCanvas(warped);
      page.skewDeg = straight.appliedDeg;
      return Q.canvasBlob(straight.canvas, 'image/jpeg', 0.9);
    }).then(function (blob) {
      page.warpedBlob = blob;
      return Q.renderPage(page);
    });
  };
  /* Tạo trang từ một Blob ảnh: dò mép -> nắn -> lọc Scan rõ nét */
  Q.pageFromImageBlob = function (blob, opts) {
    opts = opts || {};
    return Q.loadImage(blob).then(function (img) {
      var w = img.naturalWidth, h = img.naturalHeight;
      var found = (!opts.corners && !opts.noDetect) ? Q.detectDocument(img, w, h) : null;
      var corners = opts.corners || (opts.noDetect ? Q.fullCorners() : (found ? found.corners : Q.insetCorners(0.06)));
      var needsCrop = !opts.corners && !opts.noDetect && !found;
      var warpedRaw = Q.warpCanvas(img, corners);
      Q.releaseImage(img);
      /* Nắn xong vẫn nghiêng (sách mở chiếm hết khung) thì tự xoay thẳng */
      var straight = opts.noDetect ? { canvas: warpedRaw, appliedDeg: 0 } : Q.deskewCanvas(warpedRaw);
      var warped = straight.canvas;
      /* Ảnh gốc thu nhỏ nếu quá lớn để nhẹ bộ nhớ, vẫn đủ nắn lại */
      return normalizeOriginal(blob).then(function (origBlob) {
        return Q.canvasBlob(warped, 'image/jpeg', 0.9).then(function (warpedBlob) {
          var page = Q.newPage({
            originalBlob: origBlob, warpedBlob: warpedBlob, corners: corners,
            skewDeg: straight.appliedDeg, needsCrop: needsCrop,
            detectScore: found ? found.score : (opts.corners ? 1 : 0),
            filter: opts.filter || 'scan', intensity: opts.intensity || 'medium'
          });
          return Q.renderPage(page).then(function () { return page; });
        });
      });
    });
  };
  function normalizeOriginal(blob) {
    return Q.loadImage(blob).then(function (img) {
      var w = img.naturalWidth, h = img.naturalHeight, long = Math.max(w, h);
      if (long <= 2600 && /jpeg|jpg/.test(blob.type || '')) { Q.releaseImage(img); return blob; }
      var k = Math.min(1, 2600 / long);
      var c = mkCanvas(w * k, h * k);
      var ctx = c.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(img, 0, 0, c.width, c.height);
      Q.releaseImage(img);
      return Q.canvasBlob(c, 'image/jpeg', 0.9);
    }).catch(function () { return blob; });
  }
  Q.normalizeOriginal = normalizeOriginal;

  /* Ảnh thu nhỏ (dataURL) cho thumbnail tài liệu/trang */
  Q.thumbDataURL = function (blob, maxW) {
    if (!blob) return Promise.resolve('');
    return Q.loadImage(blob).then(function (img) {
      var k = Math.min(1, (maxW || 260) / img.naturalWidth);
      var c = mkCanvas(img.naturalWidth * k, img.naturalHeight * k);
      var ctx = c.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(img, 0, 0, c.width, c.height);
      Q.releaseImage(img);
      return c.toDataURL('image/jpeg', 0.75);
    }).catch(function () { return ''; });
  };
  Q.refreshDocThumb = function (doc) {
    var first = doc.pages && doc.pages[0];
    if (!first) { doc.thumb = ''; return Promise.resolve(doc); }
    return Q.thumbDataURL(first.processedBlob || first.warpedBlob, 260).then(function (t) {
      doc.thumb = t; return doc;
    });
  };

  /* ================= Trang văn bản (nhập Word/Excel/PowerPoint) ================= */
  /* Vẽ nội dung chữ lên canvas khổ A4, trả danh sách {canvas} theo từng trang */
  Q.textToPages = function (rawText, opts) {
    opts = opts || {};
    var W = 1240, H = 1754, margin = 96, lineH = 52, fontPx = 34;
    var measure = mkCanvas(10, 10).getContext('2d');
    measure.font = fontPx + 'px system-ui, "Segoe UI", Roboto, sans-serif';
    var maxW = W - margin * 2;
    var wrapLine = function (line) {
      if (!line.trim()) return [''];
      var words = line.split(/\s+/), out = [], cur = '';
      words.forEach(function (word) {
        var test = cur ? cur + ' ' + word : word;
        if (measure.measureText(test).width > maxW && cur) { out.push(cur); cur = word; }
        else cur = test;
      });
      if (cur) out.push(cur);
      return out;
    };
    var allLines = [];
    String(rawText || '').replace(/\r\n?/g, '\n').split('\n').forEach(function (l) {
      wrapLine(l).forEach(function (w) { allLines.push(w); });
    });
    var perPage = Math.floor((H - margin * 2) / lineH);
    var pages = [];
    for (var i = 0; i < Math.max(1, allLines.length); i += perPage) {
      var slice = allLines.slice(i, i + perPage);
      var c = mkCanvas(W, H), ctx = c.getContext('2d');
      ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = '#16121f';
      ctx.font = fontPx + 'px system-ui, "Segoe UI", Roboto, sans-serif';
      ctx.textBaseline = 'top';
      slice.forEach(function (text, idx) {
        if (text) ctx.fillText(text, margin, margin + idx * lineH);
      });
      pages.push({ canvas: c, width: W, height: H });
      if (!allLines.length) break;
    }
    return pages;
  };
  Q.pageFromText = function (rawText) {
    var rendered = Q.textToPages(rawText);
    return Promise.all(rendered.map(function (r) {
      return Q.canvasBlob(r.canvas, 'image/jpeg', 0.9).then(function (blob) {
        var page = Q.newPage({
          originalBlob: blob, warpedBlob: blob, processedBlob: blob,
          corners: Q.fullCorners(), filter: 'original',
          width: r.width, height: r.height
        });
        return page;
      });
    }));
  };
})();
