// Last.fm public profile snapshot — fixed, no API key, no live fetch, no cover art.
// Public-safe fields only; profile link opens on click (user navigation, no runtime network).
export const LASTFM_SNAPSHOT = Object.freeze({
  username: 'FlamingAirplane',
  profile: 'https://www.last.fm/user/FlamingAirplane',
  asOf: 'Dec 31, 2026',
  stats: { scrobbles: 1562, artists: 761 },
  recent: Object.freeze([
    { track: 'Human Nature', artist: 'Michael Jackson' },
    { track: 'Earth Song', artist: 'Michael Jackson' },
    { track: 'Armed & Dangerous', artist: 'King Von' },
    { track: 'We Found Love (Hardstyle) (Sped Up)', artist: 'Whito' },
    { track: 'Paparazzi X E.T.', artist: 'NOVAX' },
    { track: 'No Lie (Sped Up)', artist: 'NØXER' },
  ]),
});
