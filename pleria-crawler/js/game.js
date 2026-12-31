// Core game loop for Pleria Crawler.
// Drives Mini Engine's live player, viewport, and all local Mini Engine subsystems:
// multi-scene (crypt/sanctum), physics, walk/navmesh, GLTF models & animation,
// audio + DSP + rays, GPU particles, look parts (light/picture/screens/pleria),
// moods, UI panels, Ink story, occlusion, quality tiers, and profiler readout.
(function (global) {
  'use strict';

  var TWO_PI = Math.PI * 2;
  var EYE_Y = 1.65;
  var PLAYER_RADIUS = 0.55;
  var PLAYER_SPEED = 5.4;
  var EVADE_SPEED = 13.5;
  var EVADE_TIME = 0.2;
  var EVADE_COOLDOWN = 1.6;
  var ATTACK_COOLDOWN = 0.32;
  var ATTACK_RANGE = 3.45;
  var ATTACK_ARC = 1.08; // radians half-angle (~62 deg each side)
  var COMBO_DECAY = 4.2;

  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
  function normalizeAngle(a) {
    while (a > Math.PI) a -= TWO_PI;
    while (a < -Math.PI) a += TWO_PI;
    return a;
  }

  // Grid A* pathfinder built from CRYPT_LAYOUT so enemies steer around pillars and the central altar.
  function createArenaNav(layout) {
    var STEP = 1.0;
    var HALF = Math.floor(layout.arenaHalf);
    var MIN = -HALF;
    var SIZE = HALF * 2 + 1;
    var blocked = new Uint8Array(SIZE * SIZE);

    function toIdx(gx, gz) { return gz * SIZE + gx; }
    function toGrid(v) { return clamp(Math.round(v - MIN), 0, SIZE - 1); }
    function toWorld(g) { return g + MIN; }

    for (var gz = 0; gz < SIZE; gz++) {
      for (var gx = 0; gx < SIZE; gx++) {
        var wx = toWorld(gx);
        var wz = toWorld(gz);
        var hit = false;
        if (Math.hypot(wx, wz) < layout.altarRadius + 0.55) hit = true;
        if (!hit) {
          for (var i = 0; i < layout.pillars.length; i++) {
            var p = layout.pillars[i];
            if (Math.hypot(wx - p[0], wz - p[1]) < layout.pillarRadius + 0.55) {
              hit = true;
              break;
            }
          }
        }
        blocked[toIdx(gx, gz)] = hit ? 1 : 0;
      }
    }

    var DIRS = [
      [1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1],
      [1, 1, 1.414], [-1, 1, 1.414], [1, -1, 1.414], [-1, -1, 1.414],
    ];

    function nextWaypoint(fx, fz, tx, tz) {
      var sx = toGrid(fx);
      var sz = toGrid(fz);
      var ex = toGrid(tx);
      var ez = toGrid(tz);
      if (sx === ex && sz === ez) return [tx, tz];

      var n = SIZE * SIZE;
      var gScore = new Float32Array(n);
      var fScore = new Float32Array(n);
      var cameFrom = new Int32Array(n);
      var closed = new Uint8Array(n);
      var open = new Uint8Array(n);
      gScore.fill(1e9);
      fScore.fill(1e9);
      cameFrom.fill(-1);

      var start = toIdx(sx, sz);
      var goal = toIdx(ex, ez);
      gScore[start] = 0;
      fScore[start] = Math.hypot(ex - sx, ez - sz);
      var openList = [start];
      open[start] = 1;

      var best = start;
      var bestH = fScore[start];
      var iters = 0;

      while (openList.length > 0 && iters < 240) {
        iters++;
        var bi = 0;
        for (var i = 1; i < openList.length; i++) {
          if (fScore[openList[i]] < fScore[openList[bi]]) bi = i;
        }
        var cur = openList[bi];
        openList.splice(bi, 1);
        open[cur] = 0;
        if (closed[cur]) continue;
        closed[cur] = 1;
        if (cur === goal) { best = cur; break; }

        var cx = cur % SIZE;
        var cz = (cur - cx) / SIZE;
        var hCur = Math.hypot(ex - cx, ez - cz);
        if (hCur < bestH) { bestH = hCur; best = cur; }

        for (var d = 0; d < DIRS.length; d++) {
          var nx = cx + DIRS[d][0];
          var nz = cz + DIRS[d][1];
          if (nx < 0 || nz < 0 || nx >= SIZE || nz >= SIZE) continue;
          var ni = toIdx(nx, nz);
          if (closed[ni] || (blocked[ni] && ni !== goal)) continue;
          var ng = gScore[cur] + DIRS[d][2];
          if (ng < gScore[ni]) {
            cameFrom[ni] = cur;
            gScore[ni] = ng;
            fScore[ni] = ng + Math.hypot(ex - nx, ez - nz);
            if (!open[ni]) {
              openList.push(ni);
              open[ni] = 1;
            }
          }
        }
      }

      if (best === start) return [tx, tz];
      var node = best;
      var prev = best;
      while (node !== start && cameFrom[node] !== -1) {
        prev = node;
        node = cameFrom[node];
      }
      var wx = prev % SIZE;
      var wz = (prev - wx) / SIZE;
      return [toWorld(wx), toWorld(wz)];
    }

    return { nextWaypoint: nextWaypoint, step: STEP };
  }

  // Audio bank backed by local CC0 WAV samples + Web Audio DSP limiter & filter,
  // with zero-asset synth fallback when samples cannot decode (e.g. restricted file://).
  function createAudio() {
    var ctx = null;
    var master = null;
    var limiter = null;
    var filter = null;
    var buffers = Object.create(null);
    var muted = false;
    var raysEnabled = true;
    var loadingStarted = false;

    function ensure() {
      if (ctx) {
        if (ctx.state === 'suspended') ctx.resume().catch(function () {});
        return ctx;
      }
      var AC = global.AudioContext || global.webkitAudioContext;
      if (!AC) return null;
      try {
        ctx = new AC();
        filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.value = raysEnabled ? 4200 : 12000;
        limiter = ctx.createDynamicsCompressor();
        limiter.threshold.value = -8;
        limiter.ratio.value = 10;
        master = ctx.createGain();
        master.gain.value = muted ? 0 : 0.85;
        filter.connect(limiter);
        limiter.connect(master);
        master.connect(ctx.destination);
      } catch (e) {
        return null;
      }
      loadSamples();
      return ctx;
    }

    function loadSamples() {
      if (loadingStarted || !ctx || typeof fetch !== 'function') return;
      loadingStarted = true;
      var map = {
        click: 'assets/sounds/click.wav',
        hit: 'assets/sounds/hit.wav',
        jump: 'assets/sounds/jump.wav',
        coin: 'assets/sounds/coin.wav',
        chime: 'assets/sounds/chime.wav',
      };
      Object.keys(map).forEach(function (key) {
        fetch(map[key])
          .then(function (r) { return r.ok ? r.arrayBuffer() : null; })
          .then(function (buf) { return buf && ctx ? ctx.decodeAudioData(buf) : null; })
          .then(function (decoded) { if (decoded) buffers[key] = decoded; })
          .catch(function () {});
      });
    }

    function playSample(name, gainVal, rate) {
      if (muted) return false;
      var c = ensure();
      var b = buffers[name];
      if (!c || !b || !filter) return false;
      try {
        var src = c.createBufferSource();
        src.buffer = b;
        src.playbackRate.value = rate || 1;
        var g = c.createGain();
        g.gain.value = gainVal;
        src.connect(g);
        g.connect(filter);
        src.start();
        return true;
      } catch (e) {
        return false;
      }
    }

    function tone(freq, endFreq, dur, gainVal, type) {
      if (muted) return;
      var c = ensure();
      if (!c || !filter) return;
      var now = c.currentTime;
      var osc = c.createOscillator();
      var g = c.createGain();
      osc.type = type || 'triangle';
      osc.frequency.setValueAtTime(freq, now);
      if (endFreq && endFreq !== freq) osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + dur);
      g.gain.setValueAtTime(gainVal, now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      osc.connect(g);
      g.connect(filter);
      osc.start(now);
      osc.stop(now + dur + 0.02);
    }

    return {
      unlock: ensure,
      setMuted: function (on) {
        muted = Boolean(on);
        if (master && ctx) master.gain.setTargetAtTime(muted ? 0 : 0.85, ctx.currentTime, 0.02);
      },
      isMuted: function () { return muted; },
      setRays: function (on) {
        raysEnabled = Boolean(on);
        if (filter && ctx) filter.frequency.setTargetAtTime(raysEnabled ? 4200 : 12000, ctx.currentTime, 0.05);
      },
      isRaysEnabled: function () { return raysEnabled; },
      click: function () { if (!playSample('click', 0.45, 1)) tone(520, 420, 0.05, 0.06, 'triangle'); },
      swing: function () { if (!playSample('jump', 0.25, 1.45)) tone(280, 110, 0.11, 0.09, 'sawtooth'); },
      hit: function () { if (!playSample('hit', 0.55, 1)) tone(190, 68, 0.13, 0.14, 'square'); },
      kill: function () { if (!playSample('coin', 0.48, 0.92)) tone(360, 540, 0.18, 0.11, 'triangle'); },
      evade: function () { if (!playSample('jump', 0.38, 1.05)) tone(420, 170, 0.14, 0.08, 'sine'); },
      hurt: function () { if (!playSample('hit', 0.72, 0.62)) tone(120, 48, 0.22, 0.16, 'sawtooth'); },
      wave: function () {
        if (!playSample('chime', 0.36, 1)) {
          tone(330, 330, 0.2, 0.08, 'triangle');
          setTimeout(function () { tone(495, 495, 0.28, 0.08, 'triangle'); }, 110);
        }
      },
      win: function () {
        if (!playSample('chime', 0.55, 1.12)) {
          tone(330, 330, 0.25, 0.09, 'triangle');
          setTimeout(function () { tone(440, 440, 0.25, 0.09, 'triangle'); }, 120);
          setTimeout(function () { tone(660, 660, 0.4, 0.1, 'triangle'); }, 240);
        }
      },
      loadedCount: function () { return Object.keys(buffers).length; },
    };
  }

  function createGame(options) {
    var onState = options.onState || function () {};
    var onFeedback = options.onFeedback || function () {};
    var onLore = options.onLore || function () {};
    var layout = global.CRYPT_LAYOUT;
    var nav = createArenaNav(layout);
    var THREE = global.__miniEngineThree;
    var viewport = options.viewport;
    var enginePlayer = options.player || global.miniEngine?.player || null;
    var scene = viewport.scene;
    var camera = viewport.camera;
    var audio = createAudio();

    camera.rotation.order = 'YXZ';

    var enemyGroup = new THREE.Group();
    enemyGroup.name = 'pleria_enemies';
    scene.add(enemyGroup);

    var fxGroup = new THREE.Group();
    fxGroup.name = 'pleria_fx';
    scene.add(fxGroup);

    function getTplGeo(name, fallbackFactory) {
      var obj = scene.getObjectByName(name);
      var geo = null;
      if (obj) {
        obj.visible = false;
        if (obj.geometry) {
          geo = obj.geometry;
        } else if (typeof obj.traverse === 'function') {
          obj.traverse(function (child) {
            if (!geo && child && child.isMesh && child.geometry) {
              geo = child.geometry;
            }
          });
        }
      }
      if (!geo && typeof fallbackFactory === 'function') {
        geo = fallbackFactory();
      }
      return geo;
    }

    var tplCube = getTplGeo('__tpl_cube', function () {
      return typeof THREE.BoxGeometry === 'function' ? new THREE.BoxGeometry(1, 1, 1) : new THREE.CylinderGeometry(0.5, 0.5, 1, 4);
    });
    var tplCyl = getTplGeo('__tpl_cyl', function () {
      return new THREE.CylinderGeometry(0.5, 0.5, 1, 16);
    });
    var tplSphere = getTplGeo('__tpl_sphere', function () {
      return new THREE.SphereGeometry(0.5, 16, 12);
    });
    var tplTorus = getTplGeo('__tpl_torus', function () {
      return new THREE.TorusGeometry(0.5, 0.12, 12, 24);
    });

    // First-person mosaic sword/glaive viewmodel attached to camera
    var weaponPivot = new THREE.Group();
    var bladeMat = new THREE.MeshStandardMaterial({ color: '#efd0a4', roughness: 0.24, metalness: 0.78, emissive: '#6e3b1e' });
    var hiltMat = new THREE.MeshStandardMaterial({ color: '#5b4b42', roughness: 0.58, metalness: 0.42 });
    var bladeMesh = new THREE.Mesh(tplCube, bladeMat);
    bladeMesh.scale.set(0.075, 0.82, 0.12);
    bladeMesh.position.set(0, 0.36, 0);
    var guardMesh = new THREE.Mesh(tplCube, hiltMat);
    guardMesh.scale.set(0.28, 0.055, 0.13);
    guardMesh.position.set(0, -0.03, 0);
    var gripMesh = new THREE.Mesh(tplCyl, hiltMat);
    gripMesh.scale.set(0.07, 0.22, 0.07);
    gripMesh.position.set(0, -0.15, 0);
    var gemMesh = new THREE.Mesh(tplSphere, new THREE.MeshStandardMaterial({ color: '#ffd27a', emissive: '#d97a30', roughness: 0.18 }));
    gemMesh.scale.set(0.09, 0.09, 0.09);
    gemMesh.position.set(0, 0.04, 0.05);
    weaponPivot.add(bladeMesh, guardMesh, gripMesh, gemMesh);
    weaponPivot.position.set(0.56, -0.56, -0.78);
    weaponPivot.rotation.set(-0.58, 0.34, 0.26);
    camera.add(weaponPivot);
    if (!camera.parent) scene.add(camera);

    // Optional live WebGL2 Pleria screen filter (mini-engine.look-pleria.js)
    var pleriaPart = null;
    var pleriaFilterOn = false;
    var pleriaReadyPromise = null;

    async function setPleriaFilter(enabled) {
      enabled = Boolean(enabled);
      if (enabled === pleriaFilterOn && (enabled ? Boolean(pleriaPart?.pipeline) : true)) {
        emitState();
        return pleriaFilterOn;
      }
      if (enabled) {
        if (!pleriaPart && global.__miniEngineLook?.pleria) {
          if (!pleriaReadyPromise) {
            pleriaReadyPromise = (async function () {
              var mod = global.__miniEngineLook.pleria();
              var cfg = global.PleriaFilter
                ? global.PleriaFilter.miniEngineLookConfig()
                : { emptySpace: 'dark', size: 9, minShape: 0.1, shapeContrast: 0.55, followShapes: false, style: 'calm', raised: true, lineDarkness: 0.4 };
              return mod.start({
                viewport: viewport,
                scene: { settings: { look: { pleria: cfg }, quality: state.qualityMode === 'auto' ? 'medium' : state.qualityMode } },
                quality: state.qualityMode === 'auto' ? 'medium' : state.qualityMode,
                warn: function (m) { console.warn(m); },
              });
            })();
          }
          try {
            pleriaPart = await pleriaReadyPromise;
          } catch (err) {
            console.warn('Pleria filter unavailable:', err);
            pleriaPart = null;
          }
        }
        if (pleriaPart && pleriaPart.pipeline) {
          viewport.setPipeline?.(pleriaPart.pipeline);
          pleriaFilterOn = true;
        } else {
          pleriaFilterOn = false;
        }
      } else {
        viewport.setPipeline?.(null);
        pleriaFilterOn = false;
      }
      viewport.requestRender?.();
      emitState();
      return pleriaFilterOn;
    }

    // Ink story runner backed by mini-engine.story.js + assets/crypt-lore.json
    var loreState = { open: false, text: '', speaker: 'Inscription', choices: [], error: null };
    var inkStory = null;
    var inkDataCache = null;

    function drainStory() {
      if (!inkStory) return;
      var lines = [];
      while (inkStory.canContinue) {
        var line = String(inkStory.Continue() || '').trim();
        if (line) lines.push(line);
        var tags = inkStory.currentTags || [];
        for (var i = 0; i < tags.length; i++) {
          var t = String(tags[i]);
          if (t.indexOf('speaker:') === 0) loreState.speaker = t.slice(8).trim();
          else if (t.indexOf('mood:') === 0) setMood(t.slice(5).trim());
          else if (t.indexOf('scene:') === 0) {
            var target = t.slice(6).trim();
            if (target === 'sanctum' || target === 'crypt') {
              loreState.open = false;
              loadScene(target);
              return;
            }
          }
        }
      }
      loreState.text = lines.join('\n\n') || loreState.text;
      loreState.choices = (inkStory.currentChoices || []).map(function (c, idx) {
        return { index: idx, text: c.text };
      });
      onLore(Object.assign({}, loreState));
    }

    async function openLore() {
      audio.click();
      loreState.error = null;
      if (!global.__miniEngineStory) {
        loreState.open = true;
        loreState.text = 'The inscription module is unavailable in this build.';
        loreState.choices = [];
        onLore(Object.assign({}, loreState));
        return loreState;
      }
      try {
        if (!inkDataCache) {
          var res = await fetch('assets/crypt-lore.json');
          if (!res.ok) throw new Error('HTTP ' + res.status);
          inkDataCache = await res.json();
        }
        var storyMod = global.__miniEngineStory();
        inkStory = new storyMod.Story(JSON.stringify(inkDataCache));
        loreState.open = true;
        loreState.speaker = 'Crypt Inscription';
        loreState.text = '';
        loreState.choices = [];
        drainStory();
      } catch (err) {
        loreState.open = true;
        loreState.error = String(err && err.message || err);
        loreState.text = 'Could not read crypt-lore.json.';
        loreState.choices = [];
        onLore(Object.assign({}, loreState));
      }
      emitState();
      return loreState;
    }

    function chooseLore(index) {
      audio.click();
      if (!inkStory) return;
      try {
        inkStory.ChooseChoiceIndex(index);
        drainStory();
      } catch (err) {
        loreState.error = String(err && err.message || err);
        onLore(Object.assign({}, loreState));
      }
    }

    function closeLore() {
      loreState.open = false;
      onLore(Object.assign({}, loreState));
      emitState();
    }

    var bodyGeo = tplCube;
    var headGeo = tplSphere;
    var visorGeo = tplCube;
    var shardGeo = tplCube;
    var bossBodyGeo = tplCyl;
    var bossHaloGeo = tplTorus;
    var ringGeo = new THREE.PlaneGeometry(1.9, 1.9);
    ringGeo.rotateX(-Math.PI / 2);

    var state = {
      mode: 'title', // 'title' | 'playing' | 'paused' | 'sanctum' | 'win' | 'gameover'
      sceneId: 'crypt',
      mood: 'crypt_calm',
      endless: false,
      autoAim: Boolean(options.defaultAutoAim),
      hp: 100,
      maxHp: 100,
      time: 0,
      wave: 1,
      slain: 0,
      multiplier: 1,
      peakMultiplier: 1,
      comboTimer: 0,
      enemiesAlive: 0,
      bossHp: 0,
      bossMaxHp: 0,
      evadeCd: 0,
      evadeReady: true,
      attackCd: 0,
      pleriaFilter: false,
      retroLook: false,
      qualityMode: enginePlayer?.qualityMode || 'auto',
      qualityLevel: enginePlayer?.quality || 'high',
      audioRays: true,
      muted: false,
      loreOpen: false,
      fps: 60,
      frameMs: 16.7,
    };

    var player = {
      x: 0,
      z: 6.2,
      yaw: 0,
      pitch: 0.04,
      evadeTimer: 0,
      evadeDx: 0,
      evadeDz: 0,
      invuln: 0,
      bobTime: 0,
      swingTimer: 0,
      hurtFlash: 0,
      shake: 0,
    };

    var input = {
      keys: Object.create(null),
      moveX: 0,
      moveY: 0,
    };

    var enemies = [];
    var fxList = [];
    var rafId = null;
    var lastTs = 0;
    var emitAccum = 0;
    var fpsAccumTime = 0;
    var fpsAccumFrames = 0;

    function getSystemStatus() {
      return {
        runtime: Boolean(global.miniEngine?.player),
        walk: Boolean(global.__miniEngineWalk),
        physics: Boolean(global.__miniEnginePhysics),
        particles: Boolean(global.__miniEngineParticles),
        occlusion: Boolean(global.__miniEngineOcclusion),
        audioEffects: Boolean(global.__miniEngineAudio?.effects),
        audioRays: Boolean(global.__miniEngineAudio?.rays),
        lookLight: Boolean(global.__miniEngineLook?.light),
        lookPicture: Boolean(global.__miniEngineLook?.picture),
        lookScreens: Boolean(global.__miniEngineLook?.screens),
        lookPleria: Boolean(global.__miniEngineLook?.pleria),
        ui: Boolean(global.__miniEngineUi),
        modelsGltf: Boolean(global.__miniEngineModels?.gltf),
        story: Boolean(global.__miniEngineStory),
        profiler: Boolean(global.miniEngine?.profiler || global.__miniEngineProfile),
        audioSamplesLoaded: audio.loadedCount(),
        scenes: global.CRAWLER_SCENES ? Object.keys(global.CRAWLER_SCENES.scenes) : ['crypt'],
      };
    }

    function setMood(moodId) {
      var target = moodId === 'boss_warden' || moodId === 'sanctum_gold' ? moodId : 'crypt_calm';
      state.mood = target;
      var roseGlow = scene.getObjectByName('Rose glow');
      var altarLight = scene.getObjectByName('Altar light');
      if (target === 'boss_warden') {
        if (roseGlow?.color) roseGlow.color.set('#ff6f4c');
        if (roseGlow) roseGlow.intensity = 36;
        if (altarLight?.color) altarLight.color.set('#ff9654');
        if (altarLight) altarLight.intensity = 26;
        if (scene.fog?.color) scene.fog.color.set('#1a0c0e');
      } else if (target === 'sanctum_gold') {
        if (roseGlow?.color) roseGlow.color.set('#ffd98a');
        if (roseGlow) roseGlow.intensity = 34;
        if (altarLight?.color) altarLight.color.set('#ffe5a3');
        if (altarLight) altarLight.intensity = 24;
        if (scene.fog?.color) scene.fog.color.set('#1f1a12');
      } else {
        if (roseGlow?.color) roseGlow.color.set('#f2b274');
        if (roseGlow) roseGlow.intensity = 28;
        if (altarLight?.color) altarLight.color.set('#f5c67e');
        if (altarLight) altarLight.intensity = 20;
        if (scene.fog?.color) scene.fog.color.set('#0e1016');
      }
      viewport.requestRender?.();
      emitState();
      return state.mood;
    }

    function setQuality(mode) {
      var allowed = ['auto', 'low', 'medium', 'high'];
      var next = allowed.indexOf(mode) !== -1 ? mode : 'auto';
      state.qualityMode = next;
      if (enginePlayer?.setQuality) {
        try {
          var resolved = enginePlayer.setQuality(next);
          state.qualityLevel = enginePlayer.quality || resolved || next;
        } catch (err) {
          console.warn('Quality change failed:', err);
        }
      }
      emitState();
      return state.qualityMode;
    }

    function setRetroLook(on) {
      var next = Boolean(on);
      state.retroLook = next;
      if (enginePlayer?.setRetroLook) {
        try { enginePlayer.setRetroLook(next); } catch (err) {}
      }
      viewport.requestRender?.();
      emitState();
      return state.retroLook;
    }

    function setAudioRays(on) {
      var next = Boolean(on);
      state.audioRays = next;
      audio.setRays(next);
      emitState();
      return state.audioRays;
    }

    function setMuted(on) {
      var next = Boolean(on);
      state.muted = next;
      audio.setMuted(next);
      emitState();
      return state.muted;
    }

    async function loadScene(id) {
      var target = id === 'sanctum' ? 'sanctum' : 'crypt';
      state.sceneId = target;
      clearEnemiesAndFx();
      if (target === 'sanctum') {
        state.mode = 'sanctum';
        weaponPivot.visible = false;
        setMood('sanctum_gold');
        audio.wave();
        onFeedback('Rose Sanctum · Rest beside the glass');
        if (enginePlayer?.start && global.SANCTUM_SCENE) {
          try { await enginePlayer.start(global.SANCTUM_SCENE); } catch (err) { console.warn('Sanctum load fallback:', err); }
        }
        // Re-ensure dynamic containers & camera belong to scene cleanly
        if (!enemyGroup.parent) scene.add(enemyGroup);
        if (!fxGroup.parent) scene.add(fxGroup);
        camera.position.set(0, 1.75, 4.8);
        camera.lookAt(0, 1.85, -3.5);
      } else {
        weaponPivot.visible = true;
        setMood('crypt_calm');
        if (enginePlayer?.start && global.CRYPT_SCENE) {
          try { await enginePlayer.start(global.CRYPT_SCENE); } catch (err) { console.warn('Crypt reload fallback:', err); }
        }
        if (!enemyGroup.parent) scene.add(enemyGroup);
        if (!fxGroup.parent) scene.add(fxGroup);
        if (!camera.parent) scene.add(camera);
        resetRun(state.endless);
        state.mode = 'playing';
      }
      if (pleriaFilterOn) setPleriaFilter(true);
      viewport.requestRender?.();
      emitState();
      return state.sceneId;
    }

    function getPerfStats() {
      var rep = null;
      try { rep = global.miniEngine?.profiler?.report?.() || null; } catch (e) {}
      return {
        fps: state.fps,
        frameMs: state.frameMs,
        qualityMode: state.qualityMode,
        qualityLevel: state.qualityLevel,
        draws: rep?.renderer?.calls ?? rep?.draws ?? null,
        slowFrames: rep?.slowFrames?.length ?? 0,
        profilerActive: Boolean(rep),
      };
    }

    function resolveCircleCollision(x, z, radius) {
      var lim = layout.arenaHalf - radius;
      x = clamp(x, -lim, lim);
      z = clamp(z, -lim, lim);

      var ad = Math.hypot(x, z);
      var aMin = layout.altarRadius + radius;
      if (ad < aMin && ad > 0.0001) {
        x = (x / ad) * aMin;
        z = (z / ad) * aMin;
      }

      for (var i = 0; i < layout.pillars.length; i++) {
        var p = layout.pillars[i];
        var dx = x - p[0];
        var dz = z - p[1];
        var d = Math.hypot(dx, dz);
        var pMin = layout.pillarRadius + radius;
        if (d < pMin && d > 0.0001) {
          x = p[0] + (dx / d) * pMin;
          z = p[1] + (dz / d) * pMin;
        }
      }
      return [x, z];
    }

    function spawnBurst(x, y, z, colorHex, count) {
      for (var i = 0; i < (count || 6); i++) {
        var mesh = new THREE.Mesh(
          tplCube,
          new THREE.MeshBasicMaterial({ color: colorHex })
        );
        mesh.scale.set(0.18, 0.18, 0.18);
        mesh.position.set(x, y, z);
        fxGroup.add(mesh);
        var ang = Math.random() * TWO_PI;
        var spd = 2.2 + Math.random() * 3.8;
        fxList.push({
          mesh: mesh,
          vx: Math.cos(ang) * spd,
          vy: 1.5 + Math.random() * 3.0,
          vz: Math.sin(ang) * spd,
          life: 0.42 + Math.random() * 0.25,
          maxLife: 0.65,
        });
      }
    }

    function clearEnemiesAndFx() {
      for (var i = 0; i < enemies.length; i++) enemyGroup.remove(enemies[i].group);
      enemies = [];
      for (var j = 0; j < fxList.length; j++) fxGroup.remove(fxList[j].mesh);
      fxList = [];
    }

    function makeEnemyMesh(isBoss) {
      var group = new THREE.Group();
      var baseColor = isBoss ? '#5b3932' : '#3a4248';
      var accentColor = isBoss ? '#e6a86a' : '#c9876e';
      var bodyMat = new THREE.MeshStandardMaterial({ color: baseColor, roughness: 0.58, metalness: 0.32, emissive: '#120d0c' });
      var accentMat = new THREE.MeshStandardMaterial({ color: accentColor, roughness: 0.35, metalness: 0.55, emissive: isBoss ? '#7c3f1d' : '#4a2419' });
      var eyeMat = new THREE.MeshBasicMaterial({ color: isBoss ? '#ffe29c' : '#f5b864' });

      if (isBoss) {
        var bBody = new THREE.Mesh(bossBodyGeo, bodyMat);
        bBody.name = 'enemy_body';
        bBody.scale.set(1.5, 2.55, 1.5);
        bBody.position.y = 1.28;
        var bHead = new THREE.Mesh(headGeo, accentMat);
        bHead.name = 'enemy_head';
        bHead.scale.set(0.88, 0.88, 0.88);
        bHead.position.y = 2.95;
        var bEye = new THREE.Mesh(visorGeo, eyeMat);
        bEye.scale.set(0.76, 0.18, 0.22);
        bEye.position.set(0, 2.95, 0.44);
        var halo = new THREE.Mesh(bossHaloGeo, accentMat);
        halo.scale.set(2.3, 2.3, 1.2);
        halo.position.set(0, 2.6, -0.38);
        var ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: '#d98a4e', side: THREE.DoubleSide, transparent: true, opacity: 0.35 }));
        ring.position.y = 0.05;
        ring.scale.set(1.5, 1.5, 1.5);
        group.add(bBody, bHead, bEye, halo, ring);
        return { group: group, bodyMat: bodyMat, halo: halo, ring: ring, baseColor: baseColor };
      }

      var body = new THREE.Mesh(bodyGeo, bodyMat);
      body.name = 'enemy_body';
      body.scale.set(0.95, 1.55, 0.68);
      body.position.y = 0.92;
      var head = new THREE.Mesh(headGeo, accentMat);
      head.name = 'enemy_head';
      head.scale.set(0.62, 0.62, 0.62);
      head.position.y = 2.02;
      var eye = new THREE.Mesh(visorGeo, eyeMat);
      eye.scale.set(0.56, 0.13, 0.18);
      eye.position.set(0, 2.02, 0.28);
      var shL = new THREE.Mesh(shardGeo, accentMat);
      shL.scale.set(0.28, 0.72, 0.28);
      shL.position.set(-0.7, 1.45, 0);
      shL.rotation.z = 0.25;
      var shR = new THREE.Mesh(shardGeo, accentMat);
      shR.scale.set(0.28, 0.72, 0.28);
      shR.position.set(0.7, 1.45, 0);
      shR.rotation.z = -0.25;
      var sRing = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: '#b56e54', side: THREE.DoubleSide, transparent: true, opacity: 0.24 }));
      sRing.position.y = 0.05;
      sRing.scale.set(0.9, 0.9, 0.9);
      group.add(body, head, eye, shL, shR, sRing);
      return { group: group, bodyMat: bodyMat, halo: null, ring: sRing, baseColor: baseColor };
    }

    function spawnEnemy(kind, x, z, scaleFactor) {
      var isBoss = kind === 'boss';
      var visual = makeEnemyMesh(isBoss);
      visual.group.position.set(x, 0, z);
      enemyGroup.add(visual.group);

      var maxHp = isBoss ? Math.round(145 * scaleFactor) : Math.round(45 * scaleFactor);
      enemies.push({
        kind: kind,
        isBoss: isBoss,
        x: x,
        z: z,
        vx: 0,
        vz: 0,
        radius: isBoss ? 1.1 : 0.68,
        hp: maxHp,
        maxHp: maxHp,
        speed: isBoss ? (2.55 + Math.min(1.1, (scaleFactor - 1) * 0.8)) : (2.7 + Math.min(1.4, (scaleFactor - 1) * 0.9)),
        damage: isBoss ? 22 : 12,
        reach: isBoss ? 2.55 : 1.75,
        attackCd: 0.8 + Math.random() * 0.6,
        windup: 0,
        flash: 0,
        bobOffset: Math.random() * TWO_PI,
        group: visual.group,
        bodyMat: visual.bodyMat,
        halo: visual.halo,
        ring: visual.ring,
        baseColor: visual.baseColor,
        navTimer: Math.random() * 0.25,
        navX: x,
        navZ: z,
      });
    }

    function spawnWave(waveNum) {
      state.wave = waveNum;
      var scale = 1 + Math.max(0, waveNum - 2) * 0.18;
      if (waveNum === 1) {
        setMood('crypt_calm');
        spawnEnemy('sentinel', -5.6, -2.5, 1);
        spawnEnemy('sentinel', 5.6, -2.5, 1);
        spawnEnemy('sentinel', -3.2, -6.2, 1);
        spawnEnemy('sentinel', 3.2, -6.2, 1);
        onFeedback('Wave 1 · Mosaic Sentinels');
      } else if (waveNum === 2) {
        setMood('boss_warden');
        spawnEnemy('boss', 0, -5.8, 1);
        spawnEnemy('sentinel', -5.8, -1.8, 1);
        spawnEnemy('sentinel', 5.8, -1.8, 1);
        onFeedback('Wave 2 · Rose-Window Warden');
      } else {
        setMood('boss_warden');
        var extra = Math.min(4, Math.floor((waveNum - 1) / 2));
        spawnEnemy('boss', 0, -6.0, scale);
        var pts = [[-6.0, -2.0], [6.0, -2.0], [-5.2, 2.2], [5.2, 2.2], [-2.8, -6.5], [2.8, -6.5]];
        for (var i = 0; i < 2 + extra; i++) {
          var p = pts[i % pts.length];
          spawnEnemy('sentinel', p[0], p[1], scale);
        }
        onFeedback('Endless Wave ' + waveNum);
      }
      audio.wave();
      syncBossAndCount();
      emitState();
    }

    function syncBossAndCount() {
      state.enemiesAlive = enemies.length;
      var boss = null;
      for (var i = 0; i < enemies.length; i++) {
        if (enemies[i].isBoss) { boss = enemies[i]; break; }
      }
      state.bossHp = boss ? Math.max(0, boss.hp) : 0;
      state.bossMaxHp = boss ? boss.maxHp : 0;
    }

    function resetRun(endless) {
      clearEnemiesAndFx();
      state.endless = typeof endless === 'boolean' ? endless : state.endless;
      state.hp = state.maxHp;
      state.time = 0;
      state.wave = 1;
      state.slain = 0;
      state.multiplier = 1;
      state.peakMultiplier = 1;
      state.comboTimer = 0;
      state.evadeCd = 0;
      state.evadeReady = true;
      state.attackCd = 0;
      player.x = 0;
      player.z = 6.2;
      player.yaw = 0;
      player.pitch = 0.04;
      player.evadeTimer = 0;
      player.invuln = 0.6;
      player.swingTimer = 0;
      player.hurtFlash = 0;
      player.shake = 0;
      weaponPivot.visible = true;
      applyCamera();
      spawnWave(1);
    }

    function start(endless) {
      audio.unlock();
      audio.click();
      if (state.sceneId !== 'crypt') {
        loadScene('crypt');
        return;
      }
      resetRun(endless);
      state.mode = 'playing';
      emitState();
    }

    function setPaused(paused) {
      if (state.mode !== 'playing' && state.mode !== 'paused') return;
      state.mode = paused ? 'paused' : 'playing';
      if (!paused) lastTs = performance.now();
      audio.click();
      emitState();
    }

    function togglePause() {
      if (state.mode === 'playing') setPaused(true);
      else if (state.mode === 'paused') setPaused(false);
    }

    function setEndless(v) {
      state.endless = Boolean(v);
      audio.click();
      emitState();
    }

    function setAutoAim(v) {
      state.autoAim = Boolean(v);
      audio.click();
      emitState();
    }

    function setKey(code, down) { input.keys[code] = down; }
    function setTouchMove(x, y) {
      input.moveX = clamp(x, -1, 1);
      input.moveY = clamp(y, -1, 1);
    }

    function lookBy(dx, dy) {
      if (state.mode !== 'playing') return;
      player.yaw = normalizeAngle(player.yaw - dx * 0.0052);
      player.pitch = clamp(player.pitch - dy * 0.0042, -0.45, 0.55);
    }

    function getMoveIntent() {
      var ix = input.moveX;
      var iy = input.moveY;
      if (input.keys.KeyW || input.keys.ArrowUp) iy += 1;
      if (input.keys.KeyS || input.keys.ArrowDown) iy -= 1;
      if (input.keys.KeyD || input.keys.ArrowRight) ix += 1;
      if (input.keys.KeyA || input.keys.ArrowLeft) ix -= 1;
      var len = Math.hypot(ix, iy);
      if (len > 1) { ix /= len; iy /= len; }
      return [ix, iy];
    }

    function evade() {
      if (state.mode !== 'playing' || state.evadeCd > 0) return false;
      var intent = getMoveIntent();
      var fwdX = -Math.sin(player.yaw);
      var fwdZ = -Math.cos(player.yaw);
      var rightX = Math.cos(player.yaw);
      var rightZ = -Math.sin(player.yaw);
      var dx = fwdX * intent[1] + rightX * intent[0];
      var dz = fwdZ * intent[1] + rightZ * intent[0];
      var len = Math.hypot(dx, dz);
      if (len < 0.05) { dx = fwdX; dz = fwdZ; }
      else { dx /= len; dz /= len; }
      player.evadeDx = dx;
      player.evadeDz = dz;
      player.evadeTimer = EVADE_TIME;
      player.invuln = Math.max(player.invuln, EVADE_TIME + 0.16);
      state.evadeCd = EVADE_COOLDOWN;
      state.evadeReady = false;
      audio.evade();
      spawnBurst(player.x, 0.65, player.z, '#e6d8be', 4);
      emitState();
      return true;
    }

    function attack() {
      if (state.mode !== 'playing' || state.attackCd > 0) return false;
      state.attackCd = ATTACK_COOLDOWN;
      player.swingTimer = 0.24;
      audio.swing();

      var fwdX = -Math.sin(player.yaw);
      var fwdZ = -Math.cos(player.yaw);
      var hitCount = 0;
      var killedCount = 0;

      for (var i = enemies.length - 1; i >= 0; i--) {
        var e = enemies[i];
        var ex = e.x - player.x;
        var ez = e.z - player.z;
        var dist = Math.hypot(ex, ez);
        if (dist > ATTACK_RANGE + e.radius) continue;
        var dot = dist > 0.001 ? (ex / dist) * fwdX + (ez / dist) * fwdZ : 1;
        var ang = Math.acos(clamp(dot, -1, 1));
        if (ang > ATTACK_ARC && dist > 1.25) continue;

        hitCount++;
        e.hp -= 26;
        e.flash = 0.18;
        var nx = dist > 0.001 ? ex / dist : fwdX;
        var nz = dist > 0.001 ? ez / dist : fwdZ;
        var kb = e.isBoss ? 2.6 : 5.2;
        e.vx += nx * kb;
        e.vz += nz * kb;
        spawnBurst(e.x, e.isBoss ? 1.85 : 1.3, e.z, '#ffda88', e.isBoss ? 10 : 6);

        if (e.hp <= 0) {
          killedCount++;
          spawnBurst(e.x, 1.35, e.z, e.isBoss ? '#e69468' : '#c9876e', e.isBoss ? 18 : 10);
          enemyGroup.remove(e.group);
          enemies.splice(i, 1);
          state.slain += 1;
          state.multiplier = Math.min(8, state.multiplier + (e.isBoss ? 2 : 1));
          if (state.multiplier > state.peakMultiplier) state.peakMultiplier = state.multiplier;
          state.comboTimer = COMBO_DECAY;
          state.hp = Math.min(state.maxHp, state.hp + (e.isBoss ? 18 : 6));
        }
      }

      if (killedCount > 0) {
        audio.kill();
        player.shake = Math.max(player.shake, 0.19);
      } else if (hitCount > 0) {
        audio.hit();
        player.shake = Math.max(player.shake, 0.12);
      }

      syncBossAndCount();
      if (enemies.length === 0) {
        if (state.wave >= 2 && !state.endless) {
          state.mode = 'win';
          audio.win();
          onFeedback('Crypt cleared');
        } else {
          spawnWave(state.wave + 1);
        }
      }
      emitState();
      return true;
    }

    function applyCamera() {
      var bobY = state.mode === 'playing' ? Math.sin(player.bobTime * 11) * 0.04 : Math.sin(performance.now() * 0.0008) * 0.05;
      var sx = player.shake > 0 ? (Math.random() - 0.5) * player.shake * 0.6 : 0;
      var sy = player.shake > 0 ? (Math.random() - 0.5) * player.shake * 0.6 : 0;
      camera.position.set(player.x + sx, EYE_Y + bobY + sy, player.z);
      camera.rotation.set(player.pitch, player.yaw, 0);
    }

    function updateAutoAim(dt) {
      if (!state.autoAim || enemies.length === 0) return;
      var nearest = null;
      var bestD = Infinity;
      for (var i = 0; i < enemies.length; i++) {
        var e = enemies[i];
        var d = Math.hypot(e.x - player.x, e.z - player.z);
        if (d < bestD) { bestD = d; nearest = e; }
      }
      if (!nearest || bestD > 10) return;
      var targetYaw = Math.atan2(-(nearest.x - player.x), -(nearest.z - player.z));
      var diff = normalizeAngle(targetYaw - player.yaw);
      if (Math.abs(diff) < 1.35) {
        player.yaw = normalizeAngle(player.yaw + diff * Math.min(1, dt * 6.5));
      }
    }

    function step(dt) {
      var t = performance.now() * 0.00022;
      if (state.mode === 'title') {
        camera.position.set(Math.sin(t) * 3.8, 2.15, 6.4);
        camera.lookAt(0, 1.85, -3.6);
        return;
      }
      if (state.mode === 'sanctum') {
        camera.position.set(Math.sin(t * 0.85) * 1.9, 1.78, 4.4);
        camera.lookAt(0, 1.75, -3.8);
        return;
      }
      if (state.mode !== 'playing') return;

      state.time += dt;
      if (state.evadeCd > 0) {
        state.evadeCd = Math.max(0, state.evadeCd - dt);
        if (state.evadeCd === 0) state.evadeReady = true;
      }
      if (state.attackCd > 0) state.attackCd = Math.max(0, state.attackCd - dt);
      if (player.invuln > 0) player.invuln = Math.max(0, player.invuln - dt);
      if (player.hurtFlash > 0) player.hurtFlash = Math.max(0, player.hurtFlash - dt);
      if (player.shake > 0) player.shake = Math.max(0, player.shake - dt * 1.4);
      if (state.comboTimer > 0) {
        state.comboTimer -= dt;
        if (state.comboTimer <= 0) state.multiplier = 1;
      }

      var dx = 0;
      var dz = 0;
      if (player.evadeTimer > 0) {
        player.evadeTimer = Math.max(0, player.evadeTimer - dt);
        dx = player.evadeDx * EVADE_SPEED * dt;
        dz = player.evadeDz * EVADE_SPEED * dt;
      } else {
        var intent = getMoveIntent();
        var fwdX = -Math.sin(player.yaw);
        var fwdZ = -Math.cos(player.yaw);
        var rightX = Math.cos(player.yaw);
        var rightZ = -Math.sin(player.yaw);
        dx = (fwdX * intent[1] + rightX * intent[0]) * PLAYER_SPEED * dt;
        dz = (fwdZ * intent[1] + rightZ * intent[0]) * PLAYER_SPEED * dt;
        if (Math.hypot(intent[0], intent[1]) > 0.1) player.bobTime += dt;
      }
      var resolved = resolveCircleCollision(player.x + dx, player.z + dz, PLAYER_RADIUS);
      player.x = resolved[0];
      player.z = resolved[1];

      updateAutoAim(dt);

      if (player.swingTimer > 0) {
        player.swingTimer = Math.max(0, player.swingTimer - dt);
        var p = 1 - player.swingTimer / 0.24;
        var arc = Math.sin(p * Math.PI);
        bladeMat.emissive.setHex(arc > 0.35 ? 0xbd6e2c : 0x6e3b1e);
        weaponPivot.position.set(0.56 - arc * 0.72, -0.5 + arc * 0.24, -0.78 - arc * 0.34);
        weaponPivot.rotation.set(-0.58 - arc * 0.7, 0.34 + arc * 1.25, 0.26 + arc * 0.92);
      } else {
        bladeMat.emissive.setHex(0x6e3b1e);
        weaponPivot.position.set(0.56, -0.56, -0.78);
        weaponPivot.rotation.set(-0.58, 0.34, 0.26);
      }

      var now = performance.now() * 0.001;
      for (var i = 0; i < enemies.length; i++) {
        var e = enemies[i];
        var toPx = player.x - e.x;
        var toPz = player.z - e.z;
        var dist = Math.hypot(toPx, toPz);

        // Refresh navmesh waypoint around pillars and altar
        e.navTimer -= dt;
        if (e.navTimer <= 0) {
          e.navTimer = 0.22;
          var wp = nav.nextWaypoint(e.x, e.z, player.x, player.z);
          e.navX = wp[0];
          e.navZ = wp[1];
        }
        var wx = dist < 3.0 ? toPx : (e.navX - e.x);
        var wz = dist < 3.0 ? toPz : (e.navZ - e.z);
        var wlen = Math.hypot(wx, wz);
        var nx = wlen > 0.001 ? wx / wlen : 0;
        var nz = wlen > 0.001 ? wz / wlen : 1;

        if (e.attackCd > 0) e.attackCd -= dt;

        var sepX = 0;
        var sepZ = 0;
        for (var j = 0; j < enemies.length; j++) {
          if (i === j) continue;
          var o = enemies[j];
          var ox = e.x - o.x;
          var oz = e.z - o.z;
          var od = Math.hypot(ox, oz);
          var minSep = e.radius + o.radius + 0.35;
          if (od < minSep && od > 0.001) {
            var push = (minSep - od) * 3.5;
            sepX += (ox / od) * push;
            sepZ += (oz / od) * push;
          }
        }

        if (e.windup > 0) {
          e.windup -= dt;
          e.bodyMat.emissive.setHex(0xb84c20);
          if (e.windup <= 0) {
            if (dist <= e.reach + PLAYER_RADIUS + 0.4 && player.invuln <= 0) {
              state.hp = Math.max(0, state.hp - e.damage);
              player.invuln = 0.65;
              player.hurtFlash = 0.28;
              player.shake = 0.22;
              audio.hurt();
              if (state.hp <= 0) {
                state.mode = 'gameover';
                onFeedback('You fell in the crypt');
                emitState();
              }
            }
            e.attackCd = e.isBoss ? 1.35 : 1.15;
          }
        } else {
          if (dist <= e.reach && e.attackCd <= 0) {
            e.windup = e.isBoss ? 0.5 : 0.36;
          } else {
            e.x += (nx * e.speed + sepX + e.vx) * dt;
            e.z += (nz * e.speed + sepZ + e.vz) * dt;
          }
          if (e.flash > 0) {
            e.flash -= dt;
            e.bodyMat.emissive.setHex(0xffc966);
          } else {
            e.bodyMat.emissive.setHex(0x120d0c);
          }
        }

        var damp = Math.exp(-6.5 * dt);
        e.vx *= damp;
        e.vz *= damp;
        var er = resolveCircleCollision(e.x, e.z, e.radius);
        e.x = er[0];
        e.z = er[1];

        e.group.position.set(e.x, Math.sin(now * 3.2 + e.bobOffset) * 0.06, e.z);
        e.group.rotation.y = Math.atan2(toPx, toPz);
        if (e.halo) e.halo.rotation.z += dt * 1.1;
        if (e.ring) e.ring.material.opacity = e.windup > 0 ? 0.85 : (e.isBoss ? 0.42 : 0.28);
      }

      for (var k = fxList.length - 1; k >= 0; k--) {
        var f = fxList[k];
        f.life -= dt;
        if (f.life <= 0) {
          fxGroup.remove(f.mesh);
          fxList.splice(k, 1);
          continue;
        }
        f.vy -= 9.5 * dt;
        f.mesh.position.x += f.vx * dt;
        f.mesh.position.y = Math.max(0.08, f.mesh.position.y + f.vy * dt);
        f.mesh.position.z += f.vz * dt;
        f.mesh.rotation.x += dt * 5;
        f.mesh.rotation.y += dt * 4;
        var s = Math.max(0.01, f.life / f.maxLife);
        f.mesh.scale.set(s, s, s);
      }

      applyCamera();
    }

    function emitState() {
      state.pleriaFilter = pleriaFilterOn;
      state.loreOpen = loreState.open;
      state.qualityLevel = enginePlayer?.quality || state.qualityLevel;
      syncBossAndCount();
      onState({
        mode: state.mode,
        sceneId: state.sceneId,
        mood: state.mood,
        endless: state.endless,
        autoAim: state.autoAim,
        hp: Math.ceil(state.hp),
        maxHp: state.maxHp,
        time: state.time,
        wave: state.wave,
        slain: state.slain,
        multiplier: state.multiplier,
        peakMultiplier: state.peakMultiplier,
        enemiesAlive: state.enemiesAlive,
        bossHp: state.bossHp,
        bossMaxHp: state.bossMaxHp,
        evadeCd: state.evadeCd,
        evadeCooldown: EVADE_COOLDOWN,
        evadeReady: state.evadeReady,
        hurtFlash: player.hurtFlash,
        pleriaFilter: pleriaFilterOn,
        retroLook: state.retroLook,
        qualityMode: state.qualityMode,
        qualityLevel: state.qualityLevel,
        audioRays: state.audioRays,
        muted: state.muted,
        loreOpen: loreState.open,
        fps: state.fps,
        frameMs: state.frameMs,
      });
    }

    function loop(ts) {
      rafId = requestAnimationFrame(loop);
      if (!lastTs) lastTs = ts;
      var rawDt = Math.max(0.001, (ts - lastTs) / 1000);
      var dt = Math.min(0.05, rawDt);
      lastTs = ts;

      fpsAccumTime += rawDt;
      fpsAccumFrames += 1;
      if (fpsAccumTime >= 0.4) {
        state.fps = Math.round(fpsAccumFrames / fpsAccumTime);
        state.frameMs = Number(((fpsAccumTime / fpsAccumFrames) * 1000).toFixed(1));
        fpsAccumTime = 0;
        fpsAccumFrames = 0;
      }

      step(dt);
      viewport.requestRender?.();
      emitAccum += dt;
      if (emitAccum >= 0.08) {
        emitAccum = 0;
        emitState();
      }
    }

    applyCamera();
    if (enginePlayer?.setRetroLook && enginePlayer.retroLook !== false) {
      try { enginePlayer.setRetroLook(false); } catch (err) {}
    }
    emitState();
    rafId = requestAnimationFrame(loop);

    return {
      start: start,
      restart: function () { start(state.endless); },
      startEndless: function () { start(true); },
      setPaused: setPaused,
      togglePause: togglePause,
      setEndless: setEndless,
      setAutoAim: setAutoAim,
      setPleriaFilter: setPleriaFilter,
      setRetroLook: setRetroLook,
      setQuality: setQuality,
      setAudioRays: setAudioRays,
      setMuted: setMuted,
      setMood: setMood,
      loadScene: loadScene,
      openLore: openLore,
      chooseLore: chooseLore,
      closeLore: closeLore,
      getSystemStatus: getSystemStatus,
      getPerfStats: getPerfStats,
      getMeshAudit: function () {
        var firstEnemy = enemies[0] ? enemies[0].group : null;
        var eBody = firstEnemy ? firstEnemy.getObjectByName('enemy_body') : null;
        var eHead = firstEnemy ? firstEnemy.getObjectByName('enemy_head') : null;
        return {
          tplCube: tplCube?.type || null,
          tplCyl: tplCyl?.type || null,
          tplSphere: tplSphere?.type || null,
          tplTorus: tplTorus?.type || null,
          swordBlade: bladeMesh.geometry?.type || null,
          swordGuard: guardMesh.geometry?.type || null,
          enemyBody: eBody?.geometry?.type || null,
          enemyHead: eHead?.geometry?.type || null,
          enemyCount: enemies.length,
        };
      },
      setKey: setKey,
      setTouchMove: setTouchMove,
      lookBy: lookBy,
      attack: attack,
      evade: evade,
      getState: function () { return Object.assign({}, state); },
      dispose: function () { if (rafId) cancelAnimationFrame(rafId); },
    };
  }

  global.PleriaCrawlerGame = { createGame: createGame };
})(typeof self !== 'undefined' ? self : this);