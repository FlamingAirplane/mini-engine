// Last.fm spot adapter: fixed public snapshot (no API key, no live fetch, no cover art).
// Data lives in js/lastfm-snapshot-data.js so the card needs no runtime network at all.
import { PREVIEW_CONFIG } from './config.js';
import { LASTFM_SNAPSHOT } from './lastfm-snapshot-data.js';

export async function loadLastfmSnapshot() {
  return LASTFM_SNAPSHOT;
}

export function lastfmPlaceholder() {
  const s = PREVIEW_CONFIG.lastfm.sample;
  return {
    eyebrow: 'Recent Music · Last.fm Hook',
    title: s.track,
    meta: `${s.artist} — ${s.album}`,
    note: `Handle: ${PREVIEW_CONFIG.lastfm.username} · ${s.status}`,
    link: null,
    items: [],
    stats: null,
    asOf: null,
  };
}
