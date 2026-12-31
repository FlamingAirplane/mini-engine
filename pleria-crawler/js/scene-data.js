// Mini Engine scene JSON for the compact dark-crypt arena.
// Loaded into #mini-engine-scene before lib/mini-engine.runtime.js boots.
// Uses only local Pleria-baked PNG textures in assets/ (zero external URLs).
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

  var entities = [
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
    // Subtle corner torches
    {
      id: 'torch_sw',
      name: 'Torch SW',
      transform: { position: [-6.8, 2.8, 6.2] },
      components: { light: { type: 'point', color: '#d97a4a', intensity: 7, distance: 11, decay: 2 } },
    },
    {
      id: 'torch_se',
      name: 'Torch SE',
      transform: { position: [6.8, 2.8, 6.2] },
      components: { light: { type: 'point', color: '#d97a4a', intensity: 7, distance: 11, decay: 2 } },
    },

    // Dark-crypt Pleria mosaic floor (3x3 tile grid for crisp texel density)
    {
      id: 'floor',
      name: 'Crypt floor',
      transform: { position: [0, -0.1, 0], scale: [18.4, 0.2, 18.4] },
      components: { mesh: { primitive: 'cube' }, material: { color: '#7d8088', texture: 'crypt_floor', roughness: 0.78, metalness: 0.08 } },
    },
    // Dark vaulted ceiling slab
    {
      id: 'ceiling',
      name: 'Crypt ceiling',
      transform: { position: [0, WALL_H + 0.1, 0], scale: [18.8, 0.25, 18.8] },
      components: { mesh: { primitive: 'cube' }, material: { color: '#1b1d24', roughness: 0.92, metalness: 0.02 } },
    },

    // Perimeter crypt walls
    {
      id: 'wall_north',
      name: 'North wall',
      transform: { position: [0, WALL_H / 2, -ARENA_HALF], scale: [18.8, WALL_H, 0.5] },
      components: { mesh: { primitive: 'cube' }, material: { color: '#8a8580', texture: 'crypt_wall', roughness: 0.82, metalness: 0.05 } },
    },
    {
      id: 'wall_south',
      name: 'South wall',
      transform: { position: [0, WALL_H / 2, ARENA_HALF], scale: [18.8, WALL_H, 0.5] },
      components: { mesh: { primitive: 'cube' }, material: { color: '#7c7874', texture: 'crypt_wall', roughness: 0.84, metalness: 0.05 } },
    },
    {
      id: 'wall_west',
      name: 'West wall',
      transform: { position: [-ARENA_HALF, WALL_H / 2, 0], scale: [0.5, WALL_H, 18.2] },
      components: { mesh: { primitive: 'cube' }, material: { color: '#807c78', texture: 'crypt_wall', roughness: 0.84, metalness: 0.05 } },
    },
    {
      id: 'wall_east',
      name: 'East wall',
      transform: { position: [ARENA_HALF, WALL_H / 2, 0], scale: [0.5, WALL_H, 18.2] },
      components: { mesh: { primitive: 'cube' }, material: { color: '#807c78', texture: 'crypt_wall', roughness: 0.84, metalness: 0.05 } },
    },

    // Glowing stained-glass Rose Window backdrop on north wall
    {
      id: 'rose_window',
      name: 'Rose window',
      transform: { position: [0, 3.05, -ARENA_HALF + 0.32], scale: [4.4, 4.4, 0.14] },
      components: { mesh: { primitive: 'cube' }, material: { color: '#f2e4d8', texture: 'rose_window', roughness: 0.32, metalness: 0.1, emissive: '#6e3f28' } },
    },
    // Rose window stone frame arch ring (framing the outer edge, not covering the mosaic)
    {
      id: 'rose_frame',
      name: 'Rose frame',
      transform: { position: [0, 3.05, -ARENA_HALF + 0.28], scale: [4.9, 4.9, 0.6] },
      components: { mesh: { primitive: 'torus' }, material: { color: '#7b5c49', roughness: 0.62, metalness: 0.28 } },
    },

    // Central raised altar + mosaic medallion top
    {
      id: 'altar_base',
      name: 'Altar base',
      transform: { position: [0, 0.22, 0], scale: [2.8, 0.44, 2.8] },
      components: { mesh: { primitive: 'cylinder' }, material: { color: '#4c4f56', texture: 'crypt_pillar', roughness: 0.72, metalness: 0.12 } },
    },
    {
      id: 'altar_top',
      name: 'Altar top',
      transform: { position: [0, 0.56, 0], scale: [2.1, 0.24, 2.1] },
      components: { mesh: { primitive: 'cylinder' }, material: { color: '#d8c4ae', texture: 'altar_top', roughness: 0.46, metalness: 0.18, emissive: '#3a2214' } },
    },
    {
      id: 'altar_relic',
      name: 'Altar relic',
      transform: { position: [0, 1.48, 0], scale: [0.46, 0.46, 0.46], rotation: [0, 45, 0] },
      components: { mesh: { primitive: 'torus' }, material: { color: '#e6b274', roughness: 0.28, metalness: 0.65, emissive: '#7a451f' } },
    },
    // Tiny hidden primitive templates cloned by js/game.js for enemies & combat FX
    { id: 'tpl_cube', name: '__tpl_cube', transform: { position: [0, -20, 0], scale: [0.01, 0.01, 0.01] }, components: { mesh: { primitive: 'cube' }, material: { color: '#3a4248' } } },
    { id: 'tpl_cyl', name: '__tpl_cyl', transform: { position: [0, -20, 0], scale: [0.01, 0.01, 0.01] }, components: { mesh: { primitive: 'cylinder' }, material: { color: '#5b3932' } } },
    { id: 'tpl_sphere', name: '__tpl_sphere', transform: { position: [0, -20, 0], scale: [0.01, 0.01, 0.01] }, components: { mesh: { primitive: 'sphere' }, material: { color: '#e6a86a' } } },
    { id: 'tpl_torus', name: '__tpl_torus', transform: { position: [0, -20, 0], scale: [0.01, 0.01, 0.01] }, components: { mesh: { primitive: 'torus' }, material: { color: '#e6a86a' } } },
  ];

  // Four fluted crypt pillars with stone bases & capitals
  PILLAR_POS.forEach(function (pos, i) {
    var px = pos[0];
    var pz = pos[1];
    entities.push(
      {
        id: 'pillar_' + i,
        name: 'Pillar ' + (i + 1),
        transform: { position: [px, WALL_H / 2, pz], scale: [PILLAR_R * 2, WALL_H, PILLAR_R * 2] },
        components: { mesh: { primitive: 'cylinder' }, material: { color: '#8f968e', texture: 'crypt_pillar', roughness: 0.76, metalness: 0.1 } },
      },
      {
        id: 'pillar_base_' + i,
        name: 'Pillar base ' + (i + 1),
        transform: { position: [px, 0.25, pz], scale: [PILLAR_R * 2.5, 0.5, PILLAR_R * 2.5] },
        components: { mesh: { primitive: 'cube' }, material: { color: '#4c4642', roughness: 0.85, metalness: 0.08 } },
      },
      {
        id: 'pillar_cap_' + i,
        name: 'Pillar cap ' + (i + 1),
        transform: { position: [px, WALL_H - 0.28, pz], scale: [PILLAR_R * 2.5, 0.56, PILLAR_R * 2.5] },
        components: { mesh: { primitive: 'cube' }, material: { color: '#6b5346', roughness: 0.75, metalness: 0.12 } },
      }
    );
  });

  var scene = {
    version: 1,
    name: 'Pleria Crawler Crypt',
    settings: {
      sky: { color: '#0c0e13' },
      ambient: { color: '#8f96a8', intensity: 1.05 },
      fogDensity: 0.026,
      fogColor: '#0e1016',
      camera: { position: [0, 1.65, 6.2], target: [0, 1.9, -4], fov: 66 },
    },
    assets: {
      textures: {
        crypt_floor: { uri: 'assets/crypt-floor.png', name: 'Crypt floor mosaic' },
        crypt_wall: { uri: 'assets/crypt-wall.png', name: 'Crypt wall mosaic' },
        crypt_pillar: { uri: 'assets/crypt-pillar.png', name: 'Crypt pillar mosaic' },
        rose_window: { uri: 'assets/rose-window.png', name: 'Stained-glass rose window' },
        altar_top: { uri: 'assets/altar-top.png', name: 'Altar medallion mosaic' },
      },
    },
    entities: entities,
  };

  global.CRYPT_LAYOUT = Object.freeze({
    arenaHalf: ARENA_HALF - 0.9,
    altarRadius: 1.55,
    pillarRadius: PILLAR_R + 0.42,
    pillars: PILLAR_POS,
  });

  global.CRYPT_SCENE = scene;
})(typeof self !== 'undefined' ? self : this);
