// Pleria page logic: load a picture or video, show the Pleria result, let people tune it,
// and download the result. Everything runs in this page. Nothing is sent anywhere.
(function () {
  'use strict';

  var MAX_PICTURE_BYTES = 60 * 1024 * 1024;
  var MAX_VIDEO_BYTES = 300 * 1024 * 1024;
  var MAX_PICTURE_SIDE = 2400;   // longest side used for the downloaded picture (measured in Node: 2400 x 1800 takes about 1.6 to 2 s and 175 MB)
  var PREVIEW_SIDE = 900;        // longest side used for the live preview (keeps sliders smooth)
  var VIDEO_WORK_WIDTH = 480;    // video work width; frames that cannot be done in time are skipped

  var $ = function (id) { return document.getElementById(id); };
  var els = {
    file: $('file'), drop: $('drop'), sample: $('sample'), status: $('status'),
    previewCard: $('preview-card'), getCard: $('get-card'),
    compare: $('compare'), before: $('before'), after: $('after'),
    divider: $('divider'), split: $('split'),
    size: $('size'), sizeOut: $('size-out'), variety: $('variety'), varietyOut: $('variety-out'),
    linedark: $('linedark'), linedarkOut: $('linedark-out'),
    minshape: $('minshape'), minshapeOut: $('minshape-out'), raised: $('raised'), fillshapes: $('fillshapes'), reset: $('reset'),
    dlPic: $('dl-pic'), makeVid: $('make-vid'), stopVid: $('stop-vid'), prog: $('prog'),
    progText: $('prog-text'), videoOut: $('video-out'), dlVid: $('dl-vid'), vidFormat: $('vid-format')
  };

  var state = {
    kind: null,          // 'picture' | 'video' | null
    name: 'picture',
    workCanvas: null,    // original at download size (first frame for video)
    previewCanvas: null, // original at preview size
    afterCanvas: null,   // Pleria preview result
    busy: false,
    job: null,           // running video job
    videoEl: null,
    videoUrl: null,
    videoOutUrl: null,
    picUrl: null,
    renderQueued: false,
    settings: null
  };

  function fmt(v) { return String(Math.round(v * 100) / 100); }
  function setStatus(text) { els.status.textContent = text || ''; }

  // ---------- settings ----------
  function readSettings() {
    var gaps = document.querySelector('input[name="gaps"]:checked');
    var style = document.querySelector('input[name="style"]:checked');
    var look = document.querySelector('.chip[data-look].on');
    return {
      look: look && look.getAttribute('data-look') === 'square' ? 'square' : 'follow',
      size: Number(els.size.value),
      gaps: gaps ? gaps.value : 'flat',
      variety: Number(els.variety.value),
      minShape: Number(els.minshape.value),
      style: style ? style.value : 'calm',
      raised: els.raised.checked,
      fillShapes: els.fillshapes.checked,
      lineDarkness: Number(els.linedark.value)
    };
  }

  function syncLabels() {
    var s = state.settings;
    els.sizeOut.textContent = fmt(s.size);
    els.varietyOut.textContent = fmt(s.variety);
    els.linedarkOut.textContent = fmt(s.lineDarkness);
    els.minshapeOut.textContent = fmt(s.minShape);
    var follow = s.look === 'follow';
    document.querySelectorAll('.follow-only').forEach(function (el) { el.hidden = !follow; });
    document.querySelectorAll('.square-only').forEach(function (el) { el.hidden = follow; });
  }

  // Each look keeps its own Raised choice: Follow shapes starts raised, Square tiles starts flat.
  var raisedByLook = { follow: true, square: false };
  function setLook(look) {
    var current = document.querySelector('.chip[data-look].on');
    var from = current ? current.getAttribute('data-look') : 'follow';
    raisedByLook[from] = els.raised.checked;
    markChips('data-look', look);
    els.raised.checked = raisedByLook[look] !== false;
    changed();
  }

  function markChips(attr, value) {
    document.querySelectorAll('.chip[' + attr + ']').forEach(function (chip) {
      chip.classList.toggle('on', chip.getAttribute(attr) === value);
    });
  }

  function changed() {
    state.settings = readSettings();
    syncLabels();
    queueRender();
  }

  function showPreset(name) {
    var p = window.Pleria.PRESETS[name];
    if (!p) return;
    els.size.value = p.size;
    els.variety.value = p.variety;
    els.minshape.value = p.minShape;
    var radio = document.querySelector('input[name="gaps"][value="' + p.gaps + '"]');
    if (radio) radio.checked = true;
    markChips('data-preset', name);
    changed();
  }

  function queueRender() {
    if (state.renderQueued) return;
    state.renderQueued = true;
    requestAnimationFrame(function () {
      state.renderQueued = false;
      renderPreview();
    });
  }

  // ---------- image helpers ----------
  function scaledCanvas(source, maxSide) {
    var w = source.width || source.videoWidth, h = source.height || source.videoHeight;
    var scale = Math.min(1, maxSide / Math.max(w, h));
    var c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * scale));
    c.height = Math.max(1, Math.round(h * scale));
    var ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#ffffff';          // transparent PNGs get a white background
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(source, 0, 0, c.width, c.height);
    return c;
  }

  function renderInto(srcCanvas) {
    var sctx = srcCanvas.getContext('2d', { willReadFrequently: true });
    var img = sctx.getImageData(0, 0, srcCanvas.width, srcCanvas.height);
    var out = document.createElement('canvas');
    out.width = srcCanvas.width;
    out.height = srcCanvas.height;
    var octx = out.getContext('2d');
    var outImg = octx.createImageData(srcCanvas.width, srcCanvas.height);
    window.Pleria.render(img.data, srcCanvas.width, srcCanvas.height, state.settings, outImg.data);
    octx.putImageData(outImg, 0, 0);
    return out;
  }

  // ---------- preview ----------
  function renderPreview() {
    if (!state.previewCanvas) return;
    state.settings = readSettings();
    state.afterCanvas = renderInto(state.previewCanvas);
    showCompare();
  }

  function showCompare() {
    var b = state.previewCanvas, a = state.afterCanvas;
    els.previewCard.hidden = false;
    [els.before, els.after].forEach(function (c, i) {
      var src = i === 0 ? b : a;
      c.width = src.width;
      c.height = src.height;
      c.getContext('2d').drawImage(src, 0, 0);
    });
    els.compare.style.aspectRatio = b.width + ' / ' + b.height;
    applySplit();
  }

  function applySplit() {
    var v = Number(els.split.value);
    els.after.style.clipPath = 'inset(0 0 0 ' + v + '%)';
    els.divider.style.left = v + '%';
  }

  // ---------- loading ----------
  function extOf(name) { return (name.split('.').pop() || '').toLowerCase(); }

  function loadPictureFile(file) {
    setStatus('Opening the picture...');
    var url = URL.createObjectURL(file);
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.onload = function () { resolve(img); URL.revokeObjectURL(url); };
      img.onerror = function () {
        URL.revokeObjectURL(url);
        reject(new Error('This browser cannot open this picture. Try a JPG or PNG. On iPhone, a HEIC photo can be shared as JPG.'));
      };
      img.src = url;
    });
  }

  function pickRecorderType() {
    if (!window.MediaRecorder || !MediaRecorder.isTypeSupported) return '';
    var list = ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
    for (var i = 0; i < list.length; i++) if (MediaRecorder.isTypeSupported(list[i])) return list[i];
    return '';
  }

  function describeVideoFormat() {
    var type = pickRecorderType();
    if (!type) {
      els.makeVid.disabled = true;
      els.vidFormat.textContent = 'This browser cannot record video. Try Safari, Chrome, Vivaldi or Edge.';
      return '';
    }
    els.makeVid.disabled = false;
    var label = type.indexOf('video/mp4') === 0 ? 'MP4' : 'WebM';
    els.vidFormat.textContent = 'This browser will make the video in ' + label + ' format.';
    return type;
  }

  // Loading waits only for the file's size and length (loadedmetadata), with a time limit.
  // Some phones never fire the frame events for an unplayed video, so those are optional.
  var VIDEO_OPEN_LIMIT_MS = 15000;
  var VIDEO_FRAME_WAIT_MS = 4000;

  // Closes the audio context of a video that is being replaced or cleared.
  function closeVideoAudio(v) {
    if (v && v.__pleriaAudio) {
      try { v.__pleriaAudio.ctx.close(); } catch (e) { /* already closed */ }
      v.__pleriaAudio = null;
    }
  }

  function loadVideoFile(file) {
    setStatus('Opening the video... large files can take a moment.');
    if (state.videoEl) closeVideoAudio(state.videoEl);
    var v = document.createElement('video');
    v.muted = true;
    v.playsInline = true;
    v.preload = 'auto';
    state.videoUrl = URL.createObjectURL(file);
    state.videoEl = v;
    v.src = state.videoUrl;
    return new Promise(function (resolve, reject) {
      var timer = setTimeout(function () {
        reject(new Error('This browser did not open the video in 15 seconds. Try a shorter clip, or an MP4 (H.264) file.'));
      }, VIDEO_OPEN_LIMIT_MS);
      v.onloadedmetadata = function () { clearTimeout(timer); resolve(v); };
      v.onerror = function () {
        clearTimeout(timer);
        reject(new Error('This browser cannot open this video. Try MP4 (H.264) or WebM. Some .mov files do not open in every browser.'));
      };
    });
  }

  // Sizes come from the metadata. The first frame is optional: if it does not arrive in time,
  // the preview waits and the video can still be made.
  function videoFirstFrame(v) {
    state.workCanvas = scaledCanvas(v, VIDEO_WORK_WIDTH);
    state.previewCanvas = scaledCanvas(v, PREVIEW_SIDE);
    return new Promise(function (resolve) {
      var finishedWait = false;
      var done = function () {
        if (finishedWait) return;
        finishedWait = true;
        v.removeEventListener('seeked', done);
        v.removeEventListener('loadeddata', done);
        resolve(v.readyState >= 2);
      };
      v.addEventListener('seeked', done);
      v.addEventListener('loadeddata', done);
      setTimeout(done, VIDEO_FRAME_WAIT_MS);
      try { v.currentTime = 0; } catch (e) { done(); }
    }).then(function (haveFrame) {
      if (haveFrame) {
        state.workCanvas = scaledCanvas(v, VIDEO_WORK_WIDTH);
        state.previewCanvas = scaledCanvas(v, PREVIEW_SIDE);
      }
      return haveFrame;
    });
  }

  // ---------- show only what applies ----------
  function showPanels() {
    var pic = state.kind === 'picture', vid = state.kind === 'video';
    els.getCard.hidden = !state.kind;
    els.dlPic.hidden = !pic;
    els.dlPic.disabled = !pic;
    els.makeVid.hidden = !vid;
    els.stopVid.hidden = true;
    els.prog.hidden = true;
    els.progText.textContent = '';
    els.videoOut.hidden = true;
    els.dlVid.hidden = true;
    els.vidFormat.textContent = '';
    if (vid) describeVideoFormat();
  }

  // ---------- main entry for a file ----------
  function handleFile(file) {
    if (state.busy) { setStatus('Please wait until the current job is done.'); return; }
    if (!file) return;
    resetOutputs();
    var ext = extOf(file.name);
    var isVideo = (file.type || '').indexOf('video/') === 0 || ['mp4', 'webm', 'mov', 'm4v'].indexOf(ext) >= 0;
    state.name = file.name.replace(/\.[^.]+$/, '') || 'file';

    if (isVideo) {
      if (file.size > MAX_VIDEO_BYTES) { setStatus('This video is too big for this page (over 300 MB). Try a shorter or smaller clip.'); return; }
      // No type check here: some browsers report '' for .mov but still open it. Errors are reported when loading fails.
      state.kind = 'video';
      loadVideoFile(file).then(function (v) {
        return videoFirstFrame(v).then(function (haveFrame) {
          showPanels();
          if (haveFrame) {
            renderPreview();
            setStatus('Preview ready from the first frame. Press "Make Pleria video" to make the whole clip.');
          } else {
            state.previewCanvas = null;   // no blank preview; sliders wait for a frame
            setStatus('Video opened. The preview did not show a frame in time, but you can still press "Make Pleria video".');
          }
        });
      }).catch(function (err) { state.kind = null; state.workCanvas = null; setStatus(err.message); showPanels(); });
      return;
    }

    if (file.size > MAX_PICTURE_BYTES) { setStatus('This picture is too big for this page (over 60 MB). Try a smaller file.'); return; }
    state.kind = 'picture';
    loadPictureFile(file).then(function (img) {
      var big = Math.max(img.naturalWidth, img.naturalHeight) > MAX_PICTURE_SIDE;
      state.workCanvas = scaledCanvas(img, MAX_PICTURE_SIDE);
      state.previewCanvas = scaledCanvas(img, PREVIEW_SIDE);
      renderPreview();
      showPanels();
      setStatus(big ? 'Picture made smaller first (longest side ' + MAX_PICTURE_SIDE + ' px) to keep this page fast.' : 'Preview ready.');
    }).catch(function (err) { setStatus(err.message); });
  }

  function resetOutputs() {
    if (state.job) stopVideo(true);
    if (state.videoUrl) { URL.revokeObjectURL(state.videoUrl); state.videoUrl = null; }
    if (state.videoOutUrl) { URL.revokeObjectURL(state.videoOutUrl); state.videoOutUrl = null; }
    if (state.picUrl) { URL.revokeObjectURL(state.picUrl); state.picUrl = null; }
    closeVideoAudio(state.videoEl);
    state.videoEl = null;
    state.workCanvas = null;
    state.previewCanvas = null;
    state.afterCanvas = null;
  }

  // ---------- sample picture (made here, not a file) ----------
  function makeSample() {
    var c = document.createElement('canvas');
    c.width = 1200; c.height = 1600;
    var g = c.getContext('2d');
    var sky = g.createLinearGradient(0, 0, 0, 900);
    sky.addColorStop(0, '#2b6cb0'); sky.addColorStop(1, '#f6d365');
    g.fillStyle = sky; g.fillRect(0, 0, 1200, 900);
    g.fillStyle = '#ffd166'; g.beginPath(); g.arc(860, 300, 130, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#2f7d4f'; g.beginPath(); g.moveTo(0, 900); g.quadraticCurveTo(300, 620, 640, 860); g.quadraticCurveTo(900, 700, 1200, 820); g.lineTo(1200, 1600); g.lineTo(0, 1600); g.fill();
    g.fillStyle = '#7a4e2d'; g.fillRect(0, 1100, 1200, 500);
    g.fillStyle = '#c0392b'; g.beginPath(); g.moveTo(180, 1150); g.lineTo(360, 1150); g.lineTo(270, 980); g.fill();
    g.fillStyle = '#e8d9b5'; g.fillRect(200, 1150, 240, 200);
    g.fillStyle = '#3d2b1f'; g.fillRect(260, 1220, 60, 130);
    g.fillStyle = '#89cff0'; g.fillRect(640, 1160, 180, 120);
    g.fillStyle = '#263238'; g.fillRect(730, 1160, 10, 120);
    g.fillStyle = '#8e44ad'; g.beginPath(); g.arc(560, 1360, 110, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#f1c40f'; g.beginPath(); g.arc(520, 1330, 22, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#1abc9c'; g.fillRect(860, 1300, 240, 300);
    return c;
  }

  function loadSample() {
    if (state.busy) return;
    resetOutputs();
    state.kind = 'picture';
    state.name = 'sample';
    state.workCanvas = makeSample();
    state.previewCanvas = scaledCanvas(state.workCanvas, PREVIEW_SIDE);
    renderPreview();
    showPanels();
    setStatus('Sample picture ready. Try the looks and presets below.');
  }

  // ---------- downloads ----------
  function downloadPicture() {
    if (!state.workCanvas || state.kind !== 'picture') return;
    setStatus('Making the full-size picture...');
    els.dlPic.disabled = true;
    setTimeout(function () {
      var full = renderInto(state.workCanvas);
      full.toBlob(function (blob) {
        els.dlPic.disabled = false;
        if (!blob) { setStatus('This browser could not make the PNG.'); return; }
        var url = URL.createObjectURL(blob);
        if (state.picUrl) URL.revokeObjectURL(state.picUrl);
        state.picUrl = url;
        var a = document.createElement('a');
        a.href = url;
        a.download = state.name + '-pleria.png';
        document.body.appendChild(a);
        a.click();
        a.remove();
        setStatus('PNG ready. On iPhone it may open in a new view; tap and hold the picture to save.');
      }, 'image/png');
    }, 30);
  }

  // ---------- video ----------
  // One audio route per video element: element -> silent MediaStream destination.
  function getVideoAudio(v) {
    if (v.__pleriaAudio) return v.__pleriaAudio;
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    var ctx = new AC();
    var srcNode = ctx.createMediaElementSource(v);
    var dest = ctx.createMediaStreamDestination();
    srcNode.connect(dest);
    v.__pleriaAudio = { ctx: ctx, dest: dest };
    return v.__pleriaAudio;
  }

  function makeVideo() {
    if (state.busy || state.kind !== 'video' || !state.videoEl) return;
    var type = describeVideoFormat();
    if (!type) return;
    state.settings = readSettings();
    var v = state.videoEl;
    var w = state.workCanvas.width, h = state.workCanvas.height;
    var out = document.createElement('canvas');
    out.width = w; out.height = h;
    var ctx = out.getContext('2d', { willReadFrequently: true });
    var outImg = ctx.createImageData(w, h);
    var sctx = state.workCanvas.getContext('2d', { willReadFrequently: true });
    var scratch = document.createElement('canvas');
    scratch.width = w; scratch.height = h;
    var frameCtx = scratch.getContext('2d', { willReadFrequently: true });

    // Sound goes to a silent recording track, so the speakers stay quiet while it runs.
    // A media element can be wired to audio only once, so the wiring is made once per
    // video element and reused by every later run.
    var audioTracks = [];
    var audioCtx = null;
    var warnSound = '';
    try {
      var audio = getVideoAudio(v);
      if (audio) {
        audioCtx = audio.ctx;
        audioTracks = audio.dest.stream.getAudioTracks();
        if (audioCtx.state === 'suspended') audioCtx.resume();
      }
    } catch (e) {
      audioTracks = [];
      warnSound = ' No sound: this browser would not give the video audio.';
    }

    var stream = new MediaStream(out.captureStream(30).getVideoTracks().concat(audioTracks));
    var rec;
    try { rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 2500000 }); }
    catch (e) {
      try { rec = new MediaRecorder(stream); }
      catch (e2) { setStatus('This browser cannot record video here.'); return; }
    }

    var chunks = [];
    var finished = false;
    var framesMade = 0, lastStep = 0, startedAt = 0, lastTime = -1;
    state.busy = true;
    state.job = { rec: rec, cancelled: false, audioCtx: audioCtx };

    rec.ondataavailable = function (e) { if (e.data && e.data.size) chunks.push(e.data); };
    rec.onstop = function () {
      if (finished) return;
      finished = true;
      var mime = rec.mimeType || type;
      var blob = new Blob(chunks, { type: mime.split(';')[0] });
      state.busy = false;
      state.job = null;
      // The audio wiring stays for the next run (closing it would silence later runs).
      els.stopVid.hidden = true;
      els.prog.hidden = true;
      els.makeVid.hidden = false;
      if (!blob.size) { setStatus('The video could not be made.'); return; }
      if (state.videoOutUrl) URL.revokeObjectURL(state.videoOutUrl);
      var url = URL.createObjectURL(blob);
      state.videoOutUrl = url;
      var ext = mime.indexOf('video/mp4') === 0 ? 'mp4' : 'webm';
      els.videoOut.src = url;
      els.videoOut.hidden = false;
      els.dlVid.href = url;
      els.dlVid.download = state.name + '-pleria.' + ext;
      els.dlVid.textContent = 'Download video (' + ext.toUpperCase() + ')';
      els.dlVid.hidden = false;
      setStatus('Done. The video is ready to play and download.' + warnSound);
    };

    // Each frame is drawn when the video has moved on. If a frame takes longer than the
    // playing time, the page simply skips frames; the measured speed is shown below.
    var tick = function () {
      if (!state.job || state.job.cancelled) return;
      if (v.ended) { finish(); return; }
      if (v.readyState >= 2 && v.currentTime !== lastTime) {
        lastTime = v.currentTime;
        var t0 = performance.now();
        frameCtx.drawImage(v, 0, 0, w, h);
        var src = frameCtx.getImageData(0, 0, w, h);
        window.Pleria.render(src.data, w, h, state.settings, outImg.data);
        ctx.putImageData(outImg, 0, 0);
        lastStep = performance.now() - t0;
        framesMade++;
      }
      var d = v.duration || 0;
      var pct = d > 0 ? Math.min(100, (v.currentTime / d) * 100) : 0;
      var elapsed = (performance.now() - startedAt) / 1000;
      var perSecond = elapsed > 0.5 ? framesMade / elapsed : 0;
      var left = Math.max(0, Math.round(d - v.currentTime));
      els.prog.value = pct;
      els.progText.textContent = 'Making the Pleria video: ' + Math.round(pct) + '% (about ' + left + ' s left). '
        + 'Making about ' + Math.round(perSecond) + ' pictures per second (one takes about ' + Math.round(lastStep) + ' ms). '
        + 'Keep this page open and in front.';
      requestAnimationFrame(tick);
    };

    function finish() {
      if (!state.job) return;
      v.pause();
      if (rec.state !== 'inactive') rec.stop();
    }

    state.job.finish = finish;
    els.makeVid.hidden = true;
    els.stopVid.hidden = false;
    els.dlVid.hidden = true;
    els.videoOut.hidden = true;
    els.prog.hidden = false;
    els.prog.value = 0;
    els.progText.textContent = 'Starting...';
    setStatus('');

    // Sound goes to the recording track only; if that is not possible, the clip stays silent.
    v.muted = audioTracks.length === 0;
    rec.start(500);
    startedAt = performance.now();
    v.currentTime = 0;
    var playing = v.play();
    if (playing && playing.catch) {
      playing.catch(function () {
        if (rec.state !== 'inactive') rec.stop();
        setStatus('This browser would not start the video. Tap "Make Pleria video" again.');
      });
    }
    requestAnimationFrame(tick);
  }

  function stopVideo(silent) {
    if (!state.job) return;
    state.job.cancelled = true;
    if (state.job.finish) state.job.finish();
    if (silent) {
      state.busy = false;
      state.job = null;
    }
  }

  // ---------- wiring ----------
  function wire() {
    state.settings = readSettings();
    syncLabels();
    els.file.addEventListener('change', function () { handleFile(els.file.files[0]); els.file.value = ''; });
    ['dragenter', 'dragover'].forEach(function (ev) {
      els.drop.addEventListener(ev, function (e) { e.preventDefault(); els.drop.classList.add('over'); });
    });
    ['dragleave', 'drop'].forEach(function (ev) {
      els.drop.addEventListener(ev, function (e) { e.preventDefault(); els.drop.classList.remove('over'); });
    });
    els.drop.addEventListener('drop', function (e) {
      var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) handleFile(f);
    });
    els.sample.addEventListener('click', loadSample);
    document.querySelectorAll('.chip[data-look]').forEach(function (chip) {
      chip.addEventListener('click', function () { setLook(chip.getAttribute('data-look')); });
    });
    document.querySelectorAll('.chip[data-preset]').forEach(function (chip) {
      chip.addEventListener('click', function () { showPreset(chip.getAttribute('data-preset')); });
    });
    [els.size, els.variety, els.linedark, els.minshape].forEach(function (input) { input.addEventListener('input', changed); });
    document.querySelectorAll('input[name="gaps"], input[name="style"]').forEach(function (r) { r.addEventListener('change', changed); });
    els.raised.addEventListener('change', changed);
    els.fillshapes.addEventListener('change', changed);
    els.reset.addEventListener('click', function () {
      setLook('follow');
      els.raised.checked = true;
      raisedByLook.follow = true;
      els.fillshapes.checked = false;
      showPreset('standard');
    });
    els.split.addEventListener('input', applySplit);
    els.dlPic.addEventListener('click', downloadPicture);
    els.makeVid.addEventListener('click', makeVideo);
    els.stopVid.addEventListener('click', function () { stopVideo(false); });
    syncLabels();
  }

  wire();
})();
