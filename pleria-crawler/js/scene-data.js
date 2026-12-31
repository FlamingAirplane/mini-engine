// Mini Engine multi-scene JSON for Pleria Crawler.
// Exports window.CRYPT_SCENE (#mini-engine-scene), window.SANCTUM_SCENE,
// window.CRAWLER_SCENES (#mini-engine-scenes), and window.CRYPT_LAYOUT.
// Uses only local Pleria-baked PNG textures and CC0 assets in assets/ (zero external URLs).
(function (global) {
  'use strict';

  var ARENA_HALF = 9; // 18m x 18m crypt chamber
  var WALL_H = 5.4;
  var PILLAR_R = 0.72;
  var PILLAR_POS = [
    [-4.8, -4.4],
    [4.8, -4.4],
    [-4.8, 4.4],
    [4.8, 4.4],
  ];

  // Shared real class scripts extending Script (Mini Engine runtime/scripting/compile.js).
  var RUNE_SCREEN_CONTROLLER_CODE = [
    'class RuneScreenController extends Script {',
    '  lastMood = "crypt_calm";',
    '',
    '  onStart() {',
    '    this.screen.draw((ctx, time) => {',
    '      ctx.fillStyle = "#161922";',
    '      ctx.fillRect(0, 0, 320, 180);',
    '      ctx.strokeStyle = "#c99242";',
    '      ctx.lineWidth = 4;',
    '      ctx.strokeRect(8, 8, 304, 164);',
    '      ctx.fillStyle = "#ede7dc";',
    '      ctx.font = "bold 20px Georgia, serif";',
    '      ctx.textAlign = "center";',
    '      ctx.fillText("CRYPT RUNE", 160, 56);',
    '      ctx.fillStyle = "#e6b274";',
    '      ctx.font = "15px system-ui, sans-serif";',
    '      const glow = Math.round(60 + Math.sin(time * 2.2) * 35);',
    '      ctx.fillText("SEAL: " + glow + "%", 160, 100);',
    '      ctx.fillStyle = "#9ab0c9";',
    '      ctx.font = "13px system-ui, sans-serif";',
    '      ctx.fillText("MOOD: " + this.lastMood, 160, 134);',
    '    });',
    '  }',
    '',
    '  onMood(id) {',
    '    this.lastMood = String(id || "crypt_calm");',
    '  }',
    '}',
  ].join('\n');

  var ALTAR_CONTROLLER_CODE = [
    'class AltarController extends Script {',
    '  pulse = 0;',
    '  blessingCount = 0;',
    '  lastMood = "crypt_calm";',
    '',
    '  onUpdate(dt) {',
    '    this.pulse += dt;',
    '    this.entity.rotation.y += dt * 0.7;',
    '  }',
    '',
    '  onTriggerEnter(other) {',
    '    this.blessingCount += 1;',
    '    game.announce("Altar blessing resonated (" + this.blessingCount + ")");',
    '  }',
    '',
    '  onMood(id) {',
    '    this.lastMood = String(id || "crypt_calm");',
    '  }',
    '}',
  ].join('\n');

  var SANCTUM_CONTROLLER_CODE = [
    'class SanctumController extends Script {',
    '  angle = 0;',
    '',
    '  onStart() {',
    '    game.announce("Entered the Rose Sanctum");',
    '  }',
    '',
    '  onUpdate(dt) {',
    '    this.angle += dt * 0.35;',
    '    this.entity.rotation.y = this.angle;',
    '  }',
    '',
    '  onClick() {',
    '    game.openPanel("sanctum_lore");',
    '  }',
    '}',
  ].join('\n');

  var SHARED_ASSETS = {
    textures: {
      crypt_floor: { uri: 'assets/crypt-floor.png', name: 'Crypt floor mosaic' },
      crypt_wall: { uri: 'assets/crypt-wall.png', name: 'Crypt wall mosaic' },
      crypt_pillar: { uri: 'assets/crypt-pillar.png', name: 'Crypt pillar mosaic' },
      rose_window: { uri: 'assets/rose-window.png', name: 'Stained-glass rose window' },
      altar_top: { uri: 'assets/altar-top.png', name: 'Altar medallion mosaic' },
    },
    models: {
      relic_cube: { uri: 'assets/models/AnimatedMorphCube.glb', name: 'Animated Altar Relic' },
      warden_char: { uri: 'assets/models/blocky-character.glb', name: 'Blocky Warden' },
      sanctum_chair: { uri: 'assets/models/chair.glb', name: 'Sanctum Chair' },
    },
    audio: {
      click: { uri: 'assets/sounds/click.wav', name: 'UI click' },
      hit: { uri: 'assets/sounds/hit.wav', name: 'Strike hit' },
      jump: { uri: 'assets/sounds/jump.wav', name: 'Evade whoosh' },
      coin: { uri: 'assets/sounds/coin.wav', name: 'Altar chime coin' },
      chime: { uri: 'assets/sounds/chime.wav', name: 'Sanctum bell chime' },
    },
    environments: {
      night_env: {
        uri: 'assets/environments/night/sky.webp',
        light: 'assets/environments/night/light.hdr',
        sky: '#0c0e13',
        name: 'Crypt Night',
        credit: 'CC0 1.0',
      },
    },
  };

  var SHARED_MOODS = {
    crypt_calm: {
      label: 'Crypt Calm',
      settings: {
        sky: { color: '#0c0e13' },
        ambient: { color: '#8f96a8', intensity: 1.05 },
        fog: { color: '#0e1016', density: 0.024 },
        environment: { asset: 'night_env', show: true, light: 0.45 },
        look: { tone: 'film', vignette: 0.25, bloom: 0.2, bloomFrom: 0.85 },
      },
      entities: {
        rose_glow: { light: { color: '#f2b274', intensity: 28 } },
        altar_light: { light: { color: '#f5c67e', intensity: 20 } },
      },
    },
    boss_warden: {
      label: 'Warden Awakens',
      settings: {
        sky: { color: '#180c0d' },
        ambient: { color: '#a87872', intensity: 0.92 },
        fog: { color: '#1a0c0e', density: 0.032 },
        environment: { asset: 'night_env', show: true, light: 0.35 },
        look: { tone: 'film', vignette: 0.36, bloom: 0.32, bloomFrom: 0.72 },
      },
      entities: {
        rose_glow: { light: { color: '#ff6f4c', intensity: 36 } },
        altar_light: { light: { color: '#ff9654', intensity: 26 } },
      },
    },
    sanctum_gold: {
      label: 'Sanctum Gold',
      settings: {
        sky: { color: '#1c1812' },
        ambient: { color: '#ebd5ae', intensity: 1.25 },
        fog: { color: '#1f1a12', density: 0.015 },
        environment: { asset: 'night_env', show: true, light: 0.65 },
        look: { tone: 'film', vignette: 0.16, bloom: 0.28, bloomFrom: 0.78 },
      },
      entities: {
        rose_glow: { light: { color: '#ffd98a', intensity: 34 } },
        altar_light: { light: { color: '#ffe5a3', intensity: 24 } },
      },
    },
  };

  var cryptEntities = [
    // Cool moonlight directional key from high front-left
    {
      id: 'moon_key',
      name: 'Moon key',
      transform: { position: [-6, 10, 7], rotation: [42, -28, 0] },
      components: { light: { type: 'directional', color: '#9ab0c9', intensity: 1.05 } },
    },
    // Warm rose-window altar glow
    {
      id: 'rose_glow',
      name: 'Rose glow',
      transform: { position: [0, 3.6, -6.5] },
      components: { light: { type: 'point', color: '#f2b274', intensity: 28, distance: 22, decay: 1.35 } },
    },
    // Central altar brazier warm light
    {
      id: 'altar_light',
      name: 'Altar light',
      transform: { position: [0, 2.5, 0] },
      components: { light: { type: 'point', color: '#f5c67e', intensity: 20, distance: 16, decay: 1.45 } },
    },
    // Corner torches with real GPU fire particles
    {
      id: 'torch_sw',
      name: 'Torch SW',
      transform: { position: [-6.8, 2.3, 6.2] },
      components: {
        light: { type: 'point', color: '#d97a4a', intensity: 8, distance: 12, decay: 2 },
        particles: { effect: 'fire', amount: 0.75, size: 0.9, speed: 1.05 },
      },
    },
    {
      id: 'torch_se',
      name: 'Torch SE',
      transform: { position: [6.8, 2.3, 6.2] },
      components: {
        light: { type: 'point', color: '#d97a4a', intensity: 8, distance: 12, decay: 2 },
        particles: { effect: 'fire', amount: 0.75, size: 0.9, speed: 1.05 },
      },
    },
    // Altar brazier fire + ambient crypt dust
    {
      id: 'altar_fire',
      name: 'Altar flame',
      transform: { position: [0, 0.85, 0] },
      components: {
        particles: { effect: 'fire', amount: 0.65, size: 0.72, speed: 0.95 },
      },
    },
    {
      id: 'crypt_dust',
      name: 'Crypt dust',
      transform: { position: [0, 2.2, 0], scale: [6, 2.2, 6] },
      components: {
        particles: { effect: 'dust', amount: 0.85, size: 1.15, speed: 0.65 },
      },
    },
    // On-demand combat burst emitter
    {
      id: 'fx_sparks',
      name: 'Combat sparks',
      transform: { position: [0, 1.5, 0] },
      components: {
        particles: { effect: 'sparks', amount: 0.9, size: 1.1, speed: 1.25 },
      },
    },

    // Dark-crypt Pleria mosaic floor (stone acoustic + static physics collider)
    {
      id: 'floor',
      name: 'Crypt floor',
      transform: { position: [0, -0.1, 0], scale: [18.4, 0.2, 18.4] },
      components: {
        mesh: { primitive: 'cube' },
        material: { color: '#7d8088', texture: 'crypt_floor', roughness: 0.78, metalness: 0.08, acoustic: 'stone' },
        collider: { shape: 'box' },
        rigidbody: { type: 'static' },
      },
    },
    // Dark vaulted ceiling slab
    {
      id: 'ceiling',
      name: 'Crypt ceiling',
      transform: { position: [0, WALL_H + 0.1, 0], scale: [18.8, 0.25, 18.8] },
      components: {
        mesh: { primitive: 'cube' },
        material: { color: '#1b1d24', roughness: 0.92, metalness: 0.02, acoustic: 'stone' },
        collider: { shape: 'box' },
        rigidbody: { type: 'static' },
      },
    },

    // Perimeter crypt walls (auto-occluders + stone acoustics + static physics colliders)
    {
      id: 'wall_north',
      name: 'North wall',
      transform: { position: [0, WALL_H / 2, -ARENA_HALF], scale: [18.8, WALL_H, 0.5] },
      components: {
        mesh: { primitive: 'cube' },
        material: { color: '#8a8580', texture: 'crypt_wall', roughness: 0.82, metalness: 0.05, acoustic: 'stone' },
        collider: { shape: 'box' },
        rigidbody: { type: 'static' },
      },
    },
    {
      id: 'wall_south',
      name: 'South wall',
      transform: { position: [0, WALL_H / 2, ARENA_HALF], scale: [18.8, WALL_H, 0.5] },
      components: {
        mesh: { primitive: 'cube' },
        material: { color: '#7c7874', texture: 'crypt_wall', roughness: 0.84, metalness: 0.05, acoustic: 'stone' },
        collider: { shape: 'box' },
        rigidbody: { type: 'static' },
      },
    },
    {
      id: 'wall_west',
      name: 'West wall',
      transform: { position: [-ARENA_HALF, WALL_H / 2, 0], scale: [0.5, WALL_H, 18.2] },
      components: {
        mesh: { primitive: 'cube' },
        material: { color: '#807c78', texture: 'crypt_wall', roughness: 0.84, metalness: 0.05, acoustic: 'stone' },
        collider: { shape: 'box' },
        rigidbody: { type: 'static' },
      },
    },
    {
      id: 'wall_east',
      name: 'East wall',
      transform: { position: [ARENA_HALF, WALL_H / 2, 0], scale: [0.5, WALL_H, 18.2] },
      components: {
        mesh: { primitive: 'cube' },
        material: { color: '#807c78', texture: 'crypt_wall', roughness: 0.84, metalness: 0.05, acoustic: 'stone' },
        collider: { shape: 'box' },
        rigidbody: { type: 'static' },
      },
    },

    // Glowing stained-glass Rose Window backdrop on north wall
    {
      id: 'rose_window',
      name: 'Rose window',
      transform: { position: [0, 3.05, -ARENA_HALF + 0.32], scale: [4.4, 4.4, 0.14] },
      components: {
        mesh: { primitive: 'cube' },
        material: { color: '#f2e4d8', texture: 'rose_window', roughness: 0.32, metalness: 0.1, emissive: '#6e3f28' },
      },
    },
    {
      id: 'rose_frame',
      name: 'Rose frame',
      transform: { position: [0, 3.05, -ARENA_HALF + 0.28], scale: [4.9, 4.9, 0.6] },
      components: {
        mesh: { primitive: 'torus' },
        material: { color: '#7b5c49', roughness: 0.62, metalness: 0.28 },
      },
    },

    // In-world live canvas rune screen mounted on north wall beside the rose window
    {
      id: 'rune_screen',
      name: 'Rune screen tablet',
      transform: { position: [4.2, 2.35, -ARENA_HALF + 0.42], scale: [2.4, 1.4, 0.16] },
      components: {
        mesh: { primitive: 'cube' },
        material: { color: '#242730', roughness: 0.45, metalness: 0.3 },
        screen: { show: 'canvas', size: [320, 180], rate: 8, glow: 0.9, face: 'front' },
        script: { src: 'rune_screen_controller' },
      },
    },

    // Crypt Lore inscription panel entity (mini-engine.ui side panel)
    {
      id: 'lore_tablet',
      name: 'Crypt inscription',
      transform: { position: [-4.2, 1.9, -ARENA_HALF + 0.42], scale: [1.5, 1.9, 0.18] },
      components: {
        mesh: { primitive: 'cube' },
        material: { color: '#b7ae9f', texture: 'altar_top', roughness: 0.55, metalness: 0.14 },
        panel: {
          label: 'Crypt Inscription',
          title: 'The Rose-Window Seal',
          text: 'Four Mosaic Sentinels keep the north arch shut. Break Wave 1, face the Rose-Window Warden, and step into the gold Sanctum beyond.',
          items: [
            { title: 'Altar Blessing', text: 'Approaching the glowing morph relic triggers a soft stone resonance.' },
            { title: 'Ray-Traced Acoustics', text: 'Walls and pillars carry stone reflections for spatial hits and chimes.' },
            { title: 'Sanctum Rest', text: 'Visit the Sanctum from Victory or the Pause tablet to rest beside the chair.' },
          ],
          openOnClick: true,
        },
      },
    },

    // Central raised altar + mosaic medallion top + blessing trigger volume
    {
      id: 'altar_base',
      name: 'Altar base',
      transform: { position: [0, 0.22, 0], scale: [2.8, 0.44, 2.8] },
      components: {
        mesh: { primitive: 'cylinder' },
        material: { color: '#4c4f56', texture: 'crypt_pillar', roughness: 0.72, metalness: 0.12, acoustic: 'stone' },
        collider: { shape: 'cylinder' },
        rigidbody: { type: 'static' },
      },
    },
    {
      id: 'altar_top',
      name: 'Altar top',
      transform: { position: [0, 0.56, 0], scale: [2.1, 0.24, 2.1] },
      components: {
        mesh: { primitive: 'cylinder' },
        material: { color: '#d8c4ae', texture: 'altar_top', roughness: 0.46, metalness: 0.18, emissive: '#3a2214' },
        collider: { shape: 'cylinder' },
        rigidbody: { type: 'static' },
      },
    },
    // Real physics trigger volume (activates mini-engine.physics.js cleanly via needsPhysics)
    {
      id: 'altar_trigger',
      name: 'Altar blessing trigger',
      transform: { position: [0, 1.2, 0], scale: [3.2, 2.2, 3.2] },
      components: {
        collider: { shape: 'box', isTrigger: true },
        rigidbody: { type: 'kinematic' },
        script: { src: 'altar_controller' },
      },
    },
    // Animated Morph Cube Altar Relic (CC0 AnimatedMorphCube.glb + morph clip "Square")
    {
      id: 'altar_relic',
      name: 'Altar relic',
      transform: { position: [0, 1.48, 0], scale: [0.44, 0.44, 0.44], rotation: [0, 45, 0] },
      components: {
        mesh: { model: 'relic_cube' },
        material: { color: '#e6b274', roughness: 0.28, metalness: 0.62, emissive: '#7a451f' },
        animator: { defaultClip: 'Square', autoplay: true, loop: true },
        audio: {
          sound: 'chime',
          volume: 0.18,
          loop: true,
          effects: { reverb: { wet: 0.45, decay: 2.6 }, filter: { type: 'lowpass', frequency: 2400, q: 1.2 } },
        },
      },
    },
    // Animated Guardian Statue near the north arch (CC0 blocky-character.glb)
    {
      id: 'arch_guardian',
      name: 'Arch guardian',
      transform: { position: [0, 0, -6.9], scale: [1.0, 1.0, 1.0], rotation: [0, 0, 0] },
      components: {
        mesh: { model: 'warden_char' },
        animator: { defaultClip: 'idle', autoplay: true, loop: true },
      },
    },

    // Tiny hidden primitive templates cloned by js/game.js for enemies & combat FX
    { id: 'tpl_cube', name: '__tpl_cube', transform: { position: [0, -20, 0], scale: [0.01, 0.01, 0.01] }, components: { mesh: { primitive: 'cube' }, material: { color: '#3a4248' } } },
    { id: 'tpl_cyl', name: '__tpl_cyl', transform: { position: [0, -20, 0], scale: [0.01, 0.01, 0.01] }, components: { mesh: { primitive: 'cylinder' }, material: { color: '#5b3932' } } },
    { id: 'tpl_sphere', name: '__tpl_sphere', transform: { position: [0, -20, 0], scale: [0.01, 0.01, 0.01] }, components: { mesh: { primitive: 'sphere' }, material: { color: '#e6a86a' } } },
    { id: 'tpl_torus', name: '__tpl_torus', transform: { position: [0, -20, 0], scale: [0.01, 0.01, 0.01] }, components: { mesh: { primitive: 'torus' }, material: { color: '#e6a86a' } } },
  ];

  // Four fluted crypt pillars with stone bases, capitals, and static physics colliders
  PILLAR_POS.forEach(function (pos, i) {
    var px = pos[0];
    var pz = pos[1];
    cryptEntities.push(
      {
        id: 'pillar_' + i,
        name: 'Pillar ' + (i + 1),
        transform: { position: [px, WALL_H / 2, pz], scale: [PILLAR_R * 2, WALL_H, PILLAR_R * 2] },
        components: {
          mesh: { primitive: 'cylinder' },
          material: { color: '#8f968e', texture: 'crypt_pillar', roughness: 0.76, metalness: 0.1, acoustic: 'stone' },
          collider: { shape: 'cylinder' },
          rigidbody: { type: 'static' },
        },
      },
      {
        id: 'pillar_base_' + i,
        name: 'Pillar base ' + (i + 1),
        transform: { position: [px, 0.25, pz], scale: [PILLAR_R * 2.5, 0.5, PILLAR_R * 2.5] },
        components: {
          mesh: { primitive: 'cube' },
          material: { color: '#4c4642', roughness: 0.85, metalness: 0.08, acoustic: 'stone' },
          collider: { shape: 'box' },
          rigidbody: { type: 'static' },
        },
      },
      {
        id: 'pillar_cap_' + i,
        name: 'Pillar cap ' + (i + 1),
        transform: { position: [px, WALL_H - 0.28, pz], scale: [PILLAR_R * 2.5, 0.56, PILLAR_R * 2.5] },
        components: {
          mesh: { primitive: 'cube' },
          material: { color: '#6b5346', roughness: 0.75, metalness: 0.12 },
        },
      }
    );
  });

  var cryptScene = {
    version: 1,
    name: 'Pleria Crawler Crypt',
    settings: {
      mood: 'crypt_calm',
      sky: { color: '#0c0e13' },
      ambient: { color: '#8f96a8', intensity: 1.05 },
      fog: { color: '#0e1016', density: 0.024 },
      environment: { asset: 'night_env', show: true, light: 0.45 },
      look: { tone: 'film', vignette: 0.25, bloom: 0.2, bloomFrom: 0.85 },
      audio: { limiter: true, rays: true, raysQuality: 'low', bassMono: { enabled: true, crossover: 100 } },
      walk: { enabled: false, speed: 5.4, eye: 1.65 },
      screen: { fit: 'fill', fullscreen: false, turnNotice: false },
      camera: { position: [0, 1.65, 6.2], target: [0, 1.9, -4], fov: 66 },
    },
    moods: SHARED_MOODS,
    assets: SHARED_ASSETS,
    scripts: {
      altar_controller: { name: 'AltarController', source: ALTAR_CONTROLLER_CODE },
      rune_screen_controller: { name: 'RuneScreenController', source: RUNE_SCREEN_CONTROLLER_CODE },
    },
    entities: cryptEntities,
  };

  // Second scene: peaceful gold-lit victory/rest Sanctum
  var sanctumScene = {
    version: 1,
    name: 'Rose Sanctum',
    settings: {
      mood: 'sanctum_gold',
      sky: { color: '#1c1812' },
      ambient: { color: '#ebd5ae', intensity: 1.25 },
      fog: { color: '#1f1a12', density: 0.015 },
      environment: { asset: 'night_env', show: true, light: 0.65 },
      look: { tone: 'film', vignette: 0.16, bloom: 0.28, bloomFrom: 0.78 },
      audio: { limiter: true, rays: true, raysQuality: 'low', bassMono: { enabled: true, crossover: 100 } },
      screen: { fit: 'fill', fullscreen: false, turnNotice: false },
      camera: { position: [0, 1.7, 5.2], target: [0, 1.8, -3.5], fov: 62 },
    },
    moods: SHARED_MOODS,
    assets: SHARED_ASSETS,
    scripts: {
      sanctum_controller: { name: 'SanctumController', source: SANCTUM_CONTROLLER_CODE },
    },
    entities: [
      {
        id: 'moon_key',
        name: 'Gold key',
        transform: { position: [-4, 9, 5], rotation: [42, -25, 0] },
        components: { light: { type: 'directional', color: '#ffdfaa', intensity: 1.25 } },
      },
      {
        id: 'rose_glow',
        name: 'Sanctum rose glow',
        transform: { position: [0, 3.2, -5.2] },
        components: { light: { type: 'point', color: '#ffd98a', intensity: 34, distance: 20, decay: 1.3 } },
      },
      {
        id: 'altar_light',
        name: 'Sanctum brazier light',
        transform: { position: [0, 2.2, 0] },
        components: { light: { type: 'point', color: '#ffe5a3', intensity: 22, distance: 15, decay: 1.4 } },
      },
      {
        id: 'sanctum_floor',
        name: 'Sanctum floor',
        transform: { position: [0, -0.1, 0], scale: [14, 0.2, 14] },
        components: {
          mesh: { primitive: 'cube' },
          material: { color: '#c8b89d', texture: 'crypt_floor', roughness: 0.62, metalness: 0.14, acoustic: 'stone' },
          collider: { shape: 'box' },
          rigidbody: { type: 'static' },
        },
      },
      {
        id: 'sanctum_wall_n',
        name: 'Sanctum north wall',
        transform: { position: [0, 2.8, -6.5], scale: [14, 5.6, 0.5] },
        components: {
          mesh: { primitive: 'cube' },
          material: { color: '#cbbba0', texture: 'crypt_wall', roughness: 0.72, metalness: 0.08, acoustic: 'stone' },
          collider: { shape: 'box' },
          rigidbody: { type: 'static' },
        },
      },
      {
        id: 'sanctum_rose',
        name: 'Sanctum rose window',
        transform: { position: [0, 2.9, -6.18], scale: [4.6, 4.6, 0.16] },
        components: {
          mesh: { primitive: 'cube' },
          material: { color: '#fff3df', texture: 'rose_window', roughness: 0.28, metalness: 0.1, emissive: '#b57b3c' },
        },
      },
      {
        id: 'sanctum_chair',
        name: 'Rest chair',
        transform: { position: [-1.8, 0, -2.0], scale: [1.0, 1.0, 1.0], rotation: [0, 32, 0] },
        components: {
          mesh: { model: 'sanctum_chair' },
          collider: { shape: 'box' },
          rigidbody: { type: 'static' },
        },
      },
      {
        id: 'sanctum_relic_pedestal',
        name: 'Relic pedestal',
        transform: { position: [2.4, 0.45, -2.5], scale: [0.95, 0.9, 0.95] },
        components: {
          mesh: { primitive: 'cylinder' },
          material: { color: '#6b5346', texture: 'crypt_pillar', roughness: 0.72, metalness: 0.14, acoustic: 'stone' },
          collider: { shape: 'cylinder' },
          rigidbody: { type: 'static' },
        },
      },
      {
        id: 'sanctum_relic_cap',
        name: 'Relic pedestal cap',
        transform: { position: [2.4, 0.94, -2.5], scale: [1.15, 0.12, 1.15] },
        components: {
          mesh: { primitive: 'cylinder' },
          material: { color: '#b88b52', roughness: 0.4, metalness: 0.55 },
        },
      },
      {
        id: 'sanctum_relic',
        name: 'Sanctum relic',
        transform: { position: [2.4, 1.4, -2.5], scale: [0.36, 0.36, 0.36] },
        components: {
          mesh: { model: 'relic_cube' },
          material: { color: '#e6b274', roughness: 0.28, metalness: 0.68, emissive: '#7a451f' },
          animator: { defaultClip: 'Square', autoplay: true, loop: true },
          script: { src: 'sanctum_controller' },
          audio: {
            sound: 'chime',
            volume: 0.35,
            loop: true,
            effects: { reverb: { wet: 0.68, decay: 4.0 }, echo: { wet: 0.22, time: 0.38, feedback: 0.32 } },
          },
        },
      },
      {
        id: 'sanctum_dust',
        name: 'Golden motes',
        transform: { position: [0, 2.0, -1.5], scale: [4.5, 2.0, 4.5] },
        components: {
          particles: { effect: 'dust', amount: 1.0, size: 1.35, speed: 0.5 },
        },
      },
      {
        id: 'sanctum_lore',
        name: 'Sanctum chronicle',
        transform: { position: [3.2, 1.8, -5.8], scale: [1.4, 1.8, 0.16] },
        components: {
          mesh: { primitive: 'cube' },
          material: { color: '#dfd0b5', texture: 'altar_top', roughness: 0.5, metalness: 0.16 },
          panel: {
            label: 'Sanctum Chronicle',
            title: 'Rest Beneath the Glass',
            text: 'The Rose-Window Warden has yielded the seal. Sit beside the golden rose window, listen to the echoing chimes, and return whenever you are ready.',
            items: [
              { title: 'Return to Crypt', text: 'Use "Return to Crypt" in the Sanctum bar or Pause tablet to re-enter combat.' },
            ],
            openOnClick: true,
          },
        },
      },
    ],
  };

  global.CRYPT_LAYOUT = Object.freeze({
    arenaHalf: ARENA_HALF - 0.9,
    altarRadius: 1.55,
    pillarRadius: PILLAR_R + 0.42,
    pillars: PILLAR_POS,
  });

  global.CRYPT_SCENE = cryptScene;
  global.SANCTUM_SCENE = sanctumScene;
  global.CRAWLER_SCENES = {
    start: 'crypt',
    scenes: {
      crypt: cryptScene,
      sanctum: sanctumScene,
    },
  };
})(typeof self !== 'undefined' ? self : this);