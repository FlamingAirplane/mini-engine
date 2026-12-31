// Renders the accessible Live Content, Board Games, Job Posters & Room Hotspots drawer.
// Uses quiet sample/placeholder cards with zero network calls on load and zero invented job history.
import { PREVIEW_CONFIG } from './config.js';

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'className') node.className = v;
    else if (k === 'textContent') node.textContent = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(node.style, v);
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, String(v));
  }
  for (const child of children) {
    if (child != null) node.append(child);
  }
  return node;
}

export function buildLivePanels({ drawerBody, onSelectHotspot }) {
  drawerBody.textContent = '';

  const boardGamesSpot = PREVIEW_CONFIG.hotspots.find((h) => h.id === 'board-games');
  const jobPostersSpot = PREVIEW_CONFIG.hotspots.find((h) => h.id === 'job-posters');

  const liveGrid = el('div', { className: 'card-stack' }, [
    // Now Reading (AniList public hook)
    el('section', { className: 'info-card', 'aria-labelledby': 'card-reading-title' }, [
      el('div', { className: 'card-eyebrow', textContent: 'Now Reading · AniList Hook' }),
      el('h3', { id: 'card-reading-title', textContent: PREVIEW_CONFIG.anilist.sample.title }),
      el('p', {
        className: 'card-meta',
        textContent: `Chapter ${PREVIEW_CONFIG.anilist.sample.chapter} · Handle: ${PREVIEW_CONFIG.anilist.username}`,
      }),
      el('p', { className: 'card-note', textContent: PREVIEW_CONFIG.anilist.sample.status }),
    ]),

    // Recent Music (Last.fm public hook)
    el('section', { className: 'info-card', 'aria-labelledby': 'card-music-title' }, [
      el('div', { className: 'card-eyebrow', textContent: 'Recent Music · Last.fm Hook' }),
      el('h3', { id: 'card-music-title', textContent: PREVIEW_CONFIG.lastfm.sample.track }),
      el('p', {
        className: 'card-meta',
        textContent: `${PREVIEW_CONFIG.lastfm.sample.artist} — ${PREVIEW_CONFIG.lastfm.sample.album}`,
      }),
      el('p', {
        className: 'card-note',
        textContent: `Handle: ${PREVIEW_CONFIG.lastfm.username} · ${PREVIEW_CONFIG.lastfm.sample.status}`,
      }),
    ]),

    // TV / Video slot
    el('section', { className: 'info-card', 'aria-labelledby': 'card-tv-title' }, [
      el('div', { className: 'card-eyebrow', textContent: 'TV / Video' }),
      el('h3', { id: 'card-tv-title', textContent: 'Local TV Loop Active' }),
      el('p', { className: 'card-meta', textContent: PREVIEW_CONFIG.tv.localClipLabel }),
      el('p', { className: 'card-note', textContent: PREVIEW_CONFIG.tv.optionalYoutubeNote }),
    ]),

    // Board Games nook card
    el('section', { className: 'info-card', 'aria-labelledby': 'card-board-games-title' }, [
      el('div', { className: 'card-eyebrow', textContent: 'Board Games' }),
      el('h3', { id: 'card-board-games-title', textContent: PREVIEW_CONFIG.boardGames.title }),
      el('p', { className: 'card-meta', textContent: PREVIEW_CONFIG.boardGames.shelfSummary }),
      el('p', { className: 'card-note', textContent: PREVIEW_CONFIG.boardGames.sideTableSummary }),
      boardGamesSpot
        ? el('button', {
            type: 'button',
            className: 'ctrl-btn card-action',
            textContent: 'Focus Board Games',
            onclick: () => onSelectHotspot?.(boardGamesSpot),
          })
        : null,
    ]),

    // Job Posters gallery card (configurable placeholders — zero invented history)
    el('section', { className: 'info-card', 'aria-labelledby': 'card-posters-title' }, [
      el('div', { className: 'card-eyebrow', textContent: 'Job Posters · North Wall Gallery' }),
      el('h3', { id: 'card-posters-title', textContent: 'Configurable Career Slots' }),
      el('ul', { className: 'poster-slot-list', role: 'list' },
        PREVIEW_CONFIG.jobPosters.map((slot) =>
          el('li', { className: 'poster-slot-item', 'data-slot-id': slot.id }, [
            el('span', { className: 'poster-swatch', 'aria-hidden': 'true', style: { backgroundColor: slot.accent } }),
            el('div', { className: 'poster-slot-copy' }, [
              el('strong', { textContent: `${slot.title} (${slot.year})` }),
              el('div', { className: 'card-note', textContent: `${slot.organization} · ${slot.summary}` }),
            ]),
          ]),
        ),
      ),
      jobPostersSpot
        ? el('button', {
            type: 'button',
            className: 'ctrl-btn card-action',
            textContent: 'Focus Job Posters',
            onclick: () => onSelectHotspot?.(jobPostersSpot),
          })
        : null,
    ]),
  ]);

  const hotspotHeading = el('h3', { className: 'section-heading', textContent: 'Room Hotspots' });
  const hotspotList = el('ul', { className: 'hotspot-list', role: 'list' });

  for (const spot of PREVIEW_CONFIG.hotspots) {
    const btn = el('button', {
      type: 'button',
      className: 'hotspot-btn',
      'data-hotspot': spot.id,
      onclick: () => onSelectHotspot?.(spot),
    }, [
      el('span', { className: 'hotspot-label', textContent: spot.label }),
      el('span', { className: 'hotspot-summary', textContent: spot.summary }),
    ]);
    hotspotList.append(el('li', {}, [btn]));
  }

  drawerBody.append(liveGrid, hotspotHeading, hotspotList);
}
