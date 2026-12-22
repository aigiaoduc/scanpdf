/* Quét Tài Liệu — camera ưu tiên QUÉT TỰ ĐỘNG: mặc định bật Hàng loạt +
   Tự chụp khi thấy giấy, chụp xong tự chờ trang sau, bấm Xong (n trang) là
   xử lý một lượt — không bắt chỉnh tay từng trang. */
(function () {
  'use strict';
  var Q = window.Q;
  var stream = null, track = null, torchOn = false;
  var shots = [];            /* Blob các ảnh đã chụp trong phiên */
  var ctx = {};              /* {targetDoc, folderId} */
  var detectTimer = null, stableSince = 0, smoothQuad = null, goodFrames = 0, capturing = false, lastShotAt = 0, detecting = false;
  var needMove = false, shotQuad = null; /* sau khi chụp phải lật trang/mất khung mới tự chụp tiếp, tránh chụp trùng một trang */

  function el(id) { return Q.$(id); }
  function setHint(t) { el('#cam-hint').textContent = t; }
  function updateBatchUI() {
    var batch = el('#cam-batch').checked;
    var count = el('#cam-batch-count');
    count.hidden = !(batch || shots.length);
    count.textContent = 'Đã chụp ' + shots.length + ' trang';
    /* Nút Xong luôn hiện khi đã có trang (kể cả vừa tắt Hàng loạt), kèm số trang */
    el('#cam-done').hidden = !shots.length;
    el('#cam-done-ph').hidden = shots.length > 0;
    var lbl = el('#cam-done-label');
    if (lbl) lbl.textContent = shots.length ? 'Xong (' + shots.length + ' trang)' : 'Xong';
  }
  function idleHint() {
    return el('#cam-auto').checked
      ? 'Đưa giấy vào khung, giữ yên — em tự chụp'
      : 'Đưa giấy vào khung, giữ máy thẳng và đủ sáng';
  }

  Q.openCamera = function (opts) {
    opts = opts || {};
    ctx = { targetDoc: opts.targetDoc || null, folderId: opts.folderId || null };
    shots = []; capturing = false; stableSince = 0; smoothQuad = null; goodFrames = 0; needMove = false; shotQuad = null;
    Q.showView('camera');
    el('#cam-error').hidden = true;
    el('#cam-shutter').disabled = false;
    updateBatchUI();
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
      setHint(idleHint());
      setupTorch();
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

  /* Ánh xạ tọa độ: video hiển thị object-fit:cover nên khung hình thật bị
     cắt hai bên/trên dưới so với màn hình. Tính vùng video đang nhìn thấy
     để vẽ khung tím đúng chỗ và chụp đúng vùng người dùng đã căn. */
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
      /* vùng video (px gốc) đang hiển thị trên màn hình */
      sx: Math.max(0, -offX / scale), sy: Math.max(0, -offY / scale),
      sw2: Math.min(vw, sw / scale), sh2: Math.min(vh, sh / scale)
    };
  }
  function drawQuad(corners) {
    var poly = el('#cam-quad-poly'), svg = el('#cam-quad'), guide = el('#cam-guide');
    var vr = visibleRect();
    if (!corners || !vr) {
      poly.setAttribute('points', '');
      if (guide) guide.style.opacity = '1';
      return;
    }
    svg.setAttribute('viewBox', '0 0 ' + vr.stageW + ' ' + vr.stageH);
    poly.setAttribute('points', corners.map(function (pt) {
      return (vr.offX + pt.x * vr.vw * vr.scale).toFixed(1) + ',' +
        (vr.offY + pt.y * vr.vh * vr.scale).toFixed(1);
    }).join(' '));
    if (guide) guide.style.opacity = '0.25';
  }
  function quadJump(a, b) {
    var m = 0;
    for (var i = 0; i < 4; i++) {
      m = Math.max(m, Math.hypot(a[i].x - b[i].x, a[i].y - b[i].y));
    }
    return m;
  }
  /* Dò mép trực tiếp: chỉ vẽ khung khi qua cổng hợp lệ và ổn định vài
     khung liên tiếp; làm mượt góc chống rung; tự chụp khi ổn định đủ lâu. */
  function startAutoDetect() {
    if (detectTimer) clearTimeout(detectTimer);
    var tick = function () {
      detectTimer = setTimeout(tick, 300);
      var video = el('#cam-video');
      if (!stream || !video.videoWidth || capturing || detecting) return;
      detecting = true;
      /* Nhường luồng cho giao diện rồi mới phân tích khung thu nhỏ */
      setTimeout(function () {
        try {
          var found = Q.detectDocument(video, video.videoWidth, video.videoHeight, { maxSide: 320 });
          if (!found || found.fullFrame) {
            goodFrames = 0; smoothQuad = null; stableSince = 0;
            needMove = false; shotQuad = null; /* khung giấy đã rời đi: sẵn sàng trang sau */
            drawQuad(null);
            if (!capturing) setHint(shots.length && el('#cam-batch').checked
              ? 'Đã chụp ' + shots.length + ' trang. Đưa trang tiếp theo vào khung nhé'
              : idleHint());
            return;
          }
          var corners = found.corners;
          var now = Date.now();
          /* Đã lật sang trang khác (khung nhảy rõ) thì cho phép tự chụp tiếp */
          if (needMove && shotQuad && quadJump(shotQuad, corners) > 0.07) {
            needMove = false; shotQuad = null;
            goodFrames = 0; smoothQuad = null; stableSince = 0;
          }
          if (smoothQuad && quadJump(smoothQuad, corners) < 0.09) {
            goodFrames++;
            smoothQuad = smoothQuad.map(function (pt, i) {
              return {
                x: pt.x + (corners[i].x - pt.x) * 0.45,
                y: pt.y + (corners[i].y - pt.y) * 0.45
              };
            });
          } else {
            goodFrames = 1;
            smoothQuad = corners;
            stableSince = now; /* bắt đầu tính thời gian khung ổn định */
          }
          if (goodFrames >= 2) drawQuad(smoothQuad);
          if (el('#cam-auto').checked) {
            if (needMove) {
              setHint('Đã chụp ' + shots.length + ' trang — lật trang tiếp theo, em tự chụp tiếp');
              return;
            }
            if (now - lastShotAt < 1400) return;
            /* Khung ổn định liên tục ~0,85 giây (3 khung dò liên tiếp) là tự chụp */
            if (goodFrames >= 3 && stableSince && now - stableSince >= 850) {
              setHint('Đã bắt được mép giấy, đang chụp…');
              capture();
            } else if (goodFrames >= 2) {
              setHint('Đã thấy giấy, giữ yên máy…');
            }
          } else if (goodFrames >= 2) {
            setHint('Đã bắt được mép giấy — bấm nút chụp nhé');
          }
        } finally { detecting = false; }
      }, 0);
    };
    tick();
  }

  function capture() {
    var video = el('#cam-video');
    if (!stream || !video.videoWidth || capturing) return Promise.resolve();
    capturing = true;
    lastShotAt = Date.now();
    var vr = visibleRect();
    var canvas, corners = null;
    if (vr) {
      /* Chụp đúng vùng đang nhìn thấy; góc đã bắt được đổi sang hệ tọa độ
         của ảnh cắt này để nắn đúng trang người dùng đã căn. */
      canvas = Q.mkCanvas(vr.sw2, vr.sh2);
      canvas.getContext('2d').drawImage(video, vr.sx, vr.sy, vr.sw2, vr.sh2, 0, 0, vr.sw2, vr.sh2);
      if (smoothQuad && goodFrames >= 2) {
        corners = smoothQuad.map(function (pt) {
          return {
            x: Q.clamp((pt.x * vr.vw - vr.sx) / vr.sw2, 0, 1),
            y: Q.clamp((pt.y * vr.vh - vr.sy) / vr.sh2, 0, 1)
          };
        });
        if (!Q.quadLooksValid(corners)) corners = null;
      }
    } else {
      canvas = Q.mkCanvas(video.videoWidth, video.videoHeight);
      canvas.getContext('2d').drawImage(video, 0, 0);
    }
    stableSince = 0; goodFrames = 0;
    shotQuad = smoothQuad ? smoothQuad.map(function (pt) { return { x: pt.x, y: pt.y }; }) : null;
    needMove = true;
    return Q.canvasBlob(canvas, 'image/jpeg', 0.92).then(function (blob) {
      capturing = false;
      shots.push({ blob: blob, corners: corners });
      if (navigator.vibrate) navigator.vibrate(30);
      if (el('#cam-batch').checked) {
        updateBatchUI();
        setHint(el('#cam-auto').checked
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
    /* Xử lý tự động toàn bộ; trang yếu chỉ gắn dấu ! trong trình chỉnh,
       không mở màn kiểm tra 4 góc chặn luồng quét. */
    return Q.importImageBlobs(blobs, {
      targetDoc: ctx.targetDoc, folderId: ctx.folderId, openTab: 'edit'
    });
  }

  Q.initCamera = function () {
    el('#cam-close').onclick = function () {
      if (shots.length) { finish(); return; }
      Q.closeCamera();
    };
    el('#cam-shutter').onclick = capture;
    el('#cam-done').onclick = finish;
    el('#cam-batch').onchange = updateBatchUI;
    el('#cam-auto').onchange = function () { setHint(idleHint()); };
    el('#cam-torch').onclick = function () {
      if (!track || !track.applyConstraints) return;
      torchOn = !torchOn;
      track.applyConstraints({ advanced: [{ torch: torchOn }] }).catch(function () {
        torchOn = false;
        Q.toast('Máy này không bật được đèn flash trong trình duyệt.', true);
      });
    };
    /* Camera máy: input capture=environment */
    el('#cam-native').onclick = function () { el('#input-camera').click(); };
    el('#input-camera').addEventListener('change', function () {
      var file = this.files && this.files[0];
      this.value = '';
      if (!file) return;
      shots.push({ blob: file, corners: null });
      needMove = false; shotQuad = null;
      if (el('#cam-batch').checked) { updateBatchUI(); setHint('Đã chụp ' + shots.length + ' trang. Chụp tiếp hoặc bấm Xong (' + shots.length + ' trang).'); }
      else finish();
    });
    el('#cam-error-import').onclick = function () {
      stopStream();
      if (Q.pickImages) Q.pickImages({ targetDoc: ctx.targetDoc, openTab: 'edit' });
    };
  };
})();
