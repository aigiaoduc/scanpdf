/* Quét Tài Liệu — camera ưu tiên QUÉT TỰ ĐỘNG (v1.4.0)
   Dò mép live trong Web Worker: AI DocAligner là chính, cổ điển dự phòng.
   Tự chụp chỉ khi khung qua cổng hình học + chất lượng (nét/chói/tối),
   đứng yên dung sai chặt 0,022 suốt 800ms. Chụp xong dò LẠI final trên
   ảnh đã chụp (ở pageFromImageBlob), không dùng góc live cũ để nắn.
   Không bắt chắc được thì hiện khung cố định A4 để căn giấy và chụp cắt
   theo khung — quét hàng loạt không bị chặn chỉnh tay từng trang. */
(function () {
  'use strict';
  var Q = window.Q;
  var stream = null, track = null, torchOn = false;
  var shots = [];
  var ctx = {};
  var detectTimer = null, detecting = false, capturing = false;
  var smoothQuad = null, goodFrames = 0, stableSince = 0, lastShotAt = 0;
  var needMove = false, shotQuad = null, shotSignature = null, needMoveSince = 0;
  var lastBestAt = 0, guideMode = false, openedAt = 0;

  function el(id) { return Q.$(id); }
  function setHint(t) { el('#cam-hint').textContent = t; }
  function updateBatchUI() {
    var batch = el('#cam-batch').checked;
    var count = el('#cam-batch-count');
    count.hidden = !(batch || shots.length);
    count.textContent = 'Đã chụp ' + shots.length + ' trang';
    el('#cam-done').hidden = !shots.length;
    el('#cam-done-ph').hidden = shots.length > 0;
    var lbl = el('#cam-done-label');
    if (lbl) lbl.textContent = shots.length ? 'Xong (' + shots.length + ' trang)' : 'Xong';
  }
  function idleHint() {
    if (guideMode) return 'Căn tờ giấy vào khung A4 rồi bấm chụp nhé';
    return el('#cam-auto').checked
      ? 'Đưa giấy vào khung, giữ yên — em tự chụp'
      : 'Đưa giấy vào khung, giữ máy thẳng và đủ sáng';
  }

  Q.openCamera = function (opts) {
    opts = opts || {};
    ctx = { targetDoc: opts.targetDoc || null, folderId: opts.folderId || null };
    shots = []; capturing = false; detecting = false;
    smoothQuad = null; goodFrames = 0; stableSince = 0;
    needMove = false; shotQuad = null; shotSignature = null;
    guideMode = false; openedAt = Date.now(); lastBestAt = 0;
    Q.showView('camera');
    el('#cam-error').hidden = true;
    el('#cam-shutter').disabled = false;
    var guideToggle = el('#cam-guide-toggle');
    if (guideToggle) guideToggle.checked = false;
    updateBatchUI();
    layoutGuide();
    if (Q.warmAI && Q.aiState !== 'ready') {
      Q.warmAI(function (ratio) {
        if (ratio < 1 && stream) {
          setHint('Đang tải mô hình AI bắt mép lần đầu… ' + Math.round(ratio * 100) + '%');
        } else if (ratio >= 1 && stream && !smoothQuad) {
          setHint(idleHint());
        }
      });
    }
    startStream();
  };

  function startStream() {
    stopStream();
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      showError('Thiết bị hoặc trình duyệt này chưa hỗ trợ mở camera trực tiếp.');
      return;
    }
    var hi = Q.settings.hires;
    var constraints = {
      video: {
        facingMode: { ideal: 'environment' },
        width: { ideal: hi ? 1920 : 1280 },
        height: { ideal: hi ? 1080 : 720 }
      },
      audio: false
    };
    setHint('Đang mở camera…');
    navigator.mediaDevices.getUserMedia(constraints).then(function (s) {
      stream = s;
      track = s.getVideoTracks()[0] || null;
      var video = el('#cam-video');
      video.srcObject = s;
      return video.play().catch(function () {});
    }).then(function () {
      setHint(Q.aiState === 'loading'
        ? 'Đang tải mô hình AI bắt mép lần đầu…'
        : idleHint());
      setupTorch();
      setupFocus();
      layoutGuide();
      startAutoDetect();
    }).catch(function (err) {
      var name = err && err.name;
      if (name === 'NotAllowedError' || name === 'SecurityError') {
        showError('Thầy cô chưa cho phép dùng camera. Hãy bấm biểu tượng khóa trên thanh địa chỉ để cấp quyền, hoặc nhập ảnh có sẵn.');
      } else if (name === 'NotFoundError' || name === 'OverconstrainedError') {
        showError('Máy này không có camera phù hợp. Thầy cô nhập ảnh có sẵn giúp em nhé.');
      } else {
        showError('Chưa mở được camera. Thầy cô thử lại hoặc nhập ảnh có sẵn nhé.');
      }
    });
  }
  function showError(msg) {
    el('#cam-error-text').textContent = msg;
    el('#cam-error').hidden = false;
    el('#cam-shutter').disabled = true;
    setHint('Camera chưa sẵn sàng');
  }
  function setupTorch() {
    var btn = el('#cam-torch');
    torchOn = false;
    btn.hidden = true;
    try {
      var caps = track && track.getCapabilities ? track.getCapabilities() : {};
      if (caps && caps.torch) btn.hidden = false;
    } catch (e) { /* không hỗ trợ */ }
  }
  function setupFocus() {
    try {
      var caps = track && track.getCapabilities ? track.getCapabilities() : {};
      if (caps && caps.focusMode && caps.focusMode.indexOf('continuous') >= 0 && track.applyConstraints) {
        track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(function () {});
      }
    } catch (e) { /* Safari không hỗ trợ, bỏ qua */ }
  }
  function stopStream() {
    if (detectTimer) { clearTimeout(detectTimer); detectTimer = null; }
    if (stream) stream.getTracks().forEach(function (t) { t.stop(); });
    stream = null; track = null; torchOn = false;
    var video = el('#cam-video');
    if (video) video.srcObject = null;
    var poly = el('#cam-quad-poly');
    if (poly) poly.setAttribute('points', '');
  }
  Q.closeCamera = function (goBack) {
    stopStream();
    if (goBack !== false && Q.showView) Q.showView(ctx.targetDoc ? 'editor' : 'home');
  };

  /* Ánh xạ tọa độ: video object-fit:cover bị cắt hai bên/trên dưới so với
     màn hình. Tính vùng video đang nhìn thấy để vẽ khung đúng chỗ và
     chụp đúng vùng người dùng đã căn. */
  function visibleRect() {
    var video = el('#cam-video');
    var stage = video.parentElement;
    var sw = stage.clientWidth, sh = stage.clientHeight;
    var vw = video.videoWidth, vh = video.videoHeight;
    if (!sw || !sh || !vw || !vh) return null;
    var scale = Math.max(sw / vw, sh / vh);
    var dispW = vw * scale, dispH = vh * scale;
    var offX = (sw - dispW) / 2, offY = (sh - dispH) / 2;
    return {
      stageW: sw, stageH: sh, vw: vw, vh: vh, scale: scale, offX: offX, offY: offY,
      sx: Math.max(0, -offX / scale), sy: Math.max(0, -offY / scale),
      sw2: Math.min(vw, sw / scale), sh2: Math.min(vh, sh / scale)
    };
  }

  /* Khung cố định A4: tỉ lệ 1:1,414, chiếm ~82% chiều nhỏ của sân khấu */
  function guideRect() {
    var video = el('#cam-video');
    var stage = video.parentElement;
    var sw = stage.clientWidth, sh = stage.clientHeight;
    if (!sw || !sh) return null;
    var h = Math.min(sh * 0.84, sw * 0.9 * 1.414);
    var w = h / 1.414;
    if (w > sw * 0.92) { w = sw * 0.92; h = w * 1.414; }
    return { x: (sw - w) / 2, y: (sh - h) / 2, w: w, h: h, stageW: sw, stageH: sh };
  }
  function layoutGuide() {
    var guide = el('#cam-guide');
    var r = guideRect();
    if (!guide || !r) return;
    guide.style.left = r.x + 'px';
    guide.style.top = r.y + 'px';
    guide.style.width = r.w + 'px';
    guide.style.height = r.h + 'px';
    guide.style.right = 'auto';
    guide.style.bottom = 'auto';
    guide.classList.toggle('active', guideMode);
    var label = el('#cam-guide-label');
    if (label) label.hidden = !guideMode;
  }
  function guideCorners() {
    var vr = visibleRect(), r = guideRect();
    if (!vr || !r) return null;
    var pts = [
      { x: r.x, y: r.y }, { x: r.x + r.w, y: r.y },
      { x: r.x + r.w, y: r.y + r.h }, { x: r.x, y: r.y + r.h }
    ];
    /* Tọa độ sân khấu -> tọa độ chuẩn hóa của vùng video đang nhìn thấy */
    return pts.map(function (p) {
      var vx = (p.x - vr.offX) / vr.scale;
      var vy = (p.y - vr.offY) / vr.scale;
      return {
        x: Q.clamp((vx - vr.sx) / vr.sw2, 0, 1),
        y: Q.clamp((vy - vr.sy) / vr.sh2, 0, 1)
      };
    });
  }

  function drawQuad(corners) {
    var poly = el('#cam-quad-poly'), svg = el('#cam-quad'), guide = el('#cam-guide');
    var vr = visibleRect();
    if (!corners || !vr) {
      poly.setAttribute('points', '');
      if (guide) guide.style.opacity = guideMode ? '1' : '0.55';
      return;
    }
    svg.setAttribute('viewBox', '0 0 ' + vr.stageW + ' ' + vr.stageH);
    poly.setAttribute('points', corners.map(function (pt) {
      return (vr.offX + pt.x * vr.vw * vr.scale).toFixed(1) + ',' +
        (vr.offY + pt.y * vr.vh * vr.scale).toFixed(1);
    }).join(' '));
    if (guide) guide.style.opacity = '0.22';
  }
  function quadJump(a, b) {
    var m = 0;
    for (var i = 0; i < 4; i++) {
      m = Math.max(m, Math.hypot(a[i].x - b[i].x, a[i].y - b[i].y));
    }
    return m;
  }
  function signatureDiff(a, b) {
    if (!a || !b || a.length !== b.length) return 999;
    var s = 0;
    for (var i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]);
    return s / a.length;
  }
  /* Cổng chất lượng cho tự chụp: đủ nét, không quá tối/chói */
  function qualityOk(q) {
    if (!q) return { ok: true };
    if (q.mean < 42) return { ok: false, hint: 'Hơi tối, thầy cô thêm sáng giúp em nhé' };
    if (q.glareRatio > 0.24) return { ok: false, hint: 'Đang bị chói sáng, nghiêng máy một chút nhé' };
    if (q.sharpness < 14) return { ok: false, hint: 'Ảnh đang mờ, giữ yên máy cho nét nhé' };
    return { ok: true };
  }

  function startAutoDetect() {
    if (detectTimer) clearTimeout(detectTimer);
    var tick = function () {
      detectTimer = setTimeout(tick, 150);
      var video = el('#cam-video');
      if (!stream || !video.videoWidth || capturing || detecting) return;
      if (!Q.detectLive) return;
      detecting = true;
      Q.detectLive(video, video.videoWidth, video.videoHeight).then(function (res) {
        detecting = false;
        if (!stream) return;
        var now = Date.now();
        var forcedGuide = el('#cam-guide-toggle') && el('#cam-guide-toggle').checked;
        var best = forcedGuide ? null : res.best;
        var quality = res.quality;

        /* Đã lật trang: khung biến mất đủ lâu, chữ ký sáng đổi rõ, hoặc
           khung nhảy sang vị trí khác -> cho tự chụp tiếp */
        if (needMove) {
          var moved = !best && now - needMoveSince >= 450;
          if (quality && shotSignature && signatureDiff(quality.signature, shotSignature) > 13) moved = true;
          if (best && shotQuad && quadJump(shotQuad, best.corners) > 0.07) moved = true;
          if (moved) {
            needMove = false; shotQuad = null; shotSignature = null;
            goodFrames = 0; smoothQuad = null; stableSince = 0;
          }
        }

        if (!best) {
          goodFrames = 0; smoothQuad = null; stableSince = 0;
          drawQuad(null);
          /* Không bắt chắc một lúc thì chuyển khung cố định A4 */
          if (!guideMode && (forcedGuide || now - Math.max(openedAt, lastBestAt) > 2600)) {
            guideMode = true;
            layoutGuide();
          }
          if (!capturing && !needMove) {
            setHint(shots.length && el('#cam-batch').checked
              ? 'Đã chụp ' + shots.length + ' trang. ' + idleHint()
              : idleHint());
          } else if (needMove) {
            setHint('Đã chụp ' + shots.length + ' trang — lật trang tiếp theo, em tự chụp tiếp');
          }
          return;
        }

        lastBestAt = now;
        if (guideMode && !forcedGuide) { guideMode = false; layoutGuide(); }
        var corners = best.corners;
        if (smoothQuad && quadJump(smoothQuad, corners) < 0.06) {
          goodFrames++;
          var jump = quadJump(smoothQuad, corners);
          smoothQuad = smoothQuad.map(function (pt, i) {
            return {
              x: pt.x + (corners[i].x - pt.x) * 0.42,
              y: pt.y + (corners[i].y - pt.y) * 0.42
            };
          });
          /* Đứng yên dung sai chặt 0,022 mới tính thời gian ổn định */
          if (jump > 0.022) stableSince = now;
          else if (!stableSince) stableSince = now;
        } else {
          goodFrames = 1;
          smoothQuad = corners;
          stableSince = now;
        }
        if (goodFrames >= 2) drawQuad(smoothQuad);

        if (!el('#cam-auto').checked) {
          if (goodFrames >= 2) setHint('Đã bắt được mép giấy — bấm nút chụp nhé');
          return;
        }
        if (needMove) {
          setHint('Đã chụp ' + shots.length + ' trang — lật trang tiếp theo, em tự chụp tiếp');
          return;
        }
        if (now - lastShotAt < 1400) return;
        var q = qualityOk(quality);
        if (!q.ok) { setHint(q.hint); stableSince = now; return; }
        if (goodFrames >= 3 && stableSince && now - stableSince >= 800) {
          setHint('Đã bắt được mép giấy, đang chụp…');
          capture(quality);
        } else if (goodFrames >= 2) {
          setHint('Đã thấy giấy, giữ yên máy…');
        }
      }).catch(function () { detecting = false; });
    };
    tick();
  }

  function capture(quality) {
    var video = el('#cam-video');
    if (!stream || !video.videoWidth || capturing) return Promise.resolve();
    capturing = true;
    lastShotAt = Date.now();
    var vr = visibleRect();
    var liveCorners = null, cornerSource = null;
    if (vr && smoothQuad && goodFrames >= 2) {
      liveCorners = smoothQuad.map(function (pt) {
        return {
          x: Q.clamp((pt.x * vr.vw - vr.sx) / vr.sw2, 0, 1),
          y: Q.clamp((pt.y * vr.vh - vr.sy) / vr.sh2, 0, 1)
        };
      });
      if (!Q.quadLooksValid(liveCorners)) liveCorners = null;
      else cornerSource = 'live';
    }
    if (!liveCorners && guideMode) {
      liveCorners = guideCorners();
      cornerSource = 'guide';
    }
    shotQuad = smoothQuad ? smoothQuad.map(function (pt) { return { x: pt.x, y: pt.y }; }) : null;
    shotSignature = quality && quality.signature ? quality.signature.slice() : null;
    needMove = true;
    needMoveSince = Date.now();
    stableSince = 0; goodFrames = 0;

    var grabVideo = function () {
      var canvas;
      if (vr) {
        canvas = Q.mkCanvas(vr.sw2, vr.sh2);
        canvas.getContext('2d').drawImage(video, vr.sx, vr.sy, vr.sw2, vr.sh2, 0, 0, vr.sw2, vr.sh2);
      } else {
        canvas = Q.mkCanvas(video.videoWidth, video.videoHeight);
        canvas.getContext('2d').drawImage(video, 0, 0);
      }
      return Q.canvasBlob(canvas, 'image/jpeg', 0.92).then(function (blob) {
        return { blob: blob, corners: liveCorners, cornerSource: cornerSource };
      });
    };
    /* Ảnh tĩnh độ phân giải cao khi trình duyệt hỗ trợ (Chrome Android);
       Safari iOS không có ImageCapture thì chụp từ video như thường.
       Ảnh tĩnh không kèm góc live — khâu chốt trang dò lại final. */
    var grab = grabVideo;
    if (!guideMode && window.ImageCapture && track) {
      grab = function () {
        try {
          var ic = new ImageCapture(track);
          return ic.takePhoto().then(function (blob) {
            return { blob: blob, corners: null, cornerSource: null };
          }).catch(grabVideo);
        } catch (e) { return grabVideo(); }
      };
    }
    return grab().then(function (shot) {
      capturing = false;
      shots.push(shot);
      if (navigator.vibrate) navigator.vibrate(30);
      if (el('#cam-batch').checked) {
        updateBatchUI();
        setHint(el('#cam-auto').checked && !guideMode
          ? 'Đã chụp ' + shots.length + ' trang — lật trang tiếp theo, em tự chụp tiếp. Xong thì bấm Xong (' + shots.length + ' trang).'
          : 'Đã chụp ' + shots.length + ' trang. Chụp tiếp hoặc bấm Xong (' + shots.length + ' trang).');
        return null;
      }
      return finish();
    }).catch(function () {
      capturing = false;
      Q.toast('Chưa chụp được, thầy cô thử lại nhé.', true);
    });
  }

  function finish() {
    if (!shots.length) { Q.closeCamera(); return Promise.resolve(); }
    var blobs = shots.slice();
    shots = [];
    stopStream();
    return Q.importImageBlobs(blobs, {
      targetDoc: ctx.targetDoc, folderId: ctx.folderId, openTab: 'edit'
    });
  }

  Q.initCamera = function () {
    el('#cam-close').onclick = function () {
      if (shots.length) { finish(); return; }
      Q.closeCamera();
    };
    el('#cam-shutter').onclick = function () { capture(null); };
    el('#cam-done').onclick = finish;
    el('#cam-batch').onchange = updateBatchUI;
    el('#cam-auto').onchange = function () { setHint(idleHint()); };
    var guideToggle = el('#cam-guide-toggle');
    if (guideToggle) {
      guideToggle.onchange = function () {
        guideMode = guideToggle.checked;
        if (guideMode) { smoothQuad = null; goodFrames = 0; drawQuad(null); }
        layoutGuide();
        setHint(idleHint());
      };
    }
    window.addEventListener('resize', layoutGuide);
    el('#cam-torch').onclick = function () {
      if (!track || !track.applyConstraints) return;
      torchOn = !torchOn;
      track.applyConstraints({ advanced: [{ torch: torchOn }] }).catch(function () {
        torchOn = false;
        Q.toast('Máy này không bật được đèn flash trong trình duyệt.', true);
      });
    };
    el('#cam-native').onclick = function () { el('#input-camera').click(); };
    el('#input-camera').addEventListener('change', function () {
      var file = this.files && this.files[0];
      this.value = '';
      if (!file) return;
      shots.push({ blob: file, corners: null });
      needMove = false; shotQuad = null; shotSignature = null;
      if (el('#cam-batch').checked) { updateBatchUI(); setHint('Đã chụp ' + shots.length + ' trang. Chụp tiếp hoặc bấm Xong (' + shots.length + ' trang).'); }
      else finish();
    });
    el('#cam-error-import').onclick = function () {
      stopStream();
      if (Q.pickImages) Q.pickImages({ targetDoc: ctx.targetDoc, openTab: 'edit' });
    };
  };
})();
