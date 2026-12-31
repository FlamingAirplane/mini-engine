// Books shelf panel: YAWYR shared shelf contract
// {"app":"yawyr-shelf","version":1,"updatedAt":ISO,"items":[{"title","kind":"manga"|"book","chapter":string|null}]}
// from the GitHub gist raw URL in js/config.js (empty = labelled placeholder, no request).
// Fetch only when the books panel opens; no token; validated and capped; rendered with textContent only; clean fallback.
import { PREVIEW_CONFIG } from './config.js';

const MAX_BYTES = 262144; // 256 KiB raw response cap
const MAX_ITEMS = 200; // item count cap
const MAX_STR = 300; // per-string cap

export function booksPlaceholder() {
  const b = PREVIEW_CONFIG.books;
  return {
    eyebrow: b.eyebrow,
    title: b.placeholderTitle,
    meta: b.placeholderMeta,
    note: b.placeholderNote,
  };
}

function resetCard(ph, noteOverride) {
  const bt = document.getElementById('card-books-title');
  const bmeta = document.getElementById('card-books-meta');
  const bitems = document.getElementById('card-books-items');
  const bnote = document.getElementById('card-books-note');
  if (bt) bt.textContent = ph.title;
  if (bmeta) bmeta.textContent = ph.meta;
  if (bitems) bitems.textContent = '';
  if (bnote) bnote.textContent = noteOverride ?? ph.note;
}

export async function refreshBooksPanel() {
  const ph = booksPlaceholder();
  const url = PREVIEW_CONFIG.books.gistUrl;
  if (!url || typeof url !== 'string' || !url.trim()) {
    resetCard(ph);
    return;
  }
  let text = '';
  try {
    const res = await fetch(url.trim());
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const buf = await res.arrayBuffer();
    if (buf.byteLength > MAX_BYTES) throw new Error('payload too large');
    text = new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    resetCard(ph, 'Shared shelf unavailable right now');
    return;
  }
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    resetCard(ph, 'Shared YAWYR shelf unavailable — response was not valid JSON');
    return;
  }
  const ok =
    data &&
    typeof data === 'object' &&
    data.app === 'yawyr-shelf' &&
    data.version === 1 &&
    Array.isArray(data.items);
  if (!ok) {
    resetCard(ph, 'Shared YAWYR shelf unavailable — contract mismatch');
    return;
  }
  const items = data.items
    .slice(0, MAX_ITEMS)
    .filter(
      (i) =>
        i &&
        typeof i === 'object' &&
        typeof i.title === 'string' &&
        i.title.trim() &&
        (i.kind === 'manga' || i.kind === 'book') &&
        (i.chapter === null || typeof i.chapter === 'string'),
    )
    .map((i) => ({
      title: i.title.trim().slice(0, MAX_STR),
      kind: i.kind,
      chapter: i.chapter === null ? null : String(i.chapter).slice(0, MAX_STR),
    }));
  const bt = document.getElementById('card-books-title');
  const bmeta = document.getElementById('card-books-meta');
  const bitems = document.getElementById('card-books-items');
  const bnote = document.getElementById('card-books-note');
  if (!bt || !bitems) return;
  bt.textContent = 'Bookshelf · Books (YAWYR shared shelf)';
  if (bmeta) bmeta.textContent = `${items.length} entr${items.length === 1 ? 'y' : 'ies'} from the shared YAWYR shelf`;
  bitems.textContent = '';
  for (const i of items) {
    const li = document.createElement('li');
    li.className = 'card-list-item';
    const ch = i.chapter === null ? '' : ` · latest ${i.chapter}`;
    li.textContent = `${i.title} (${i.kind})${ch}`;
    bitems.append(li);
  }
  if (bnote) {
    bnote.textContent = '';
    if (typeof data.updatedAt === 'string' && data.updatedAt) {
      const span = document.createElement('span');
      span.textContent = `Shared YAWYR shelf · updated ${String(data.updatedAt).slice(0, 10)}`;
      bnote.append(span);
    }
  }
}
