// Core game loop for Pleria Crawler.
// Drives Mini Engine's live Three.js viewport directly for responsive 60fps play on desktop & iPhone.
// Cleanly separated from HUD/DOM presentation (js/ui.js).
(function (global) {
  'use strict';

  var TWO_PI = Math.PI * 2;
  var EYE_Y = 1.65;
  var PLAYER_RADIUS = 0.55;
  var PLAYER_SPEED = 5.4;
  var EVADE_SPEED = 13.5;
  var EVADE_TIME = 0.2;
  var EVADE_COOLDOWN = 1.6;
  var ATTACK_COOLDOWN = 0.34;
  var ATTACK_RANGE = 3.25;
  var ATTACK_ARC = 1.05; // radians half-angle (~60 deg each side)
  var COMBO_DECAY = 4.2;

  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
  function normalizeAngle(a) {
    while (a > Math.PI) a -= TWO_PI;
    while (a < -Math.PI) a += TWO_PI;
    return a;
  }

  // Tiny zero-asset Web Audio synth for hits, evades, enemy strikes, and wave chimes.
  function createAudio() {
    var ctx = null;
    function ensure() {
      if (ctx) {
        if (ctx.state === 'suspended') ctx.resume().catch(function () {});
        return ctx;
      }
      var AC = global.AudioContext || global.webkitAudioContext;
      if (!AC) return null;
      try { ctx = new AC(); } catch (e) { return null; }
      return ctx;
    }
    function tone(freq, endFreq, dur, gainVal, type) {
      var c = ensure();
      if (!c) return;
      var now = c.currentTime;
      var osc = c.createOscillator();
      var g = c.createGain();
      osc.type = type || 'triangle';
      osc.frequency.setValueAtTime(freq, now);
      if (endFreq && endFreq !== freq) osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + dur);
      g.gain.setValueAtTime(gainVal, now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      osc.connect(g);
      g.connect(c.destination);
      osc.start(now);
      osc.stop(now + dur + 0.02);
    }
    return {
      unlock: ensure,
      swing: function () { tone(280, 110, 0.11, 0.09, 'sawtooth'); },
      hit: function () { tone(190, 68, 0.13, 0.14, 'square'); },
      kill: function () { tone(360, 540, 0.18, 0.11, 'triangle'); },
      evade: function () { tone(420, 170, 0.14, 0.08, 'sine'); },
      hurt: function () { tone(120, 48, 0.22, 0.16, 'sawtooth'); },
      wave: function () {
        tone(330, 330, 0.2, 0.08, 'triangle');
        setTimeout(function () { tone(495, 495, 0.28, 0.08, 'triangle'); }, 110);
      },
      win: function () {
        tone(330, 330, 0.25, 0.09, 'triangle');
        setTimeout(function () { tone(440, 440, 0.25, 0.09, 'triangle'); }, 120);
        setTimeout(function () { tone(660, 660, 0.4, 0.1, 'triangle'); }, 240);
      },
    };
  }

  function createGame(options) {
    var onState = options.onState || function () {};
    var onFeedback = options.onFeedback || function () {};
    var layout = global.CRYPT_LAYOUT;
    var THREE = global.__miniEngineThree;
    var viewport = options.viewport;
    var scene = viewport.scene;
    var camera = viewport.camera;
    var audio = createAudio();

    // Ensure the camera uses FPS rotation order.
    camera.rotation.order = 'YXZ';

    // Dynamic containers in the Mini Engine scene
    var enemyGroup = new THREE.Group();
    enemyGroup.name = 'pleria_enemies';
    scene.add(enemyGroup);

    var fxGroup = new THREE.Group();
    fxGroup.name = 'pleria_fx';
    scene.add(fxGroup);

    function getTplGeo(name) {
      var obj = scene.getObjectByName(name);
      if (obj) {
        obj.visible = false;
        if (obj.geometry) return obj.geometry;
      }
      return new THREE.PlaneGeometry(1, 1);
    }

    var tplCube = getTplGeo('__tpl_cube');
    var tplCyl = getTplGeo('__tpl_cyl');
    var tplSphere = getTplGeo('__tpl_sphere');
    var tplTorus = getTplGeo('__tpl_torus');

    // First-person mosaic sword/glaive viewmodel attached to camera
    var weaponPivot = new THREE.Group();
    var bladeMat = new THREE.MeshStandardMaterial({ color: '#e6b888', roughness: 0.28, metalness: 0.72, emissive: '#5e321a' });
    var hiltMat = new THREE.MeshStandardMaterial({ color: '#5b4b42', roughness: 0.6, metalness: 0.4 });
    var bladeMesh = new THREE.Mesh(tplCube, bladeMat);
    bladeMesh.scale.set(0.06, 0.76, 0.11);
    bladeMesh.position.set(0, 0.34, 0);
    var guardMesh = new THREE.Mesh(tplCube, hiltMat);
    guardMesh.scale.set(0.24, 0.05, 0.12);
    guardMesh.position.set(0, -0.02, 0);
    var gemMesh = new THREE.Mesh(tplSphere, new THREE.MeshStandardMaterial({ color: '#f5c070', emissive: '#d97a30', roughness: 0.2 }));
    gemMesh.scale.set(0.055, 0.055, 0.055);
    gemMesh.position.set(0, 0.04, 0.05);
    weaponPivot.add(bladeMesh, guardMesh, gemMesh);
    weaponPivot.position.set(0.56, -0.58, -0.78);
    weaponPivot.rotation.set(-0.62, 0.35, 0.28);
    camera.add(weaponPivot);
    if (!camera.parent) scene.add(camera);

    // Find the central altar relic so we can slowly rotate it
    var altarRelic = scene.getObjectByName('Altar relic') || null;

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
                scene: { settings: { look: { pleria: cfg }, quality: 'medium' } },
                quality: 'medium',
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

    // Shared enemy geometries cloned from Mini Engine's own primitives (zero extra deps)
    var bodyGeo = tplCube;
    var headGeo = tplSphere;
    var visorGeo = tplCube;
    var shardGeo = tplCube;
    var bossBodyGeo = tplCyl;
    var bossHaloGeo = tplTorus;
    var ringGeo = new THREE.PlaneGeometry(1.9, 1.9);
    ringGeo.rotateX(-Math.PI / 2);

    var state = {
      mode: 'title', // 'title' | 'playing' | 'paused' | 'win' | 'gameover'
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
      moveX: 0, // touch pad [-1, 1]
      moveY: 0, // touch pad [-1, 1] (up = +1)
    };

    var enemies = [];
    var fxList = [];
    var rafId = null;
    var lastTs = 0;
    var emitAccum = 0;

    function resolveCircleCollision(x, z, radius) {
      var lim = layout.arenaHalf - radius;
      x = clamp(x, -lim, lim);
      z = clamp(z, -lim, lim);

      // Central altar
      var ax = x;
      var az = z;
      var ad = Math.hypot(ax, az);
      var aMin = layout.altarRadius + radius;
      if (ad < aMin && ad > 0.0001) {
        x = (ax / ad) * aMin;
        z = (az / ad) * aMin;
      }

      // Pillars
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
        bBody.scale.set(2.1, 2.55, 2.1);
        bBody.position.y = 1.28;
        var bHead = new THREE.Mesh(headGeo, accentMat);
        bHead.scale.set(0.62, 0.62, 0.62);
        bHead.position.y = 2.95;
        var bEye = new THREE.Mesh(visorGeo, eyeMat);
        bEye.scale.set(0.78, 0.18, 0.22);
        bEye.position.set(0, 2.95, 0.54);
        var halo = new THREE.Mesh(bossHaloGeo, accentMat);
        halo.scale.set(3.4, 3.4, 1.4);
        halo.position.set(0, 2.55, -0.35);
        var ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: '#d98a4e', side: THREE.DoubleSide, transparent: true, opacity: 0.35 }));
        ring.position.y = 0.05;
        ring.scale.set(1.5, 1.5, 1.5);
        group.add(bBody, bHead, bEye, halo, ring);
        return { group: group, bodyMat: bodyMat, halo: halo, ring: ring, baseColor: baseColor };
      }

      var body = new THREE.Mesh(bodyGeo, bodyMat);
      body.scale.set(0.95, 1.55, 0.72);
      body.position.y = 0.92;
      var head = new THREE.Mesh(headGeo, accentMat);
      head.scale.set(0.42, 0.42, 0.42);
      head.position.y = 2.02;
      var eye = new THREE.Mesh(visorGeo, eyeMat);
      eye.scale.set(0.56, 0.12, 0.16);
      eye.position.set(0, 2.02, 0.36);
      var shL = new THREE.Mesh(shardGeo, accentMat);
      shL.scale.set(0.26, 0.7, 0.26);
      shL.position.set(-0.72, 1.45, 0);
      shL.rotation.z = 0.25;
      var shR = new THREE.Mesh(shardGeo, accentMat);
      shR.scale.set(0.26, 0.7, 0.26);
      shR.position.set(0.72, 1.45, 0);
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
      });
    }

    function spawnWave(waveNum) {
      state.wave = waveNum;
      var scale = 1 + Math.max(0, waveNum - 2) * 0.18;
      if (waveNum === 1) {
        spawnEnemy('sentinel', -5.6, -2.5, 1);
        spawnEnemy('sentinel', 5.6, -2.5, 1);
        spawnEnemy('sentinel', -3.2, -6.2, 1);
        spawnEnemy('sentinel', 3.2, -6.2, 1);
        onFeedback('Wave 1 · Mosaic Sentinels');
      } else if (waveNum === 2) {
        spawnEnemy('boss', 0, -5.8, 1);
        spawnEnemy('sentinel', -5.8, -1.8, 1);
        spawnEnemy('sentinel', 5.8, -1.8, 1);
        onFeedback('Wave 2 · Rose-Window Warden');
      } else {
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
      applyCamera();
      spawnWave(1);
    }

    function start(endless) {
      audio.unlock();
      resetRun(endless);
      state.mode = 'playing';
      emitState();
    }

    function setPaused(paused) {
      if (state.mode !== 'playing' && state.mode !== 'paused') return;
      state.mode = paused ? 'paused' : 'playing';
      if (!paused) lastTs = performance.now();
      emitState();
    }

    function togglePause() {
      if (state.mode === 'playing') setPaused(true);
      else if (state.mode === 'paused') setPaused(false);
    }

    function setEndless(v) {
      state.endless = Boolean(v);
      emitState();
    }

    function setAutoAim(v) {
      state.autoAim = Boolean(v);
      emitState();
    }

    function setKey(code, down) {
      input.keys[code] = down;
    }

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
        var dmg = 26;
        e.hp -= dmg;
        e.flash = 0.14;
        var nx = dist > 0.001 ? ex / dist : fwdX;
        var nz = dist > 0.001 ? ez / dist : fwdZ;
        var kb = e.isBoss ? 2.2 : 4.8;
        e.vx += nx * kb;
        e.vz += nz * kb;
        spawnBurst(e.x, e.isBoss ? 1.8 : 1.25, e.z, '#f5c97b', e.isBoss ? 7 : 4);

        if (e.hp <= 0) {
          killedCount++;
          spawnBurst(e.x, 1.35, e.z, e.isBoss ? '#e69468' : '#c9876e', e.isBoss ? 14 : 8);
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
        player.shake = Math.max(player.shake, 0.16);
      } else if (hitCount > 0) {
        audio.hit();
        player.shake = Math.max(player.shake, 0.09);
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
      // Gentle living crypt motion even on title screen
      if (altarRelic) {
        altarRelic.rotation.y += dt * 0.55;
        altarRelic.rotation.x += dt * 0.22;
      }

      if (state.mode === 'title') {
        var t = performance.now() * 0.00022;
        camera.position.set(Math.sin(t) * 3.8, 2.15, 6.4);
        camera.lookAt(0, 1.85, -3.6);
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

      // Player movement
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

      // Weapon swing animation
      if (player.swingTimer > 0) {
        player.swingTimer = Math.max(0, player.swingTimer - dt);
        var p = 1 - player.swingTimer / 0.24;
        var arc = Math.sin(p * Math.PI);
        weaponPivot.position.set(0.56 - arc * 0.62, -0.52 + arc * 0.22, -0.78 - arc * 0.3);
        weaponPivot.rotation.set(-0.62 - arc * 0.65, 0.35 + arc * 1.15, 0.28 + arc * 0.85);
      } else {
        weaponPivot.position.set(0.56, -0.58, -0.78);
        weaponPivot.rotation.set(-0.62, 0.35, 0.28);
      }

      // Enemies update
      var now = performance.now() * 0.001;
      for (var i = 0; i < enemies.length; i++) {
        var e = enemies[i];
        var toPx = player.x - e.x;
        var toPz = player.z - e.z;
        var dist = Math.hypot(toPx, toPz);
        var nx = dist > 0.001 ? toPx / dist : 0;
        var nz = dist > 0.001 ? toPz / dist : 1;

        if (e.attackCd > 0) e.attackCd -= dt;

        // Soft separation from other enemies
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

        // Approach or wind up strike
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
            e.bodyMat.emissive.setHex(0xd99a4a);
          } else {
            e.bodyMat.emissive.setHex(0x120d0c);
          }
        }

        e.vx *= Math.max(0, 1 - dt * 6);
        e.vz *= Math.max(0, 1 - dt * 6);
        var er = resolveCircleCollision(e.x, e.z, e.radius);
        e.x = er[0];
        e.z = er[1];

        e.group.position.set(e.x, Math.sin(now * 3.2 + e.bobOffset) * 0.06, e.z);
        e.group.rotation.y = Math.atan2(toPx, toPz);
        if (e.halo) e.halo.rotation.z += dt * 1.1;
        if (e.ring) e.ring.material.opacity = e.windup > 0 ? 0.85 : (e.isBoss ? 0.42 : 0.28);
      }

      // FX particles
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
      syncBossAndCount();
      onState({
        mode: state.mode,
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
      });
    }

    function loop(ts) {
      rafId = requestAnimationFrame(loop);
      if (!lastTs) lastTs = ts;
      var dt = Math.min(0.05, Math.max(0.001, (ts - lastTs) / 1000));
      lastTs = ts;
      step(dt);
      viewport.requestRender?.();
      emitAccum += dt;
      if (emitAccum >= 0.08) {
        emitAccum = 0;
        emitState();
      }
    }

    applyCamera();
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
