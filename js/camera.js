/* Quét Tài Liệu — camera: chụp thủ công, hàng loạt, tự chụp khi thấy giấy, đèn flash */
(function () {
  'use strict';
  var Q = window.Q;
  var stream = null, track = null, torchOn = false;
  var shots = [];            /* Blob các ảnh đã chụp trong phiên */
  var ctx = {};              /* {targetDoc, folderId} */
  var detectTimer = null, stableSince = 0, lastQuad = null, capturing = false, lastShotAt = 0;

  function el(id) { return Q.$(id); }
  function setHint(t) { el('#cam-hint').textContent = t; }
  function updateBatchUI() {
    var batch = el('#cam-batch').checked;
    var count = el('#cam-batch-count');
    count.hidden = !batch;
    count.textContent = 'Đã chụp ' + shots.length + ' trang';
    el('#cam-done').hidden = !(batch && shots.length);
    el('#cam-done-ph').hidden = batch && shots.length > 0;
  }

  Q.openCamera = function (opts) {
    opts = opts || {};
    ctx = { targetDoc: opts.targetDoc || null, folderId: opts.folderId || null };
    shots = []; capturing = false; stableSince = 0; lastQuad = null;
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
      setHint('Đưa giấy vào khung, giữ máy thẳng và đủ sáng');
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
    if (detectTimer) { clearInterval(detectTimer); detectTimer = null; }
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

  /* Dò mép trên khung hình thu nhỏ; tự chụp khi tứ giác ổn định ~1,5 giây */
  function startAutoDetect() {
    if (detectTimer) clearInterval(detectTimer);
    detectTimer = setInterval(function () {
      var video = el('#cam-video');
      if (!stream || !video.videoWidth || capturing) return;
      var corners = Q.detectCorners(video, video.videoWidth, video.videoHeight);
      var poly = el('#cam-quad-poly');
      if (!corners) {
        poly.setAttribute('points', '');
        stableSince = 0; lastQuad = null;
        return;
      }
      poly.setAttribute('points', corners.map(function (p) {
        return (p.x * 100).toFixed(1) + ',' + (p.y * 100).toFixed(1);
      }).join(' '));
      if (!el('#cam-auto').checked) return;
      var now = Date.now();
      if (now - lastShotAt < 1600) return;
      var moved = !lastQuad || corners.some(function (p, i) {
        return Math.abs(p.x - lastQuad[i].x) > 0.02 || Math.abs(p.y - lastQuad[i].y) > 0.02;
      });
      if (moved) { stableSince = now; lastQuad = corners; setHint('Đã thấy giấy, giữ yên máy…'); return; }
      if (stableSince && now - stableSince >= 1500) {
        setHint('Đang chụp…');
        capture();
      }
    }, 300);
  }

  function capture() {
    var video = el('#cam-video');
    if (!stream || !video.videoWidth || capturing) return Promise.resolve();
    capturing = true;
    lastShotAt = Date.now();
    stableSince = 0; lastQuad = null;
    var canvas = Q.mkCanvas(video.videoWidth, video.videoHeight);
    canvas.getContext('2d').drawImage(video, 0, 0);
    return Q.canvasBlob(canvas, 'image/jpeg', 0.92).then(function (blob) {
      capturing = false;
      shots.push(blob);
      if (navigator.vibrate) navigator.vibrate(30);
      if (el('#cam-batch').checked) {
        updateBatchUI();
        setHint('Đã chụp ' + shots.length + ' trang. Chụp tiếp hoặc bấm Xong.');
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
      if (shots.length && el('#cam-batch').checked) { finish(); return; }
      Q.closeCamera();
    };
    el('#cam-shutter').onclick = capture;
    el('#cam-done').onclick = finish;
    el('#cam-batch').onchange = updateBatchUI;
    el('#cam-auto').onchange = function () {
      setHint(this.checked ? 'Tự chụp đang bật: đưa giấy vào khung và giữ yên' : 'Đưa giấy vào khung, giữ máy thẳng và đủ sáng');
    };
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
      shots.push(file);
      if (el('#cam-batch').checked) { updateBatchUI(); setHint('Đã chụp ' + shots.length + ' trang. Chụp tiếp hoặc bấm Xong.'); }
      else finish();
    });
    el('#cam-error-import').onclick = function () {
      stopStream();
      if (Q.pickImages) Q.pickImages({ targetDoc: ctx.targetDoc, openTab: 'edit' });
    };
  };
})();
