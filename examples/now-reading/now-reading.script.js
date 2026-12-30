// Now reading: shows the manga or light novel you read most recently on AniList.
// Reads a public AniList list (no key, no login). Stays quiet when the name is still the
// placeholder, offline, private, or the list is empty. Edit "AniList username" in the editor.

const ENDPOINT = 'https://graphql.anilist.co';
const PLACEHOLDER = 'your-anilist-name';
const QUERY = `query ($user: String) {
  MediaListCollection(userName: $user, type: MANGA, status: CURRENT) {
    lists { entries { progress updatedAt media { title { romaji english userPreferred } coverImage { large } } } }
  }
}`;
const WIDTH = 512;
const HEIGHT = 256;
const TEN_MINUTES = 10 * 60 * 1000;

/** The entry with the newest updatedAt across all lists, or null. */
function newestEntry(data) {
  let best = null;
  for (const list of data?.MediaListCollection?.lists ?? []) {
    for (const entry of list?.entries ?? []) {
      if (best === null || Number(entry?.updatedAt) > Number(best.updatedAt)) best = entry;
    }
  }
  return best;
}

/**
 * `text` as lines no wider than `maxWidth`, at most `maxLines` of them. Words are split on spaces;
 * a word too wide for a line (or a title with no spaces, as in Japanese) is cut by characters.
 * When the text does not fit, the last line ends with "...".
 */
function wrapLines(ctx, text, maxWidth, maxLines) {
  const fits = (s) => ctx.measureText(s).width <= maxWidth;
  const words = String(text).split(/\s+/).filter(Boolean);
  const lines = [];
  let line = '';
  for (const word of words) {
    const joined = line ? `${line} ${word}` : word;
    if (fits(joined)) {
      line = joined;
      continue;
    }
    if (line) lines.push(line);
    line = '';
    for (const ch of Array.from(word)) {
      if (line === '' || fits(line + ch)) {
        line += ch;
      } else {
        lines.push(line);
        line = ch;
      }
    }
  }
  if (line) lines.push(line);
  if (lines.length <= maxLines) return lines;

  const out = lines.slice(0, maxLines);
  let last = out[maxLines - 1];
  while (last.length > 0 && !fits(`${last}...`)) last = Array.from(last).slice(0, -1).join('');
  out[maxLines - 1] = `${last.trimEnd()}...`;
  return out;
}

class NowReading extends Script {
  title = '';
  chapter = 0;
  cover = null; // an Image, once it has loaded from AniList's picture server
  coverSrc = null; // the address the cover belongs to: a late load for another book is ignored

  onStart() {
    this.screen.draw((ctx) => this.paint(ctx));
    const name = String(this.settings.username ?? '').trim();
    if (name === '' || name === PLACEHOLDER) return; // quiet: nothing to read yet
    this.read(name);
    setInterval(() => this.read(name), TEN_MINUTES); // stops at Stop, like every script timer
  }

  read(name) {
    fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ query: QUERY, variables: { user: name } }),
    })
      .then((response) => (response.ok ? response.json() : null))
      .then((json) => this.show(newestEntry(json?.data)), () => {}); // offline or blocked: keep what was shown before
  }

  show(entry) {
    if (!entry) return; // private, empty or unknown user: stay quiet
    const media = entry.media ?? {};
    const titles = media.title ?? {};
    this.title = String(titles.userPreferred ?? titles.english ?? titles.romaji ?? '');
    const progress = Math.floor(Number(entry.progress));
    this.chapter = progress > 0 ? progress : 0;
    const large = media.coverImage?.large;
    const src = typeof large === 'string' && large.startsWith('https://') ? large : null;
    if (src === this.coverSrc) return; // the same book's cover, already loaded or loading
    this.coverSrc = src; // a new book: its cover replaces the old one, or none is shown
    this.cover = null;
    if (src === null || typeof Image !== 'function') return;
    const image = new Image();
    image.crossOrigin = 'anonymous'; // a picture without this would block the screen; on error the cover stays off
    image.onload = () => { if (this.coverSrc === src) this.cover = image; };
    // A failed picture forgets its address, so the next refresh asks for it again.
    image.onerror = () => { if (this.coverSrc === src) this.coverSrc = null; };
    image.src = src;
  }

  paint(ctx) {
    ctx.fillStyle = '#1d2030';
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#9aa3c7';
    ctx.font = '600 22px sans-serif';
    ctx.fillText('NOW READING', 24, 20);
    if (!this.title) return;

    const box = { x: 24, y: 60, w: 150, h: 176 };
    if (this.cover) {
      const scale = Math.min(box.w / this.cover.width, box.h / this.cover.height);
      const w = this.cover.width * scale;
      const h = this.cover.height * scale;
      ctx.drawImage(this.cover, box.x + (box.w - w) / 2, box.y + (box.h - h) / 2, w, h);
    }

    const textX = 200;
    const maxWidth = WIDTH - textX - 24;
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 32px sans-serif';
    wrapLines(ctx, this.title, maxWidth, 3).forEach((line, i) => ctx.fillText(line, textX, 60 + i * 40));

    if (this.chapter > 0) {
      ctx.fillStyle = '#ffd166';
      ctx.font = '600 26px sans-serif';
      ctx.fillText(`Chapter ${this.chapter}`, textX, HEIGHT - 52);
    }
  }
}
