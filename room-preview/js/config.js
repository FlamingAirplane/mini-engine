// Public placeholder configuration for the adine.me 3D Room Preview (Phase 2).
// Zero personal data, tokens, passwords, private paths, or invented job history.
// Live network fetching stays OFF by default so the preview loads cleanly offline.

export const PREVIEW_CONFIG = Object.freeze({
  liveFetch: false, // Opt-in: enable live public AniList / Last.fm fetches.
  anilist: Object.freeze({
    username: 'coming soon',
    endpoint: 'https://graphql.anilist.co',
    sample: Object.freeze({
      title: 'Sample Reading Entry',
      chapter: 12,
      status: 'Placeholder: coming soon',
    }),
  }),
  lastfm: Object.freeze({
    username: 'FlamingAirplane',
    profile: 'https://www.last.fm/user/FlamingAirplane',
    snapshotAsOf: 'Dec 31, 2026',
    sample: Object.freeze({
      track: 'Sample Recent Track',
      artist: 'Sample Artist',
      album: 'Sample Album',
      status: 'Placeholder — snapshot asset missing',
    }),
  }),
  books: Object.freeze({
    eyebrow: 'Books · YAWYR Hook (You Are What You Read)',
    placeholderTitle: 'Bookshelf · Books (YAWYR)',
    placeholderMeta: 'Coming soon: my shared reading shelf',
    placeholderNote: 'Books and manga will appear here once sharing is set up.',
    gistUrl: '',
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
  // Work history as shown on adine.me, newest first. Title, organisation and dates only.
  // After a change here, run: python3 tools/make-job-posters.py and then node tools/build-scene.mjs
  jobPosters: Object.freeze([
    { id: 'job-slot-1', title: 'UI & UX Consultant', organization: 'Easy Agent Pro', dates: 'December 2025 – Present', accent: '#8da393' },
    { id: 'job-slot-2', title: 'Website Manager', organization: 'Womack Development', dates: 'June 2025 – August 2025', accent: '#cf7d5c' },
    { id: 'job-slot-3', title: 'Bartender’s Assistant', organization: '3 Stories', dates: 'December 2024 – August 2025', accent: '#7ea8c9' },
    { id: 'job-slot-4', title: 'Higher Pathways Scholar', organization: 'SJLI', dates: 'May 2023 – August 2023', accent: '#d6a84f' },
    { id: 'job-slot-5', title: 'Math Tutor', organization: 'Freelance', dates: 'November 2022 – March 2023', accent: '#58638f' },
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
    // Just inside the garden fence that rings the house.
    minX: -8.7,
    maxX: 8.7,
    minZ: -7.1,
    maxZ: 8.9,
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
      view: { position: [4.35, 1.55, -0.3], yaw: 0.12, pitch: -0.2 },
    },
    {
      id: 'bookcase',
      label: 'Bookcase',
      summary: 'Covers of the books on my reading list.',
      view: { position: [5.0, 1.35, 0.7], yaw: -1.5708, pitch: -0.115 },
    },
    {
      id: 'books',
      label: 'Bookshelf · Books',
      summary: 'Covers of the books on my reading list.',
      view: { position: [5.0, 1.35, 0.7], yaw: -1.5708, pitch: -0.115 },
    },
    {
      id: 'board-games',
      label: 'Board Games',
      summary: '3-tier game shelf, dice tray, meeples, ceramic lamp, and couch side-table.',
      view: { position: [-4.75, 1.48, -0.25], yaw: 1.5708, pitch: -0.28 },
    },
    {
      id: 'job-posters',
      label: 'Job Posters',
      summary: 'My work history in five framed posters on the foyer wall. Click one for a closer look.',
      view: { position: [-1.8, 1.55, 4.2], yaw: 0.0, pitch: -0.02 },
    },
    {
      id: 'record-cabinet',
      label: 'Record Cabinet',
      summary: 'Vinyl setup paired with the Recent Music (Last.fm) snapshot as of Dec 31, 2026.',
      view: { position: [-1.5, 1.5, 0.45], yaw: 3.0, pitch: -0.3 },
    },
    {
      id: 'arcade',
      label: 'Arcade',
      summary: 'Standing cabinet with ambient blue glow.',
      view: { position: [-3.75, 1.6, -0.2], yaw: 0.0, pitch: -0.1 },
    },
    {
      id: 'whiteboard',
      label: 'Whiteboard',
      summary: 'Wall board for quick notes and sketches.',
      view: { position: [2.1, 1.6, 0.25], yaw: 3.14159, pitch: -0.06 },
    },
    {
      id: 'door',
      label: 'Door',
      summary: 'Room entryway with warm amber glow.',
      view: { position: [0.05, 1.6, 2.9], yaw: 3.14159, pitch: -0.06 },
    },
    {
      id: 'light-switch',
      label: 'Light Switch',
      summary: 'Wall switch for all the lights in the house.',
      view: { position: [1.3, 1.55, -1.0], yaw: 0.17, pitch: -0.12 },
    },
  ]),
});
