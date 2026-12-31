// DOM & input layer for Pleria Crawler.
// Keeps screen layout cleanly separated from game rules (js/game.js).
(function (global) {
  'use strict';

  function formatTime(sec) {
    var s = Math.max(0, Math.floor(sec));
    var m = Math.floor(s / 60);
    var rem = s % 60;
    return m + ':' + (rem < 10 ? '0' : '') + rem;
  }

  function $(id) { return document.getElementById(id); }

  function mountUI(game) {
    var hud = $('hud');
    var sanctumBar = $('sanctum-bar');
    var titleOverlay = $('title-overlay');
    var pauseOverlay = $('pause-overlay');
    var loreOverlay = $('lore-overlay');
    var endOverlay = $('end-overlay');
    var hurtFlash = $('hurt-flash');
    var banner = $('wave-banner');
    var bannerTimer = null;

    var hpFill = $('hp-fill');
    var hpText = $('hp-text');
    var waveText = $('wave-text');
    var timeVal = $('time-val');
    var slainVal = $('slain-val');
    var multVal = $('mult-val');
    var evadeCdFill = $('evade-cd');
    var evadeBtn = $('evade-btn');
    var bossBar = $('boss-bar');
    var bossFill = $('boss-fill');
    var autoAimBtn = $('auto-aim-btn');
    var endlessSwitch = $('endless-switch');
    var pleriaSwitch = $('pleria-switch');
    var retroSwitch = $('retro-switch');
    var raysSwitch = $('rays-switch');
    var muteSwitch = $('mute-switch');
    var perfReadout = $('perf-readout');
    var qualityBtns = Array.prototype.slice.call(document.querySelectorAll('.quality-btn'));
    var loreSpeaker = $('lore-speaker');
    var loreText = $('lore-text');
    var loreChoices = $('lore-choices');

    function showBanner(text) {
      if (!banner) return;
      banner.textContent = text;
      banner.classList.add('show');
      if (bannerTimer) clearTimeout(bannerTimer);
      bannerTimer = setTimeout(function () { banner.classList.remove('show'); }, 2100);
    }

    function renderLore(lore) {
      if (!loreOverlay) return;
      loreOverlay.classList.toggle('hidden', !lore.open);
      if (!lore.open) return;
      loreSpeaker.textContent = lore.speaker || 'Crypt Inscription';
      loreText.textContent = lore.text || '';
      loreChoices.replaceChildren();
      (lore.choices || []).forEach(function (c) {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'primary-btn lore-choice-btn';
        btn.textContent = c.text;
        btn.addEventListener('click', function () { game.chooseLore(c.index); });
        loreChoices.appendChild(btn);
      });
    }

    function render(s) {
      var playing = s.mode === 'playing';
      var inSanctum = s.mode === 'sanctum';
      hud.classList.toggle('hidden', s.mode === 'title' || inSanctum);
      sanctumBar.classList.toggle('hidden', !inSanctum);
      titleOverlay.classList.toggle('hidden', s.mode !== 'title');
      pauseOverlay.classList.toggle('hidden', s.mode !== 'paused' || s.loreOpen);
      endOverlay.classList.toggle('hidden', s.mode !== 'win' && s.mode !== 'gameover');

      hpFill.style.width = Math.max(0, Math.min(100, (s.hp / s.maxHp) * 100)) + '%';
      hpText.textContent = s.hp + '/' + s.maxHp;
      waveText.textContent = 'Wave ' + s.wave + (s.endless ? ' · Endless' : ' / 2') + ' · ' + s.enemiesAlive + ' left';
      timeVal.textContent = formatTime(s.time);
      slainVal.textContent = String(s.slain);
      multVal.textContent = 'x' + s.multiplier;

      var cdPct = s.evadeCooldown > 0 ? Math.min(100, (s.evadeCd / s.evadeCooldown) * 100) : 0;
      evadeCdFill.style.height = cdPct + '%';
      evadeBtn.style.opacity = s.evadeReady ? '1' : '0.78';

      if (s.bossMaxHp > 0 && playing) {
        bossBar.classList.remove('hidden');
        bossFill.style.width = Math.max(0, Math.min(100, (s.bossHp / s.bossMaxHp) * 100)) + '%';
      } else {
        bossBar.classList.add('hidden');
      }

      hurtFlash.style.opacity = s.hurtFlash > 0 ? String(Math.min(1, s.hurtFlash * 3.5)) : '0';

      endlessSwitch.setAttribute('aria-checked', String(s.endless));
      pleriaSwitch.setAttribute('aria-checked', String(s.pleriaFilter));
      retroSwitch.setAttribute('aria-checked', String(s.retroLook));
      raysSwitch.setAttribute('aria-checked', String(s.audioRays));
      muteSwitch.setAttribute('aria-checked', String(s.muted));
      autoAimBtn.classList.toggle('active', s.autoAim);
      autoAimBtn.textContent = s.autoAim ? 'Aim: On' : 'Aim: Off';

      qualityBtns.forEach(function (btn) {
        btn.classList.toggle('active', btn.getAttribute('data-quality') === s.qualityMode);
      });

      if (perfReadout && s.mode === 'paused') {
        var perf = game.getPerfStats ? game.getPerfStats() : null;
        if (perf) {
          var drawPart = perf.draws !== null ? ' · ' + perf.draws + ' draws' : '';
          perfReadout.textContent = perf.fps + ' FPS · ' + perf.frameMs + ' ms · ' + perf.qualityLevel + drawPart;
        }
      }

      if (s.mode === 'win' || s.mode === 'gameover') {
        $('end-title').textContent = s.mode === 'win' ? 'Crypt Cleared' : 'Fallen in the Crypt';
        $('end-sub').textContent = s.mode === 'win'
          ? 'The Rose-Window Warden shatters into warm stone.'
          : 'The sentinels held the altar.';
        $('end-time').textContent = formatTime(s.time);
        $('end-slain').textContent = String(s.slain);
        $('end-wave').textContent = String(s.wave);
        $('end-mult').textContent = 'x' + s.peakMultiplier;
      }

      if (!playing) {
        releasePointerLock();
        mouseHasLast = false;
      }
      if (playing !== lastPlaying) {
        lastPlaying = playing;
        mouseHasLast = false;
      }
    }

    var rootEl = $('mini-engine-root');
    var lastPlaying = false;
    var mouseHasLast = false;
    var mouseLastX = 0;
    var mouseLastY = 0;
    var lastTouchAt = 0;

    function isPointerLocked() {
      var lockEl = document.pointerLockElement;
      return Boolean(lockEl && (lockEl === rootEl || rootEl.contains(lockEl)));
    }

    function isTouchOnlyDevice() {
      if (!window.matchMedia) return false;
      return window.matchMedia('(pointer: coarse)').matches && !window.matchMedia('(any-hover: hover)').matches;
    }

    function requestMouseLock() {
      if (isTouchOnlyDevice() || !rootEl || isPointerLocked()) return;
      var fn = rootEl.requestPointerLock;
      if (typeof fn !== 'function') return;
      try {
        var res = fn.call(rootEl);
        if (res && typeof res.catch === 'function') res.catch(function () {});
      } catch (err) {}
    }

    function releasePointerLock() {
      if (isPointerLocked() && typeof document.exitPointerLock === 'function') {
        try { document.exitPointerLock(); } catch (err) {}
      }
    }

    document.addEventListener('pointerlockchange', function () {
      mouseHasLast = false;
    });

    // Buttons
    $('enter-btn').addEventListener('click', function () {
      game.start(game.getState().endless);
      requestMouseLock();
    });
    endlessSwitch.addEventListener('click', function () { game.setEndless(!game.getState().endless); });
    pleriaSwitch.addEventListener('click', function () { game.setPleriaFilter(!game.getState().pleriaFilter); });
    retroSwitch.addEventListener('click', function () { game.setRetroLook(!game.getState().retroLook); });
    raysSwitch.addEventListener('click', function () { game.setAudioRays(!game.getState().audioRays); });
    muteSwitch.addEventListener('click', function () { game.setMuted(!game.getState().muted); });

    qualityBtns.forEach(function (btn) {
      btn.addEventListener('click', function () {
        game.setQuality(btn.getAttribute('data-quality'));
      });
    });

    $('lore-btn').addEventListener('click', function () { game.openLore(); });
    $('sanctum-lore-btn').addEventListener('click', function () { game.openLore(); });
    $('lore-close-btn').addEventListener('click', function () { game.closeLore(); });

    $('visit-sanctum-btn').addEventListener('click', function () { game.loadScene('sanctum'); });
    $('enter-sanctum-btn').addEventListener('click', function () { game.loadScene('sanctum'); });
    $('return-crypt-btn').addEventListener('click', function () {
      game.loadScene('crypt');
      requestMouseLock();
    });

    $('pause-btn').addEventListener('click', function () { game.togglePause(); });
    $('resume-btn').addEventListener('click', function () {
      game.setPaused(false);
      requestMouseLock();
    });
    $('restart-btn').addEventListener('click', function () {
      game.restart();
      requestMouseLock();
    });
    $('play-again-btn').addEventListener('click', function () {
      game.start(false);
      requestMouseLock();
    });
    $('endless-again-btn').addEventListener('click', function () {
      game.startEndless();
      requestMouseLock();
    });
    autoAimBtn.addEventListener('click', function () { game.setAutoAim(!game.getState().autoAim); });

    // Touch action buttons
    var attackBtn = $('attack-btn');
    attackBtn.addEventListener('pointerdown', function (e) {
      e.preventDefault();
      e.stopPropagation();
      game.attack();
    });
    evadeBtn.addEventListener('pointerdown', function (e) {
      e.preventDefault();
      e.stopPropagation();
      game.evade();
    });

    // Virtual movement pad (left thumb)
    var pad = $('move-pad');
    var knob = $('move-knob');
    var padPointerId = null;
    function updatePad(clientX, clientY) {
      var r = pad.getBoundingClientRect();
      var cx = r.left + r.width / 2;
      var cy = r.top + r.height / 2;
      var maxR = r.width * 0.36;
      var dx = clientX - cx;
      var dy = clientY - cy;
      var d = Math.hypot(dx, dy);
      if (d > maxR) { dx = (dx / d) * maxR; dy = (dy / d) * maxR; }
      knob.style.transform = 'translate(' + dx + 'px,' + dy + 'px)';
      game.setTouchMove(dx / maxR, -dy / maxR);
    }
    pad.addEventListener('pointerdown', function (e) {
      e.preventDefault();
      e.stopPropagation();
      padPointerId = e.pointerId;
      pad.setPointerCapture?.(e.pointerId);
      updatePad(e.clientX, e.clientY);
    });
    pad.addEventListener('pointermove', function (e) {
      if (e.pointerId !== padPointerId) return;
      e.preventDefault();
      updatePad(e.clientX, e.clientY);
    });
    function releasePad(e) {
      if (e.pointerId !== padPointerId) return;
      padPointerId = null;
      knob.style.transform = 'translate(0px,0px)';
      game.setTouchMove(0, 0);
    }
    pad.addEventListener('pointerup', releasePad);
    pad.addEventListener('pointercancel', releasePad);

    // Desktop: mouse-follow look (pointer lock + non-locked fallback) + click-to-attack.
    // Touch: keep drag-to-look + tap-to-attack on the Mini Engine canvas.
    var lookPointerId = null;
    var lookLastX = 0;
    var lookLastY = 0;
    var lookMoved = 0;

    function handleMouseLook(e) {
      if (game.getState().mode !== 'playing') return;
      if (e.pointerType === 'touch') return;
      if (performance.now() - lastTouchAt < 400) return;
      var dx = 0;
      var dy = 0;
      if (isPointerLocked()) {
        dx = e.movementX || 0;
        dy = e.movementY || 0;
        mouseHasLast = false;
      } else {
        if (!mouseHasLast) {
          mouseHasLast = true;
          mouseLastX = e.clientX;
          mouseLastY = e.clientY;
          return;
        }
        dx = e.clientX - mouseLastX;
        dy = e.clientY - mouseLastY;
        mouseLastX = e.clientX;
        mouseLastY = e.clientY;
      }
      if (dx || dy) game.lookBy(dx, dy);
    }

    document.addEventListener('mousemove', function (e) {
      handleMouseLook(e);
    });

    rootEl.addEventListener('pointerdown', function (e) {
      if (game.getState().mode !== 'playing') return;
      if (e.pointerType === 'touch') {
        lastTouchAt = performance.now();
        if (lookPointerId !== null) return;
        lookPointerId = e.pointerId;
        lookLastX = e.clientX;
        lookLastY = e.clientY;
        lookMoved = 0;
        rootEl.setPointerCapture?.(e.pointerId);
        return;
      }
      if (e.button !== 0) return;
      requestMouseLock();
      game.attack();
    });
    rootEl.addEventListener('pointermove', function (e) {
      if (e.pointerType !== 'touch') return;
      lastTouchAt = performance.now();
      if (e.pointerId !== lookPointerId) return;
      var dx = e.clientX - lookLastX;
      var dy = e.clientY - lookLastY;
      lookLastX = e.clientX;
      lookLastY = e.clientY;
      lookMoved += Math.hypot(dx, dy);
      game.lookBy(dx, dy);
    });
    function releaseLook(e) {
      if (e.pointerId !== lookPointerId) return;
      lookPointerId = null;
      if (lookMoved < 10 && e.type === 'pointerup') {
        game.attack();
      }
    }
    rootEl.addEventListener('pointerup', releaseLook);
    rootEl.addEventListener('pointercancel', releaseLook);

    // Keyboard controls
    window.addEventListener('keydown', function (e) {
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].indexOf(e.code) !== -1) {
        e.preventDefault();
      }
      if (e.code === 'Escape' || e.code === 'KeyP') {
        if (game.getState().loreOpen) { game.closeLore(); return; }
        game.togglePause();
        return;
      }
      if (e.code === 'Space') {
        if (game.getState().mode === 'title') {
          game.start(game.getState().endless);
          requestMouseLock();
        } else {
          game.attack();
        }
        return;
      }
      if (e.code === 'ShiftLeft' || e.code === 'ShiftRight' || e.code === 'KeyE') {
        game.evade();
        return;
      }
      game.setKey(e.code, true);
    });
    window.addEventListener('keyup', function (e) {
      game.setKey(e.code, false);
    });

    return { render: render, showBanner: showBanner, renderLore: renderLore };
  }

  global.PleriaCrawlerUI = { mountUI: mountUI };
})(typeof self !== 'undefined' ? self : this);