// Public placeholder configuration for the adine.me 3D Room Preview (Phase 2).
// Zero personal data, tokens, passwords, private paths, or invented job history.
// Live network fetching stays OFF by default so the preview loads cleanly offline.

export const PREVIEW_CONFIG = Object.freeze({
  liveFetch: false, // Opt-in: enable live public AniList / Last.fm fetches.
  anilist: Object.freeze({
    username: 'your-anilist-name',
    endpoint: 'https://graphql.anilist.co',
    sample: Object.freeze({
      title: 'Sample Reading Entry',
      chapter: 12,
      status: 'Placeholder — set your public AniList username in js/config.js',
    }),
  }),
  lastfm: Object.freeze({
    username: 'your-lastfm-name',
    sample: Object.freeze({
      track: 'Sample Recent Track',
      artist: 'Sample Artist',
      album: 'Sample Album',
      status: 'Placeholder — set your public Last.fm username in js/config.js',
    }),
  }),
  tv: Object.freeze({
    mode: 'local', // 'local' (bundled clip) | 'youtube' (opt-in)
    localClipLabel: 'Bundled looping clip (tv-clip.webm)',
    optionalYoutubeNote: 'Optional YouTube iframe slot is kept off for zero external requests.',
  }),
  boardGames: Object.freeze({
    title: 'Board Game Nook',
    shelfSummary: '3-tier oak & walnut shelf with 8 boxed games, dice tray, 2 dice, 3 meeples, and accent lamp.',
    sideTableSummary: 'Side-table nook by the couch with a small game box, ceramic mug, and open sketchbook.',
  }),
  // Clean configurable placeholder slots — zero invented real jobs, employers, or dates.
  jobPosters: Object.freeze([
    {
      id: 'job-slot-1',
      title: 'Role Slot 1',
      organization: 'Organization placeholder',
      year: 'Year',
      summary: 'Add verified summary in js/config.js',
      accent: '#8da393',
    },
    {
      id: 'job-slot-2',
      title: 'Role Slot 2',
      organization: 'Organization placeholder',
      year: 'Year',
      summary: 'Add verified summary in js/config.js',
      accent: '#cf7d5c',
    },
    {
      id: 'job-slot-3',
      title: 'Role Slot 3',
      organization: 'Organization placeholder',
      year: 'Year',
      summary: 'Add verified summary in js/config.js',
      accent: '#7ea8c9',
    },
    {
      id: 'job-slot-4',
      title: 'Role Slot 4',
      organization: 'Organization placeholder',
      year: 'Year',
      summary: 'Add verified summary in js/config.js',
      accent: '#58638f',
    },
  ]),
  // Controlled outer WALL_SCREEN presets pairing Shelter calm with Ultrakill Limbo / E-1 fragility.
  // fade: true avoids harsh flashing or strobe effects.
  glitchPresets: Object.freeze({
    off: Object.freeze({
      id: 'off',
      label: 'Glitch: Off',
      seams: 0.14,
      pixels: 0,
      dropout: 0,
      band: 0,
      glitch: false,
      fade: true,
      glass: 0.35,
      rough: 0.25,
      dead: Object.freeze([]),
    }),
    subtle: Object.freeze({
      id: 'subtle',
      label: 'Glitch: Subtle',
      seams: 0.24,
      pixels: 0.08,
      dropout: 0.0005,
      band: 0.03,
      glitch: true,
      fade: true,
      glass: 0.35,
      rough: 0.25,
      dead: Object.freeze([]),
    }),
    limbo: Object.freeze({
      id: 'limbo',
      label: 'Glitch: Limbo',
      seams: 0.42,
      pixels: 0.22,
      dropout: 0.0018,
      band: 0.08,
      glitch: true,
      fade: true,
      glass: 0.35,
      rough: 0.25,
      dead: Object.freeze([]),
    }),
  }),
  glitchOrder: Object.freeze(['off', 'subtle', 'limbo']),
  moods: Object.freeze([
    { id: 'forest', label: 'Forest', key: '1' },
    { id: 'sunset', label: 'Sunset', key: '2' },
    { id: 'city-night', label: 'City Night', key: '3' },
    { id: 'nebula', label: 'Nebula', key: '4' },
    { id: 'lights-off', label: 'Lights Off', key: '5' },
    { id: 'default', label: 'Default', key: '6' },
  ]),
  cameraBounds: Object.freeze({
    minX: -3.1,
    maxX: 3.1,
    minZ: -2.6,
    maxZ: 2.6,
    eyeY: 1.6,
    moveSpeed: 3.0,
    lookSensitivity: 0.0028,
    touchLookSensitivity: 0.0052,
    maxPitch: Math.PI * 0.44,
    minPitch: -Math.PI * 0.44,
  }),
  hotspots: Object.freeze([
    {
      id: 'desk',
      label: 'Desk / Computer',
      summary: 'Workstation with sketchbook, drawing tablet, pen cup, mug, and notebooks.',
      view: { position: [1.35, 1.55, 0.25], yaw: -1.45, pitch: -0.18 },
    },
    {
      id: 'bookcase',
      label: 'Bookcase',
      summary: 'Shelves paired with the Now Reading (AniList) hook.',
      view: { position: [1.6, 1.6, -1.65], yaw: -1.82, pitch: -0.05 },
    },
    {
      id: 'board-games',
      label: 'Board Games',
      summary: '3-tier game shelf, dice tray, meeples, ceramic lamp, and couch side-table.',
      view: { position: [1.45, 1.48, 1.65], yaw: -1.55, pitch: -0.22 },
    },
    {
      id: 'job-posters',
      label: 'Job Posters',
      summary: 'Four framed gallery poster slots mounted on the north wall.',
      view: { position: [0.0, 1.65, -0.45], yaw: 0.0, pitch: 0.03 },
    },
    {
      id: 'record-cabinet',
      label: 'Record Cabinet',
      summary: 'Vinyl setup paired with the Recent Music (Last.fm) hook.',
      view: { position: [0.45, 1.5, -0.8], yaw: 0.22, pitch: -0.22 },
    },
    {
      id: 'arcade',
      label: 'Arcade',
      summary: 'Standing cabinet with ambient blue glow.',
      view: { position: [1.5, 1.6, 0.6], yaw: -2.68, pitch: -0.08 },
    },
    {
      id: 'whiteboard',
      label: 'Whiteboard',
      summary: 'Wall board for quick notes and sketches.',
      view: { position: [-0.8, 1.6, 0.65], yaw: 3.14, pitch: -0.03 },
    },
    {
      id: 'door',
      label: 'Door',
      summary: 'Room entryway with warm amber glow.',
      view: { position: [-1.4, 1.6, 0.85], yaw: 2.75, pitch: -0.05 },
    },
    {
      id: 'light-switch',
      label: 'Light Switch',
      summary: 'Wall switch that toggles the ceiling lamp.',
      view: { position: [2.05, 1.55, -1.25], yaw: -0.15, pitch: -0.12 },
    },
  ]),
});
