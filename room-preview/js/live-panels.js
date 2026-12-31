// Renders the accessible Live Content, Board Games, Job Posters & Room Hotspots drawer.
// Uses quiet sample/placeholder cards with zero network calls on load and zero invented job history.
import { PREVIEW_CONFIG } from './config.js';
import { READING_LIST } from './reading-list-data.js';
import { loadLastfmSnapshot, lastfmPlaceholder } from './lastfm-adapter.js';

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
  const booksSpot = PREVIEW_CONFIG.hotspots.find((h) => h.id === 'books');
  const recordSpot = PREVIEW_CONFIG.hotspots.find((h) => h.id === 'record-cabinet');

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

    // Reading list: the same books whose covers face out on the bookcase.
    el('section', { className: 'info-card', 'aria-labelledby': 'card-list-title' }, [
      el('div', { className: 'card-eyebrow', textContent: 'Reading List' }),
      el('h3', { id: 'card-list-title', textContent: `${READING_LIST.length} books on the bookcase` }),
      el('ul', { className: 'card-list', role: 'list' }, READING_LIST.map((book) => el('li', {
        className: 'card-list-item',
        textContent: `${book.title}${book.author ? `, ${book.author}` : ''}${book.status === 'reading' ? ' · reading now' : ''}`,
      }))),
      booksSpot
        ? el('button', { type: 'button', className: 'ctrl-btn card-action', textContent: 'See the covers', onclick: () => onSelectHotspot?.(booksSpot) })
        : null,
    ]),

    // Books (YAWYR / Manga Scrobbler backup hook — clearly labelled placeholder until export)
    el('section', { className: 'info-card', 'aria-labelledby': 'card-books-title' }, [
      el('div', { className: 'card-eyebrow', textContent: PREVIEW_CONFIG.books.eyebrow }),
      el('h3', { id: 'card-books-title', textContent: PREVIEW_CONFIG.books.placeholderTitle }),
      el('p', { className: 'card-meta', id: 'card-books-meta', textContent: PREVIEW_CONFIG.books.placeholderMeta }),
      el('ul', { id: 'card-books-items', className: 'card-list', role: 'list' }),
      el('p', { className: 'card-note', id: 'card-books-note', textContent: PREVIEW_CONFIG.books.placeholderNote }),
      booksSpot
        ? el('button', {
            type: 'button',
            className: 'ctrl-btn card-action',
            textContent: 'Focus Bookshelf',
            onclick: () => onSelectHotspot?.(booksSpot),
          })
        : null,
    ]),

    // Recent Music (Last.fm public snapshot hook)
    el('section', { className: 'info-card', 'aria-labelledby': 'card-music-title' }, [
      el('div', { className: 'card-eyebrow', textContent: 'Recent Music · Last.fm Hook' }),
      el('h3', { id: 'card-music-title', textContent: 'Loading Last.fm snapshot…' }),
      el('p', { className: 'card-meta', id: 'card-music-meta', textContent: '' }),
      el('ul', { id: 'card-music-items', className: 'card-list', role: 'list' }),
      el('p', { className: 'card-note', id: 'card-music-note', textContent: '' }),
      recordSpot
        ? el('button', {
            type: 'button',
            className: 'ctrl-btn card-action',
            textContent: 'Focus Record Cabinet',
            onclick: () => onSelectHotspot?.(recordSpot),
          })
        : null,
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

  (async function refreshCards() {
    const snap = await loadLastfmSnapshot();
    const t = document.getElementById('card-music-title');
    const meta = document.getElementById('card-music-meta');
    const items = document.getElementById('card-music-items');
    const note = document.getElementById('card-music-note');
    if (snap) {
      const handle = snap.username || PREVIEW_CONFIG.lastfm.username;
      t.textContent = `Recent Music · ${handle}`;
      const s = snap.stats || {};
      meta.textContent = `${s.scrobbles ?? '?'} scrobbles · ${s.artists ?? '?'} artists · snapshot as of ${snap.asOf || PREVIEW_CONFIG.lastfm.snapshotAsOf}`;
      items.textContent = '';
      for (const r of snap.recent || []) {
        const li = document.createElement('li');
        li.className = 'card-list-item';
        li.textContent = `${r.track} — ${r.artist}`;
        items.append(li);
      }
      note.textContent = '';
      const a = document.createElement('a');
      a.href = snap.profile || PREVIEW_CONFIG.lastfm.profile;
      a.target = '_blank';
      a.rel = 'noopener';
      a.className = 'card-link';
      a.textContent = `Profile: ${handle}`;
      note.append(a);
    } else {
      const ph = lastfmPlaceholder();
      t.textContent = ph.title;
      meta.textContent = ph.meta;
      items.textContent = '';
      note.textContent = ph.note;
    }
  })();
}
