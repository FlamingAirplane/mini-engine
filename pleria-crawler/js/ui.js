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
    var titleOverlay = $('title-overlay');
    var pauseOverlay = $('pause-overlay');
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

    function showBanner(text) {
      if (!banner) return;
      banner.textContent = text;
      banner.classList.add('show');
      if (bannerTimer) clearTimeout(bannerTimer);
      bannerTimer = setTimeout(function () { banner.classList.remove('show'); }, 2100);
    }

    function render(s) {
      var playing = s.mode === 'playing';
      hud.classList.toggle('hidden', s.mode === 'title');
      titleOverlay.classList.toggle('hidden', s.mode !== 'title');
      pauseOverlay.classList.toggle('hidden', s.mode !== 'paused');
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
      autoAimBtn.classList.toggle('active', s.autoAim);
      autoAimBtn.textContent = s.autoAim ? 'Aim: On' : 'Aim: Off';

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
    }

    // Buttons
    $('enter-btn').addEventListener('click', function () {
      game.start(game.getState().endless);
    });
    endlessSwitch.addEventListener('click', function () {
      game.setEndless(!game.getState().endless);
    });
    pleriaSwitch.addEventListener('click', function () {
      game.setPleriaFilter(!game.getState().pleriaFilter);
    });
    $('pause-btn').addEventListener('click', function () { game.togglePause(); });
    $('resume-btn').addEventListener('click', function () { game.setPaused(false); });
    $('restart-btn').addEventListener('click', function () { game.restart(); });
    $('play-again-btn').addEventListener('click', function () { game.start(false); });
    $('endless-again-btn').addEventListener('click', function () { game.startEndless(); });
    autoAimBtn.addEventListener('click', function () {
      game.setAutoAim(!game.getState().autoAim);
    });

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

    // Drag-to-look + click-to-attack on the Mini Engine canvas
    var lookPointerId = null;
    var lookLastX = 0;
    var lookLastY = 0;
    var lookMoved = 0;
    var rootEl = $('mini-engine-root');

    rootEl.addEventListener('pointerdown', function (e) {
      if (game.getState().mode !== 'playing') return;
      if (lookPointerId !== null) return;
      lookPointerId = e.pointerId;
      lookLastX = e.clientX;
      lookLastY = e.clientY;
      lookMoved = 0;
      rootEl.setPointerCapture?.(e.pointerId);
    });
    rootEl.addEventListener('pointermove', function (e) {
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
      // Quick tap / click on canvas attacks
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
        game.togglePause();
        return;
      }
      if (e.code === 'Space') {
        if (game.getState().mode === 'title') game.start(game.getState().endless);
        else game.attack();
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

    return { render: render, showBanner: showBanner };
  }

  global.PleriaCrawlerUI = { mountUI: mountUI };
})(typeof self !== 'undefined' ? self : this);
