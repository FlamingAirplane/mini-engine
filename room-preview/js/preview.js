// adine.me 3D Room Preview (Phase 2)
// Single camera & input owner:
// - Desktop: pointer lock on canvas click + clean non-locked mousemove fallback.
//   NEVER gated off by 'ontouchstart' in window (touchscreen laptops return true!).
//   Only ignores actual touch-originated pointer events (pointerType === 'touch').
// - Phone: touch drag-to-look + single clean touch move pad.
// - Controls: Scene Moods (1-6), Wall Glitch preset (Off / Subtle / Limbo), Pixel look toggle (OFF by default), Mute toggle, Info/Hotspot drawer.

import { PREVIEW_CONFIG } from './config.js';
import { buildLivePanels } from './live-panels.js';
import { refreshBooksPanel } from './books-adapter.js';
import { step, floorAt, setGate } from './walk.js';
import { startAmbience } from './ambience.js';
import { startGrass } from './grass.js';

const LOOK_BUNDLES = [
  './lib/mini-engine.look-light.js',
  './lib/mini-engine.look-picture.js',
  './lib/mini-engine.look-screens.js',
  './lib/mini-engine.audio-effects.js',
  './lib/mini-engine.models-gltf.js',
];
const RUNTIME_BUNDLE = './lib/mini-engine.runtime.js';

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = src;
    script.async = false;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error(`Failed to load ${src}`));
    document.head.append(script);
  });
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function hasWebGL2() {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    return gl !== null;
  } catch {
    return false;
  }
}

function dispatchKey(keyLabel) {
  const code = `Digit${keyLabel}`;
  window.dispatchEvent(new KeyboardEvent('keydown', { key: keyLabel, code, bubbles: true }));
  requestAnimationFrame(() => {
    window.dispatchEvent(new KeyboardEvent('keyup', { key: keyLabel, code, bubbles: true }));
  });
}

function setupUI() {
  const moodStrip = document.getElementById('mood-strip');
  const btnGlitch = document.getElementById('btn-glitch');
  const btnRetro = document.getElementById('btn-retro');
  const btnMute = document.getElementById('btn-mute');
  const btnPanel = document.getElementById('btn-panel');
  const btnCloseDrawer = document.getElementById('btn-close-drawer');
  const drawer = document.getElementById('room-drawer');
  const drawerBody = document.getElementById('drawer-body');
  const touchPad = document.getElementById('touch-pad');
  const touchKnob = document.getElementById('touch-pad-knob');
  const fallbackPanel = document.getElementById('fallback-panel');
  const hintPill = document.getElementById('hint-pill');

  let activeMood = 'forest';
  let muted = false;
  let panelOpen = false;
  const moodButtons = new Map();

  for (const mood of PREVIEW_CONFIG.moods) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ctrl-btn mood-btn';
    btn.dataset.mood = mood.id;
    btn.textContent = mood.label;
    btn.setAttribute('aria-pressed', mood.id === activeMood ? 'true' : 'false');
    if (mood.id === activeMood) btn.classList.add('is-active');
    btn.addEventListener('click', () => setMood(mood.id));
    moodButtons.set(mood.id, btn);
    moodStrip.append(btn);
  }

  function setMood(moodId) {
    const entry = PREVIEW_CONFIG.moods.find((m) => m.id === moodId);
    if (!entry) return;
    activeMood = moodId;
    for (const [id, btn] of moodButtons) {
      const on = id === moodId;
      btn.classList.toggle('is-active', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
    dispatchKey(entry.key);
  }

  function setDrawerOpen(open) {
    panelOpen = Boolean(open);
    drawer.classList.toggle('is-open', panelOpen);
    drawer.setAttribute('aria-hidden', panelOpen ? 'false' : 'true');
    btnPanel.setAttribute('aria-expanded', panelOpen ? 'true' : 'false');
    if (panelOpen && document.pointerLockElement) {
      document.exitPointerLock?.();
    }
    if (panelOpen) refreshBooksPanel();
  }

  btnPanel.addEventListener('click', () => setDrawerOpen(!panelOpen));
  btnCloseDrawer.addEventListener('click', () => setDrawerOpen(false));
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && panelOpen) setDrawerOpen(false);
  });

  // The card for one job poster, built on first use.
  let jobCard = null;
  function closeJobCard() {
    if (jobCard) jobCard.hidden = true;
  }
  function openJobCard(job) {
    if (!jobCard) {
      jobCard = document.createElement('div');
      jobCard.className = 'job-card';
      jobCard.setAttribute('role', 'dialog');
      jobCard.setAttribute('aria-labelledby', 'job-card-title');
      jobCard.innerHTML = '<div class="card-eyebrow">Work History</div><h3 id="job-card-title"></h3>'
        + '<p class="job-card-org"></p><p class="job-card-dates"></p><button type="button" class="ctrl-btn card-action">Close</button>';
      jobCard.querySelector('button').addEventListener('click', closeJobCard);
      document.body.append(jobCard);
    }
    jobCard.querySelector('h3').textContent = job.title;
    jobCard.querySelector('.job-card-org').textContent = job.organization;
    jobCard.querySelector('.job-card-dates').textContent = job.dates;
    jobCard.style.borderTopColor = job.accent;
    jobCard.hidden = false;
    if (document.pointerLockElement) document.exitPointerLock?.();
    jobCard.querySelector('button').focus();
  }
  const jobCardOpen = () => Boolean(jobCard && !jobCard.hidden);
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeJobCard();
  });
  // The same click can still be asking for pointer lock when the card opens.
  document.addEventListener('pointerlockchange', () => {
    if (jobCardOpen() && document.pointerLockElement) document.exitPointerLock?.();
  });

  function applyMute(nextMuted) {
    muted = Boolean(nextMuted);
    btnMute.setAttribute('aria-pressed', muted ? 'true' : 'false');
    btnMute.textContent = muted ? 'Muted' : 'Sound On';
    for (const media of document.querySelectorAll('audio, video')) {
      media.muted = muted;
    }
    try {
      const ctx = window.miniEngine?.player?.audioContext;
      if (ctx) muted ? ctx.suspend?.() : ctx.resume?.();
    } catch { /* ignore */ }
  }

  btnMute.addEventListener('click', () => applyMute(!muted));

  // Show single phone touch pad on narrow screens or when coarse pointer is used.
  function syncTouchPadVisibility() {
    const isPhoneLayout = window.innerWidth <= 768 || window.matchMedia?.('(pointer: coarse)').matches;
    touchPad.classList.toggle('is-visible', Boolean(isPhoneLayout));
  }
  syncTouchPadVisibility();
  window.addEventListener('resize', syncTouchPadVisibility);

  return {
    btnGlitch,
    btnRetro,
    btnMute,
    drawer,
    drawerBody,
    touchPad,
    touchKnob,
    fallbackPanel,
    hintPill,
    setMood,
    getActiveMood: () => activeMood,
    setDrawerOpen,
    // The job card stops looking and walking just like the drawer does.
    isPanelOpen: () => panelOpen || jobCardOpen(),
    openJobCard,
    isMuted: () => muted,
    applyMute,
  };
}

function attachCameraController(viewport, ui, bounds) {
  const camera = viewport.camera;
  const canvas = viewport.renderer.domElement;

  // Derive starting yaw/pitch from room.json camera look-at vector.
  const startPos = camera.position.clone();
  const dir = { x: 0, y: 0, z: -1 };
  if (typeof camera.getWorldDirection === 'function') {
    const tmp = camera.position.clone();
    camera.getWorldDirection(tmp);
    dir.x = tmp.x;
    dir.y = tmp.y;
    dir.z = tmp.z;
  }

  let yaw = Math.atan2(-dir.x, -dir.z);
  let pitch = clamp(Math.asin(clamp(dir.y, -1, 1)), bounds.minPitch, bounds.maxPitch);
  let posX = clamp(startPos.x, bounds.minX, bounds.maxX);
  let posY = clamp(startPos.y, 0.9, 2.55);
  let posZ = clamp(startPos.z, bounds.minZ, bounds.maxZ);

  // Height above whatever floor is underfoot; `ground` follows the floor smoothly over steps.
  let ground = floorAt(posX, posZ);
  let eye = posY - ground;

  const keys = new Set();
  let lastMouseX = null;
  let lastMouseY = null;
  let touchLookId = null;
  let lastTouchX = 0;
  let lastTouchY = 0;
  let padId = null;
  let padX = 0;
  let padY = 0;
  let lastFrame = performance.now();

  function applyCamera() {
    camera.rotation.order = 'YXZ';
    camera.rotation.y = yaw;
    camera.rotation.x = pitch;
    camera.rotation.z = 0;
    camera.position.set(posX, posY, posZ);
    camera.updateMatrixWorld?.();
    viewport.requestRender?.();
  }

  applyCamera();

  // Desktop mouse-follow look (pointer lock on click + clean non-locked mousemove fallback).
  // NEVER gated by 'ontouchstart' in window! Only ignore actual touch-originated events.
  canvas.addEventListener('click', (event) => {
    if (ui.isPanelOpen()) return;
    if (event.pointerType === 'touch') return;
    if (document.pointerLockElement !== canvas && typeof canvas.requestPointerLock === 'function') {
      try {
        const result = canvas.requestPointerLock();
        if (result && typeof result.catch === 'function') result.catch(() => {});
      } catch { /* fallback mousemove remains active */ }
    }
  });

  window.addEventListener('mousemove', (event) => {
    if (ui.isPanelOpen()) return;
    if (event.sourceCapabilities?.firesTouchEvents) return;

    let dx = 0;
    let dy = 0;
    if (document.pointerLockElement === canvas) {
      dx = event.movementX || 0;
      dy = event.movementY || 0;
    } else if (lastMouseX !== null && lastMouseY !== null) {
      dx = event.clientX - lastMouseX;
      dy = event.clientY - lastMouseY;
    }
    lastMouseX = event.clientX;
    lastMouseY = event.clientY;

    if (dx === 0 && dy === 0) return;
    yaw -= dx * bounds.lookSensitivity;
    pitch = clamp(pitch - dy * bounds.lookSensitivity, bounds.minPitch, bounds.maxPitch);
    applyCamera();
  });

  window.addEventListener('pointermove', (event) => {
    if (event.pointerType === 'touch') return;
    if (ui.isPanelOpen()) return;
    if (document.pointerLockElement === canvas) return;
    // Track fallback anchor cleanly even if browser emits pointermove before mousemove.
    if (lastMouseX === null || lastMouseY === null) {
      lastMouseX = event.clientX;
      lastMouseY = event.clientY;
    }
  });

  window.addEventListener('keydown', (event) => {
    if (ui.isPanelOpen()) return;
    const tag = event.target?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    const key = event.key.toLowerCase();
    keys.add(key);
  });

  window.addEventListener('keyup', (event) => {
    keys.delete(event.key.toLowerCase());
  });

  window.addEventListener('blur', () => {
    keys.clear();
    lastMouseX = null;
    lastMouseY = null;
  });

  // Phone touch drag-to-look on canvas.
  canvas.addEventListener('pointerdown', (event) => {
    if (event.pointerType !== 'touch') return;
    if (ui.isPanelOpen()) return;
    if (touchLookId === null) {
      touchLookId = event.pointerId;
      lastTouchX = event.clientX;
      lastTouchY = event.clientY;
      canvas.setPointerCapture?.(event.pointerId);
    }
  });

  canvas.addEventListener('pointermove', (event) => {
    if (event.pointerType !== 'touch' || event.pointerId !== touchLookId) return;
    const dx = event.clientX - lastTouchX;
    const dy = event.clientY - lastTouchY;
    lastTouchX = event.clientX;
    lastTouchY = event.clientY;
    yaw -= dx * bounds.touchLookSensitivity;
    pitch = clamp(pitch - dy * bounds.touchLookSensitivity, bounds.minPitch, bounds.maxPitch);
    applyCamera();
  });

  const endTouchLook = (event) => {
    if (event.pointerId === touchLookId) touchLookId = null;
  };
  canvas.addEventListener('pointerup', endTouchLook);
  canvas.addEventListener('pointercancel', endTouchLook);

  // Single clean touch move pad.
  const PAD_MAX = 32;
  function updatePad(clientX, clientY) {
    const rect = ui.touchPad.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    let dx = clientX - cx;
    let dy = clientY - cy;
    const dist = Math.hypot(dx, dy);
    if (dist > PAD_MAX) {
      dx = (dx / dist) * PAD_MAX;
      dy = (dy / dist) * PAD_MAX;
    }
    padX = dx / PAD_MAX;
    padY = dy / PAD_MAX;
    ui.touchKnob.style.transform = `translate(${dx}px, ${dy}px)`;
  }

  ui.touchPad.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    if (padId !== null) return;
    padId = event.pointerId;
    ui.touchPad.setPointerCapture?.(event.pointerId);
    updatePad(event.clientX, event.clientY);
  });

  ui.touchPad.addEventListener('pointermove', (event) => {
    if (event.pointerId !== padId) return;
    event.preventDefault();
    updatePad(event.clientX, event.clientY);
  });

  const endPad = (event) => {
    if (event.pointerId !== padId) return;
    padId = null;
    padX = 0;
    padY = 0;
    ui.touchKnob.style.transform = 'translate(0px, 0px)';
  };
  ui.touchPad.addEventListener('pointerup', endPad);
  ui.touchPad.addEventListener('pointercancel', endPad);

  // Smooth movement loop.
  function tick(now) {
    const dt = Math.min(0.05, Math.max(0.001, (now - lastFrame) / 1000));
    lastFrame = now;

    if (!ui.isPanelOpen()) {
      let forward = 0;
      let right = 0;
      if (keys.has('w') || keys.has('arrowup')) forward += 1;
      if (keys.has('s') || keys.has('arrowdown')) forward -= 1;
      if (keys.has('d') || keys.has('arrowright')) right += 1;
      if (keys.has('a') || keys.has('arrowleft')) right -= 1;

      forward += -padY;
      right += padX;

      const len = Math.hypot(forward, right);
      if (len > 0.01) {
        const scale = len > 1 ? 1 / len : 1;
        forward *= scale;
        right *= scale;

        const sinY = Math.sin(yaw);
        const cosY = Math.cos(yaw);
        const vx = (-sinY * forward + cosY * right) * bounds.moveSpeed;
        const vz = (-cosY * forward - sinY * right) * bounds.moveSpeed;

        [posX, posZ] = step(posX, posZ, vx * dt, vz * dt, bounds);
        applyCamera();
      }
    }

    const floor = floorAt(posX, posZ);
    if (Math.abs(floor - ground) > 0.001) {
      ground += (floor - ground) * Math.min(1, dt * 12);
      posY = ground + eye;
      applyCamera();
    }

    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);

  return {
    getState: () => ({ x: posX, y: posY, z: posZ, yaw, pitch }),
    jumpToView(view) {
      if (!view) return;
      posX = clamp(view.position[0], bounds.minX, bounds.maxX);
      posY = clamp(view.position[1], 0.9, 2.55);
      posZ = clamp(view.position[2], bounds.minZ, bounds.maxZ);
      yaw = view.yaw;
      pitch = clamp(view.pitch, bounds.minPitch, bounds.maxPitch);
      ground = floorAt(posX, posZ);
      eye = posY - ground;
      applyCamera();
    },
  };
}

async function boot() {
  const ui = setupUI();

  if (!hasWebGL2()) {
    ui.fallbackPanel.hidden = false;
    return;
  }

  // Default retro pixel crush OFF before Mini Engine reads localStorage.
  const urlRetro = new URLSearchParams(window.location.search).get('retro');
  if (urlRetro === null) {
    try {
      localStorage.setItem('mini-engine.retro', 'off');
    } catch { /* ignore storage blocks */ }
  }

  const response = await fetch('./scene/room.json');
  if (!response.ok) throw new Error(`Failed to load room scene (${response.status})`);
  const scene = await response.json();

  const sceneTag = document.createElement('script');
  sceneTag.id = 'mini-engine-scene';
  sceneTag.type = 'application/json';
  sceneTag.textContent = JSON.stringify(scene);
  document.head.append(sceneTag);

  await Promise.all(LOOK_BUNDLES.map(loadScript));
  await loadScript(RUNTIME_BUNDLE);

  const ok = await window.miniEngine.ready;
  if (!ok) {
    ui.fallbackPanel.hidden = false;
    return;
  }

  const { player, viewport } = window.miniEngine;
  viewport.setPixelRatioCap?.(2);

  // Enforce sharper modern look OFF by default unless user explicitly passed ?retro=on.
  if (urlRetro !== 'on') {
    player.setRetroLook(false);
  }

  function syncRetroButton() {
    const on = Boolean(player.retroLook);
    ui.btnRetro.setAttribute('aria-pressed', on ? 'true' : 'false');
    ui.btnRetro.textContent = on ? 'Pixel Look: ON' : 'Pixel Look: OFF';
  }
  syncRetroButton();

  ui.btnRetro.addEventListener('click', () => {
    player.setRetroLook(!player.retroLook);
    syncRetroButton();
  });

  const controller = attachCameraController(viewport, ui, PREVIEW_CONFIG.cameraBounds);

  // Outer WALL_SCREEN glitch preset control (Off / Subtle / Limbo).
  // Defaults to Subtle, and auto-sets to Off when prefers-reduced-motion: reduce is active.
  const reducedMotionQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  const glitchOrder = PREVIEW_CONFIG.glitchOrder ?? ['off', 'subtle', 'limbo'];
  let activeGlitch = reducedMotionQuery?.matches ? 'off' : 'subtle';

  function applyGlitchPreset(presetId) {
    const preset = PREVIEW_CONFIG.glitchPresets?.[presetId] ?? PREVIEW_CONFIG.glitchPresets?.off;
    if (!preset) return activeGlitch;
    activeGlitch = preset.id;

    if (ui.btnGlitch) {
      ui.btnGlitch.textContent = preset.label;
      ui.btnGlitch.setAttribute('aria-pressed', preset.id === 'off' ? 'false' : 'true');
      ui.btnGlitch.dataset.glitch = preset.id;
    }

    const reduceActive = preset.id === 'off';
    viewport.scene?.traverse?.((obj) => {
      const mat = obj.material;
      if (!mat || !mat.uniforms || !mat.userData?.panorama) return;
      const u = mat.uniforms;
      if (u.seams) u.seams.value = preset.seams;
      if (u.pixels) u.pixels.value = preset.pixels;
      if (u.dropout) u.dropout.value = preset.dropout;
      if (u.band) u.band.value = preset.band;
      if (u.glitch) u.glitch.value = preset.glitch ? 1 : 0;
      if (u.glitchFade) u.glitchFade.value = preset.fade ? 1 : 0;
      if (u.reduced) u.reduced.value = reduceActive ? 1 : 0;
      if (u.hasEffects) u.hasEffects.value = 1;
      mat.needsUpdate = true;
    });
    viewport.requestRender?.();
    return activeGlitch;
  }

  applyGlitchPreset(activeGlitch);

  // The garage door's script says when its doorway can be walked through.
  window.addEventListener('room:gate', (event) => setGate(event.detail.id, event.detail.open));

  // A click on a poster in the room (its script sends 'room:job') opens that job as a card.
  window.addEventListener('room:job', (event) => {
    const job = PREVIEW_CONFIG.jobPosters.find((j) => j.id === event.detail);
    if (job && !ui.isPanelOpen()) ui.openJobCard(job);
  });
  ui.btnGlitch?.addEventListener('click', () => {
    const nextIdx = (glitchOrder.indexOf(activeGlitch) + 1) % glitchOrder.length;
    applyGlitchPreset(glitchOrder[nextIdx]);
  });
  reducedMotionQuery?.addEventListener?.('change', (e) => {
    if (e.matches) applyGlitchPreset('off');
  });

  buildLivePanels({
    drawerBody: ui.drawerBody,
    onSelectHotspot: (spot) => {
      controller.jumpToView(spot.view);
      ui.setDrawerOpen(false);
    },
  });

  startAmbience();

  // The lawn needs the ground's textures, which may still be on the way.
  setTimeout(() => startGrass({ viewport, sceneData: scene, getCamera: () => controller.getState() }), 600);

  // Clean public handle for inspection & automated smoke check.
  window.roomPreview = {
    getCamera: () => controller.getState(),
    getRetroLook: () => Boolean(player.retroLook),
    setRetroLook: (on) => {
      player.setRetroLook(Boolean(on));
      syncRetroButton();
      return Boolean(player.retroLook);
    },
    getGlitchPreset: () => activeGlitch,
    setGlitchPreset: (id) => applyGlitchPreset(id),
    getMood: () => ui.getActiveMood(),
    setMood: (id) => ui.setMood(id),
    setPanelOpen: (open) => ui.setDrawerOpen(open),
    isPanelOpen: () => ui.isPanelOpen(),
    setMuted: (on) => ui.applyMute(on),
    isMuted: () => ui.isMuted(),
    jumpToHotspot: (id) => {
      const spot = PREVIEW_CONFIG.hotspots.find((h) => h.id === id);
      if (spot) controller.jumpToView(spot.view);
    },
  };
}

boot().catch((error) => {
  console.error('Room preview boot failed:', error);
  const fallback = document.getElementById('fallback-panel');
  if (fallback) fallback.hidden = false;
});
