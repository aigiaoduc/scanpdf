/* Quét Tài Liệu — xử lý ảnh: dò mép giấy, nắn phối cảnh, bộ màu, xoay trang
   Kiến trúc trang: originalBlob (gốc) + corners (0..1) -> warpedBlob (đã nắn, chưa lọc)
   + filter/intensity/rotation -> processedBlob (hiển thị/xuất). Xoay luôn render lại
   từ warpedBlob nên xoay 4 lần về đúng hướng ban đầu, không tích lũy méo. */
(function () {
  'use strict';
  var Q = window.Q;
  var MAX_EDGE = 2000;

  Q.FILTERS = [
    { id: 'paper', label: 'Giấy trắng' },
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
    if (refined) { refined.score *= (cand.weight || 1); refined.weight = cand.weight || 1; refined.ctx = ctx; }
    return (refined && refined.score >= cand.score - 0.03) ? refined : cand;
  }
  function lineIntersect(l1, l2) {
    var den = l1.dx * l2.dy - l1.dy * l2.dx;
    if (Math.abs(den) < 1e-6) return null;
    var t = ((l2.px - l1.px) * l2.dy - (l2.py - l1.py) * l2.dx) / den;
    return { x: l1.px + l1.dx * t, y: l1.py + l1.dy * t };
  }
  /* Tinh chỉnh góc bám cạnh thật: với mỗi cạnh, lấy điểm gradient mạnh nhất
     trong dải ±4px dọc phần giữa cạnh rồi khớp đường thẳng total least
     squares (cho phép cạnh xoay nhẹ, không chỉ dịch song song như
     refineQuad). Giao tuyến 4 đường cho góc cuối; chỉ nhận khi qua cổng
     hợp lệ và điểm không giảm đáng kể. */
  function refineQuadTLS(cand, ctx) {
    var q = cand.quad, lines = [], i;
    var diag = Math.hypot(ctx.w, ctx.h);
    for (i = 0; i < 4; i++) {
      var p0 = q[i], p1 = q[(i + 1) % 4];
      var ex = p1.x - p0.x, ey = p1.y - p0.y, el = Math.hypot(ex, ey) || 1;
      var dx = ex / el, dy = ey / el, nx = -dy, ny = dx;
      var fallback = { px: p0.x, py: p0.y, dx: dx, dy: dy };
      var step = Math.max(2, el / 150), samples = 0;
      var sw2 = 0, sxm = 0, sym = 0, pts = [];
      for (var s = el * 0.1; s <= el * 0.9; s += step) {
        samples++;
        var bx = p0.x + dx * s, by = p0.y + dy * s;
        var bestOff = 0, bestVal = 0;
        for (var off = -4; off <= 4; off++) {
          var px = Math.round(bx + nx * off), py = Math.round(by + ny * off);
          if (px < 0 || py < 0 || px >= ctx.w || py >= ctx.h) continue;
          var mv = ctx.mag[py * ctx.w + px];
          if (mv > bestVal) { bestVal = mv; bestOff = off; }
        }
        if (bestVal > ctx.edgeThr * 0.9) {
          var wgt = Math.min(bestVal, 140);
          var fx = bx + nx * bestOff, fy = by + ny * bestOff;
          pts.push(fx, fy, wgt);
          sw2 += wgt; sxm += fx * wgt; sym += fy * wgt;
        }
      }
      if (pts.length / 3 < Math.max(12, samples * 0.35) || !sw2) { lines.push(fallback); continue; }
      var mx = sxm / sw2, my = sym / sw2;
      var sxx = 0, sxy = 0, syy = 0;
      for (var j = 0; j < pts.length; j += 3) {
        var ddx = pts[j] - mx, ddy = pts[j + 1] - my, ww = pts[j + 2];
        sxx += ww * ddx * ddx; sxy += ww * ddx * ddy; syy += ww * ddy * ddy;
      }
      var ang = 0.5 * Math.atan2(2 * sxy, sxx - syy);
      var fdx = Math.cos(ang), fdy = Math.sin(ang);
      if (fdx * dx + fdy * dy < 0) { fdx = -fdx; fdy = -fdy; }
      var devDeg = Math.acos(Q.clamp(fdx * dx + fdy * dy, -1, 1)) * 180 / Math.PI;
      var distLine = Math.abs((mx - p0.x) * nx + (my - p0.y) * ny);
      if (devDeg > 7 || distLine > 5) { lines.push(fallback); continue; }
      lines.push({ px: mx, py: my, dx: fdx, dy: fdy });
    }
    var corners = [];
    for (i = 0; i < 4; i++) {
      var corner = lineIntersect(lines[(i + 3) % 4], lines[i]);
      if (!corner) return cand;
      corners.push(corner);
    }
    var ordered = Q.orderCorners(corners);
    for (i = 0; i < 4; i++) {
      if (Math.hypot(ordered[i].x - q[i].x, ordered[i].y - q[i].y) > diag * 0.035) return cand;
    }
    var refined = scoreCandidate(corners, cand.fill * polyArea(cand.quad), ctx);
    if (!refined) return cand;
    refined.score *= (cand.weight || 1); refined.weight = cand.weight || 1; refined.ctx = ctx;
    return refined.score >= cand.score - 0.015 ? refined : cand;
  }
  /* Ứng viên từ đường thẳng Hough: điểm cạnh Sobel mạnh bỏ phiếu
     (theta, rho); lấy các đường trội, ghép 2 cặp gần song song và gần
     vuông góc với nhau, giao điểm thành tứ giác. Bắt được mép giấy khi
     vùng sáng bị bóng/đồ vật cắt vụn mà ứng viên vùng bỏ sót. Mọi ứng
     viên vẫn qua cùng scoreCandidate/cổng hợp lệ, trọng số 0,97 —
     thấp hơn ứng viên vùng một chút. */
  function houghCandidates(ctx, darkCtx, sortedMag) {
    var w = ctx.w, h = ctx.h, diag = Math.hypot(w, h);
    var strongThr = Math.max(22, percentile(sortedMag, 0.93));
    var gridStep = w * h > 200000 ? 2 : 1;
    var pts = [];
    for (var y = 1; y < h - 1; y += gridStep) for (var x = 1; x < w - 1; x += gridStep) {
      var mv = ctx.mag[y * w + x];
      if (mv > strongThr) pts.push(x, y, Math.min(mv, 120) / 60);
    }
    var nPts = pts.length / 3;
    if (nPts < 120) return [];
    var stride = Math.max(1, Math.floor(nPts / 7000));
    var nTheta = 90, rhoStep = 2, nRho = Math.ceil(2 * diag / rhoStep) + 1;
    var cosT = new Float64Array(nTheta), sinT = new Float64Array(nTheta);
    for (var ti = 0; ti < nTheta; ti++) {
      var th = ti * Math.PI / nTheta;
      cosT[ti] = Math.cos(th); sinT[ti] = Math.sin(th);
    }
    var acc = new Float32Array(nTheta * nRho), maxVote = 0;
    for (var pi = 0; pi < nPts; pi += stride) {
      var px = pts[pi * 3], py = pts[pi * 3 + 1], pw = pts[pi * 3 + 2];
      for (ti = 0; ti < nTheta; ti++) {
        var rhoBin = Math.round((px * cosT[ti] + py * sinT[ti] + diag) / rhoStep);
        var cell = ti * nRho + rhoBin;
        acc[cell] += pw;
        if (acc[cell] > maxVote) maxVote = acc[cell];
      }
    }
    if (!maxVote) return [];
    var cells = [];
    var voteThr = maxVote * 0.32;
    for (var ci = 0; ci < acc.length; ci++) {
      if (acc[ci] > voteThr) cells.push(ci);
    }
    cells.sort(function (a, b) { return acc[b] - acc[a]; });
    var lines = [];
    for (var k = 0; k < cells.length && lines.length < 12; k++) {
      var tIdx = Math.floor(cells[k] / nRho);
      var rho = (cells[k] % nRho) * rhoStep - diag;
      var thetaDeg = tIdx * 180 / nTheta;
      var suppressed = lines.some(function (l) {
        var d = Math.abs(l.thetaDeg - thetaDeg), r2 = rho;
        if (d > 90) { d = 180 - d; r2 = -rho; }
        return d <= 6 && Math.abs(l.rho - r2) <= 14;
      });
      if (!suppressed) {
        lines.push({
          thetaDeg: thetaDeg, rho: rho, votes: acc[cells[k]],
          cos: cosT[tIdx], sin: sinT[tIdx]
        });
      }
    }
    if (lines.length < 4) return [];
    var pairList = [], a, b;
    for (a = 0; a < lines.length; a++) for (b = a + 1; b < lines.length; b++) {
      var dth = Math.abs(lines[a].thetaDeg - lines[b].thetaDeg), rhoB = lines[b].rho;
      if (dth > 90) { dth = 180 - dth; rhoB = -rhoB; }
      if (dth > 14) continue;
      var sep = Math.abs(lines[a].rho - rhoB);
      if (sep < Math.min(w, h) * 0.22 || sep > diag * 1.05) continue;
      pairList.push({
        i: a, j: b, thetaDeg: lines[a].thetaDeg,
        votes: lines[a].votes + lines[b].votes
      });
    }
    pairList.sort(function (p, q2) { return q2.votes - p.votes; });
    pairList = pairList.slice(0, 20);
    var combos = [];
    for (a = 0; a < pairList.length; a++) for (b = a + 1; b < pairList.length; b++) {
      var p1 = pairList[a], p2 = pairList[b];
      if (p1.i === p2.i || p1.i === p2.j || p1.j === p2.i || p1.j === p2.j) continue;
      var dd = Math.abs(p1.thetaDeg - p2.thetaDeg) % 180;
      if (dd > 90) dd = 180 - dd;
      if (dd < 58) continue;
      combos.push({ p1: p1, p2: p2, votes: p1.votes + p2.votes });
    }
    combos.sort(function (p, q2) { return q2.votes - p.votes; });
    var intersect = function (l1, l2) {
      var det = l1.cos * l2.sin - l2.cos * l1.sin;
      if (Math.abs(det) < 1e-6) return null;
      return {
        x: (l1.rho * l2.sin - l2.rho * l1.sin) / det,
        y: (l2.rho * l1.cos - l1.rho * l2.cos) / det
      };
    };
    var out = [], seen = {};
    for (k = 0; k < Math.min(combos.length, 220); k++) {
      var c1 = combos[k].p1, c2 = combos[k].p2;
      var quad = [
        intersect(lines[c1.i], lines[c2.i]), intersect(lines[c1.i], lines[c2.j]),
        intersect(lines[c1.j], lines[c2.j]), intersect(lines[c1.j], lines[c2.i])
      ];
      if (quad.some(function (p) {
        return !p || p.x < -w * 0.03 || p.x > w * 1.03 || p.y < -h * 0.03 || p.y > h * 1.03;
      })) continue;
      var key = Q.orderCorners(quad).map(function (p) {
        return Math.round(p.x / 8) + ':' + Math.round(p.y / 8);
      }).join('|');
      if (seen[key]) continue;
      seen[key] = 1;
      var cand = scoreCandidate(quad, 0, ctx);
      var usedCtx = ctx;
      if (!cand && darkCtx) { cand = scoreCandidate(quad, 0, darkCtx); usedCtx = darkCtx; }
      if (cand) {
        cand.score *= 0.97; cand.weight = 0.97; cand.ctx = usedCtx; cand.source = 'hough';
        out.push(cand);
      }
    }
    return out;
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
            if (cand) { cand.score *= weight; cand.weight = weight; cand.ctx = ctx; candidates.push(cand); }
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
          if (cand) { cand.score *= 0.94; cand.weight = 0.94; cand.ctx = eCtx; candidates.push(cand); }
        });
      });
      }
      /* Ứng viên Hough luôn chạy: mép thẳng dài là dấu hiệu giấy mạnh nhất
         khi vùng sáng bị cắt vụn; chi phí thấp nhờ lấy mẫu điểm cạnh. */
      var hCtx = { g: g, mag: mag, w: w, h: h, thr: thr, bright: true, edgeThr: edgeThr };
      var hDarkCtx = { g: g, mag: mag, w: w, h: h, thr: thr, bright: false, edgeThr: edgeThr };
      candidates = candidates.concat(houghCandidates(hCtx, hDarkCtx, sortedMag));
      if (!candidates.length) return null;
      candidates.sort(function (a, b) { return b.score - a.score; });
      var best = candidates[0];
      if (best.score < 0.5) return null;
      best = refineQuad(best, best.ctx);
      best = refineQuadTLS(best, best.ctx);
      best = refineQuadTLS(best, best.ctx);
      if (best.score < 0.48) return null;
      /* Nới tứ giác ra ngoài 0,4% quanh tâm: cạnh dò được nằm hơi trong
         mép giấy do làm mờ, nới nhẹ để không cắt mất viền trang. */
      var ccx = 0, ccy = 0;
      best.quad.forEach(function (p) { ccx += p.x; ccy += p.y; });
      ccx /= 4; ccy /= 4;
      return {
        corners: best.quad.map(function (p) {
          return {
            x: Q.clamp((ccx + (p.x - ccx) * 1.004) / w, 0, 1),
            y: Q.clamp((ccy + (p.y - ccy) * 1.004) / h, 0, 1)
          };
        }),
        score: Math.round(best.score * 1000) / 1000,
        areaRatio: Math.round(best.areaRatio * 1000) / 1000,
        angles: best.angles.map(function (a) { return Math.round(a); }),
        edgeSupport: Math.round(best.edgeSupport * 100) / 100,
        source: best.source || 'region'
      };
    } catch (e) { return null; }
  };
  /* Dò tài liệu trên canvas/ảnh/video -> {corners, score,...} hoặc null */
  Q.detectDocument = function (source, sw, sh) {
    try {
      var scale = Math.min(1, ((arguments[3] && arguments[3].maxSide) || 640) / Math.max(sw, sh));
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

  /* ================= Nắn phối cảnh thật (homography) =================
     Giải hệ 8 ẩn DLT ánh xạ hình chữ nhật đích -> 4 góc nguồn, rồi ánh xạ
     ngược từng pixel đích về nguồn + nội suy song tuyến tính. Khác cách
     nội suy theo cạnh trái/phải cũ (không phải phép chiếu phối cảnh, trang
     nghiêng mạnh bị méo chữ): homography giữ đường thẳng thẳng và tỉ lệ
     phối cảnh đúng như CamScanner. */
  function solveHomography(dst, src) {
    /* dst/src: 4 điểm tương ứng. Trả [h0..h7] với h8 = 1, hoặc null. */
    var A = [], i;
    for (i = 0; i < 4; i++) {
      var x = dst[i].x, y = dst[i].y, X = src[i].x, Y = src[i].y;
      A.push([x, y, 1, 0, 0, 0, -X * x, -X * y, X]);
      A.push([0, 0, 0, x, y, 1, -Y * x, -Y * y, Y]);
    }
    for (var col = 0; col < 8; col++) {
      var piv = col, best = Math.abs(A[col][col]);
      for (i = col + 1; i < 8; i++) {
        if (Math.abs(A[i][col]) > best) { best = Math.abs(A[i][col]); piv = i; }
      }
      if (best < 1e-12) return null;
      if (piv !== col) { var tmp = A[col]; A[col] = A[piv]; A[piv] = tmp; }
      var d = A[col][col];
      for (i = col; i < 9; i++) A[col][i] /= d;
      for (var r = 0; r < 8; r++) {
        if (r === col) continue;
        var f = A[r][col];
        if (!f) continue;
        for (i = col; i < 9; i++) A[r][i] -= f * A[col][i];
      }
    }
    return A.map(function (row) { return row[8]; });
  }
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
    var dstRect = [
      { x: 0, y: 0 }, { x: outW - 1, y: 0 },
      { x: outW - 1, y: outH - 1 }, { x: 0, y: outH - 1 }
    ];
    var H = solveHomography(dstRect, px);
    var tl = px[0], tr = px[1], br = px[2], bl = px[3];
    for (var y = 0; y < outH; y++) {
      var v = outH === 1 ? 0 : y / (outH - 1);
      var lx = tl.x + (bl.x - tl.x) * v, ly = tl.y + (bl.y - tl.y) * v;
      var rx = tr.x + (br.x - tr.x) * v, ry = tr.y + (br.y - tr.y) * v;
      for (var x = 0; x < outW; x++) {
        var sx, sy;
        if (H) {
          var den = H[6] * x + H[7] * y + 1;
          sx = (H[0] * x + H[1] * y + H[2]) / den;
          sy = (H[3] * x + H[4] * y + H[5]) / den;
        } else {
          /* Dự phòng khi tứ giác suy biến: nội suy song tuyến tính cũ */
          var u = outW === 1 ? 0 : x / (outW - 1);
          sx = lx + (rx - lx) * u; sy = ly + (ry - ly) * u;
        }
        sx = sx < 0 ? 0 : sx > sw - 1 ? sw - 1 : sx;
        sy = sy < 0 ? 0 : sy > sh - 1 ? sh - 1 : sy;
        var x0 = Math.floor(sx), y0 = Math.floor(sy);
        var x1 = Math.min(sw - 1, x0 + 1), y1 = Math.min(sh - 1, y0 + 1);
        var fx = sx - x0, fy = sy - y0;
        var i00 = (y0 * sw + x0) * 4, i10 = (y0 * sw + x1) * 4;
        var i01 = (y1 * sw + x0) * 4, i11 = (y1 * sw + x1) * 4;
        var oi = (y * outW + x) * 4;
        var w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy);
        var w01 = (1 - fx) * fy, w11 = fx * fy;
        od[oi] = sData[i00] * w00 + sData[i10] * w10 + sData[i01] * w01 + sData[i11] * w11;
        od[oi + 1] = sData[i00 + 1] * w00 + sData[i10 + 1] * w10 + sData[i01 + 1] * w01 + sData[i11 + 1] * w11;
        od[oi + 2] = sData[i00 + 2] * w00 + sData[i10 + 2] * w10 + sData[i01 + 2] * w01 + sData[i11 + 2] * w11;
        od[oi + 3] = 255;
      }
    }
    octx.putImageData(oImg, 0, 0);
    return out;
  };

  /* ================= Bộ màu ================= */
  /* "Giấy trắng" (mặc định, kiểu CamScanner): ước lượng bản đồ nền chiếu
     sáng trên ảnh thu nhỏ (cạnh dài ~88px, lấy mẫu ở phân vị sáng ~72%
     trong mỗi ô để chữ/mực không kéo nền xuống, làm mờ hộp nhiều lượt),
     rồi chia từng kênh cho nền tương ứng — khử ám vàng, bóng đổ, vệt
     sáng tối không đều, đưa nền giấy về gần trắng 252 mà vẫn giữ tỉ lệ
     màu của dấu/mực màu. Sau đó đường cong chữ S nhẹ đậm chữ, và unsharp
     mask trên thang xám cho chữ sắc như bản scan. Hệ số chia + đường cong
     tra bảng LUT, nền nội suy theo hàng nên trang 2000px vẫn nhanh. */
  function paperFilter(imgData, k) {
    var w = imgData.width, h = imgData.height, d = imgData.data;
    var scale = Math.min(1, 88 / Math.max(w, h));
    var sw = Math.max(4, Math.round(w * scale)), sh = Math.max(4, Math.round(h * scale));
    var bg = new Float32Array(sw * sh * 3);
    var samples = [], si, sx, sy;
    for (sy = 0; sy < sh; sy++) for (sx = 0; sx < sw; sx++) {
      samples.length = 0;
      for (var oy = 0; oy < 4; oy++) for (var ox = 0; ox < 4; ox++) {
        var px = Math.min(w - 1, Math.floor((sx + (ox + 0.5) / 4) * w / sw));
        var py = Math.min(h - 1, Math.floor((sy + (oy + 0.5) / 4) * h / sh));
        var idx = (py * w + px) * 4;
        samples.push({
          lum: 0.299 * d[idx] + 0.587 * d[idx + 1] + 0.114 * d[idx + 2],
          r: d[idx], g: d[idx + 1], b: d[idx + 2]
        });
      }
      samples.sort(function (a, b) { return a.lum - b.lum; });
      var pick = samples[Math.floor(0.72 * (samples.length - 1))];
      var bi = (sy * sw + sx) * 3;
      bg[bi] = pick.r; bg[bi + 1] = pick.g; bg[bi + 2] = pick.b;
    }
    /* Làm mờ hộp bản đồ nền, 3 lượt ngang+dọc */
    var radius = Math.max(1, Math.round(Math.min(sw, sh) / 18));
    var tmpBg = new Float32Array(bg.length);
    for (var pass = 0; pass < 3; pass++) {
      var x, y, i, ch, sum, n;
      for (y = 0; y < sh; y++) for (x = 0; x < sw; x++) for (ch = 0; ch < 3; ch++) {
        sum = 0; n = 0;
        for (i = -radius; i <= radius; i++) {
          sum += bg[(y * sw + Q.clamp(x + i, 0, sw - 1)) * 3 + ch]; n++;
        }
        tmpBg[(y * sw + x) * 3 + ch] = sum / n;
      }
      for (y = 0; y < sh; y++) for (x = 0; x < sw; x++) for (ch = 0; ch < 3; ch++) {
        sum = 0; n = 0;
        for (i = -radius; i <= radius; i++) {
          sum += tmpBg[(Q.clamp(y + i, 0, sh - 1) * sw + x) * 3 + ch]; n++;
        }
        bg[(y * sw + x) * 3 + ch] = sum / n;
      }
    }
    /* LUT hệ số chia theo giá trị nền + LUT đường cong chữ S */
    var alpha = Q.clamp(0.88 * k, 0.35, 1);
    var factorLUT = new Float32Array(256), curveLUT = new Uint8ClampedArray(256);
    var sCurve = Math.min(1.25, 0.85 * k);
    for (i = 0; i < 256; i++) {
      factorLUT[i] = Math.min(2.4, Math.pow(252 / Math.max(i, 36), alpha));
      var t = i / 255;
      curveLUT[i] = Q.clamp((t + sCurve * (t - 0.5) * t * (1 - t)) * 255, 0, 255);
    }
    /* Ánh xạ x -> vị trí trong bản đồ nền, tính một lần */
    var x0s = new Int32Array(w), txs = new Float32Array(w);
    for (x = 0; x < w; x++) {
      var fx = Q.clamp((x + 0.5) * sw / w - 0.5, 0, sw - 1);
      x0s[x] = Math.min(sw - 2, Math.floor(fx));
      txs[x] = fx - x0s[x];
      if (sw === 1) { x0s[x] = 0; txs[x] = 0; }
    }
    var gray = new Float32Array(w * h);
    var rowTop = new Float32Array(w * 3), rowBot = new Float32Array(w * 3);
    var bgRow = new Float32Array(w * 3), cachedY0 = -1;
    var fillRow = function (smallY, dest) {
      for (var xx = 0; xx < w; xx++) {
        var a = (smallY * sw + x0s[xx]) * 3, b2 = a + 3, tx = txs[xx];
        dest[xx * 3] = bg[a] + (bg[b2] - bg[a]) * tx;
        dest[xx * 3 + 1] = bg[a + 1] + (bg[b2 + 1] - bg[a + 1]) * tx;
        dest[xx * 3 + 2] = bg[a + 2] + (bg[b2 + 2] - bg[a + 2]) * tx;
      }
    };
    for (y = 0; y < h; y++) {
      var fy = Q.clamp((y + 0.5) * sh / h - 0.5, 0, sh - 1);
      var y0 = sh === 1 ? 0 : Math.min(sh - 2, Math.floor(fy));
      var ty = sh === 1 ? 0 : fy - y0;
      if (y0 !== cachedY0) {
        fillRow(y0, rowTop);
        fillRow(Math.min(sh - 1, y0 + 1), rowBot);
        cachedY0 = y0;
      }
      for (x = 0; x < w * 3; x++) bgRow[x] = rowTop[x] + (rowBot[x] - rowTop[x]) * ty;
      var rowBase = y * w;
      for (x = 0; x < w; x++) {
        var di = (rowBase + x) * 4, bj = x * 3, bv, vv;
        bv = bgRow[bj]; vv = d[di] * factorLUT[bv <= 0 ? 0 : bv >= 255 ? 255 : (bv + 0.5) | 0];
        d[di] = curveLUT[vv >= 255 ? 255 : (vv + 0.5) | 0];
        bv = bgRow[bj + 1]; vv = d[di + 1] * factorLUT[bv <= 0 ? 0 : bv >= 255 ? 255 : (bv + 0.5) | 0];
        d[di + 1] = curveLUT[vv >= 255 ? 255 : (vv + 0.5) | 0];
        bv = bgRow[bj + 2]; vv = d[di + 2] * factorLUT[bv <= 0 ? 0 : bv >= 255 ? 255 : (bv + 0.5) | 0];
        d[di + 2] = curveLUT[vv >= 255 ? 255 : (vv + 0.5) | 0];
        gray[rowBase + x] = 0.299 * d[di] + 0.587 * d[di + 1] + 0.114 * d[di + 2];
      }
    }
    /* Sauvola + làm đậm mực (kiểu CamScanner): ngưỡng thích ứng cục bộ
       T = m * (1 + k*(s/R - 1)) trên ảnh tích phân. Pixel dưới ngưỡng là
       mực -> đậm thêm; trên ngưỡng là giấy -> đẩy về trắng. Trộn mềm theo
       khoảng cách tới ngưỡng và giữ tỉ lệ màu (dấu đỏ/mực xanh còn màu),
       không nhị phân cứng như bộ lọc Đen trắng. */
    (function sauvolaRefine() {
      var radius = Math.max(8, Math.min(26, Math.round(Math.min(w, h) / 42)));
      var iw = w + 1;
      var integral = new Float64Array(iw * (h + 1));
      var integralSq = new Float64Array(iw * (h + 1));
      var xx, yy;
      for (yy = 0; yy < h; yy++) {
        var rowSum = 0, rowSq = 0;
        for (xx = 0; xx < w; xx++) {
          var gv = gray[yy * w + xx];
          rowSum += gv; rowSq += gv * gv;
          integral[(yy + 1) * iw + xx + 1] = integral[yy * iw + xx + 1] + rowSum;
          integralSq[(yy + 1) * iw + xx + 1] = integralSq[yy * iw + xx + 1] + rowSq;
        }
      }
      var rectSum = function (table, x0, y0, x1, y1) {
        return table[y1 * iw + x1] - table[y0 * iw + x1] - table[y1 * iw + x0] + table[y0 * iw + x0];
      };
      var kSau = 0.32, strength = Q.clamp(0.75 * k, 0.3, 1);
      for (yy = 0; yy < h; yy++) {
        var y0 = Math.max(0, yy - radius), y1 = Math.min(h, yy + radius + 1);
        for (xx = 0; xx < w; xx++) {
          var x0 = Math.max(0, xx - radius), x1 = Math.min(w, xx + radius + 1);
          var n = (x1 - x0) * (y1 - y0);
          var mean = rectSum(integral, x0, y0, x1, y1) / n;
          var variance = Math.max(0, rectSum(integralSq, x0, y0, x1, y1) / n - mean * mean);
          var std = Math.sqrt(variance);
          var thr = mean * (1 + kSau * (std / 128 - 1));
          var idx = yy * w + xx, g0 = gray[idx];
          var dist = (g0 - thr) / 42; /* âm = mực, dương = giấy */
          var target;
          if (dist < 0) {
            var inkAmt = Math.min(1, -dist) * strength;
            target = g0 * (1 - 0.42 * inkAmt);
          } else {
            var paperAmt = Math.min(1, dist) * strength;
            target = g0 + (Math.min(255, g0 * 1.03 + 7) - g0) * paperAmt;
          }
          if (Math.abs(target - g0) < 1.5) continue;
          var ratio = Q.clamp(target / Math.max(g0, 1), 0.35, 1.6);
          var dj = idx * 4;
          d[dj] = Q.clamp(d[dj] * ratio, 0, 255);
          d[dj + 1] = Q.clamp(d[dj + 1] * ratio, 0, 255);
          d[dj + 2] = Q.clamp(d[dj + 2] * ratio, 0, 255);
          gray[idx] = target;
        }
      }
    })();
    /* Unsharp mask nhẹ trên thang xám: trừ bản mờ hộp bán kính 2
       (cửa sổ trượt O(n)), kẹp đóng góp để tránh quầng halo. */
    var amount = Q.clamp(0.38 * k, 0, 0.6), r2 = 2, win = 2 * r2 + 1;
    var blurTmp = new Float32Array(w * h), blur = new Float32Array(w * h);
    for (y = 0; y < h; y++) {
      var base = y * w, ssum = 0;
      for (i = -r2; i <= r2; i++) ssum += gray[base + Q.clamp(i, 0, w - 1)];
      for (x = 0; x < w; x++) {
        blurTmp[base + x] = ssum / win;
        ssum += gray[base + Q.clamp(x + r2 + 1, 0, w - 1)] - gray[base + Q.clamp(x - r2, 0, w - 1)];
      }
    }
    for (x = 0; x < w; x++) {
      var vsum = 0;
      for (i = -r2; i <= r2; i++) vsum += blurTmp[Q.clamp(i, 0, h - 1) * w + x];
      for (y = 0; y < h; y++) {
        blur[y * w + x] = vsum / win;
        vsum += blurTmp[Q.clamp(y + r2 + 1, 0, h - 1) * w + x] - blurTmp[Q.clamp(y - r2, 0, h - 1) * w + x];
      }
    }
    for (i = 0; i < w * h; i++) {
      var diff = Q.clamp((gray[i] - blur[i]) * amount, -28, 28);
      if (Math.abs(diff) < 1) continue;
      var dj = i * 4;
      d[dj] = Q.clamp(d[dj] + diff, 0, 255);
      d[dj + 1] = Q.clamp(d[dj + 1] + diff, 0, 255);
      d[dj + 2] = Q.clamp(d[dj + 2] + diff, 0, 255);
    }
    return imgData;
  }
  function applyFilterData(imgData, filter, k) {
    var d = imgData.data, n = d.length;
    if (filter === 'original') return imgData;
    if (filter === 'paper') return paperFilter(imgData, k);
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
      corners: Q.fullCorners(), filter: 'paper', intensity: 'medium',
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
  /* Tạo trang từ một Blob ảnh: DÒ LẠI final trên ảnh đã chụp/nhập
     (AI + cổ điển, chọn ứng viên qua cổng) -> nắn -> lọc Giấy trắng.
     Góc live/khung cố định từ camera chỉ là dự phòng khi dò final không
     chắc; không chắc nữa thì dùng khung mặc định + gắn dấu sửa sau. */
  Q.pageFromImageBlob = function (blob, opts) {
    opts = opts || {};
    return Q.loadImage(blob).then(function (img) {
      var w = img.naturalWidth, h = img.naturalHeight;
      var detectP = opts.noDetect
        ? Promise.resolve(null)
        : (Q.detectFinal ? Q.detectFinal(img, w, h)
          : Promise.resolve(Q.detectDocument(img, w, h)));
      return detectP.then(function (found) {
        var corners, needsCrop = false, score = 0, source = null;
        if (opts.noDetect) {
          corners = Q.fullCorners();
        } else if (found && found.corners) {
          corners = found.corners; score = found.score; source = found.source;
          needsCrop = source === 'fullframe';
        } else if (opts.corners && Q.quadLooksValid(opts.corners)) {
          corners = opts.corners; score = 0.6; source = opts.cornerSource || 'live';
          needsCrop = source !== 'guide';
        } else {
          corners = Q.insetCorners(0.06);
          needsCrop = true;
        }
        var warpedRaw = Q.warpCanvas(img, corners);
        Q.releaseImage(img);
        /* Nắn xong vẫn nghiêng (sách mở chiếm hết khung) thì tự xoay thẳng */
        var straight = opts.noDetect ? { canvas: warpedRaw, appliedDeg: 0 } : Q.deskewCanvas(warpedRaw);
        var warped = straight.canvas;
        /* Trang tỉ lệ gần A4 thì chuẩn hóa khổ xuất A4 */
        var metrics = Q.quadMetrics ? Q.quadMetrics(corners) : null;
        var paper = (metrics && metrics.aspect >= 1.25 && metrics.aspect <= 1.62)
          ? { type: 'a4', wMm: 210, hMm: 297 }
          : { type: 'keep', wMm: 210, hMm: 297 };
        /* Ảnh gốc thu nhỏ nếu quá lớn để nhẹ bộ nhớ, vẫn đủ nắn lại */
        return normalizeOriginal(blob).then(function (origBlob) {
          return Q.canvasBlob(warped, 'image/jpeg', 0.9).then(function (warpedBlob) {
            var page = Q.newPage({
              originalBlob: origBlob, warpedBlob: warpedBlob, corners: corners,
              skewDeg: straight.appliedDeg, needsCrop: needsCrop,
              detectScore: score, detectSource: source, paper: paper,
              filter: opts.filter || 'paper', intensity: opts.intensity || 'medium'
            });
            return Q.renderPage(page).then(function () { return page; });
          });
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
