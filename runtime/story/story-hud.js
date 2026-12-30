// Plain DOM dialogue and choice HUD for Mini Engine Ink stories (no three.js).
// Supports 'bottom', 'side', and 'none' layouts with accessible controls and touch-friendly targets.

const STYLE = `
.me-story-hud{position:fixed;z-index:12;font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#e8eefc;box-sizing:border-box}
.me-story-hud[hidden]{display:none}
.me-story-hud--bottom{left:50%;bottom:16px;transform:translateX(-50%);width:min(760px,calc(100vw - 24px));max-height:60dvh;display:flex;flex-direction:column}
.me-story-hud--bottom .me-story-card{min-height:0}
.me-story-hud--bottom .me-story-picture{max-height:24dvh}
.me-story-hud--side{top:16px;right:16px;bottom:16px;width:min(380px,90vw)}
@media (max-width:640px){.me-story-hud--side{top:auto;left:12px;right:12px;bottom:12px;width:auto;max-height:55dvh}}
.me-story-card{display:flex;flex-direction:column;gap:10px;max-height:100%;padding:14px 16px;border-radius:12px;background:rgba(17,21,29,.94);border:1px solid #2a3140;box-shadow:0 8px 28px rgba(0,0,0,.5);overflow:auto}
.me-story-head{display:flex;align-items:center;gap:10px}
.me-story-portrait{width:40px;height:40px;border-radius:8px;object-fit:cover;background:#1c2330;flex-shrink:0}
.me-story-picture{display:block;width:100%;max-height:40vh;object-fit:contain;border-radius:8px;margin:0 0 8px}
.me-story-speaker{margin:0;font-size:1rem;font-weight:700;letter-spacing:.01em;flex:1}
.me-story-close{min-width:44px;min-height:44px;padding:0 12px;border-radius:8px;border:1px solid #3a4256;background:#1c2330;color:inherit;font:inherit;cursor:pointer}
.me-story-text{margin:0;white-space:pre-line}
.me-story-choices{display:flex;flex-direction:column;gap:8px;margin:0;padding:4px 0 0;list-style:none;position:sticky;bottom:0;background:rgba(17,21,29,.94)}
.me-story-choice{width:100%;min-height:44px;padding:8px 12px;border-radius:8px;border:1px solid #3a4256;background:#1c2330;color:#e8eefc;font:inherit;text-align:left;cursor:pointer}
.me-story-choice:hover,.me-story-close:hover{background:#263044}
@media (prefers-reduced-motion:reduce){.me-story-hud *{transition:none!important;animation:none!important}}
`;

const STOPPED_EVENTS = ['pointerdown', 'pointermove', 'wheel', 'touchstart', 'touchmove'];

function el(doc, tag, { className, text, attrs = {} } = {}, ...children) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  node.append(...children);
  return node;
}

/**
 * Mounts the story dialogue & choice HUD into `root`.
 * @param {object} options
 * @param {HTMLElement} options.root
 * @param {object} options.runner Story runner from createStoryRunner
 * @param {(assetId: string) => string|null} [options.resolvePortrait]
 */
export function createStoryHud({ root, runner, resolvePortrait = () => null }) {
  const doc = root.ownerDocument ?? globalThis.document;
  let mode = runner.hud ?? 'bottom';

  const portrait = el(doc, 'img', { className: 'me-story-portrait', attrs: { alt: '', hidden: '' } });
  const speakerEl = el(doc, 'p', { className: 'me-story-speaker' });
  const closeBtn = el(doc, 'button', { className: 'me-story-close', text: 'Close', attrs: { type: 'button', 'aria-label': 'Close story' } });
  const head = el(doc, 'div', { className: 'me-story-head' }, portrait, speakerEl, closeBtn);
  const picture = el(doc, 'img', { className: 'me-story-picture', attrs: { alt: '', hidden: '' } });
  const textEl = el(doc, 'p', { className: 'me-story-text' });
  const choicesEl = el(doc, 'ul', { className: 'me-story-choices' });
  const card = el(doc, 'div', { className: 'me-story-card' }, head, picture, textEl, choicesEl);

  const container = el(doc, 'section', {
    className: `me-story-hud me-story-hud--${mode === 'side' ? 'side' : 'bottom'}`,
    attrs: { role: 'region', 'aria-label': 'Story dialogue', 'aria-live': 'polite', hidden: '' },
  }, card);
  const host = el(doc, 'div', { className: 'me-story' }, el(doc, 'style', { text: STYLE }), container);
  root.append(host);

  for (const type of STOPPED_EVENTS) container.addEventListener(type, (e) => e.stopPropagation());
  closeBtn.addEventListener('click', () => runner.stop());

  function update(state) {
    mode = state.hud ?? mode;
    if (mode === 'none' || !state.active || (!state.text && state.choices.length === 0)) {
      container.hidden = true;
      return;
    }
    container.className = `me-story-hud me-story-hud--${mode === 'side' ? 'side' : 'bottom'}`;
    container.hidden = false;

    if (state.speaker) {
      speakerEl.textContent = state.speaker.name;
      speakerEl.style.color = state.speaker.color ?? '';
      speakerEl.hidden = false;
      const uri = state.speaker.portrait ? resolvePortrait(state.speaker.portrait) : null;
      if (uri) {
        portrait.src = uri;
        portrait.alt = state.speaker.name;
        portrait.hidden = false;
      } else {
        portrait.removeAttribute('src');
        portrait.hidden = true;
      }
      head.hidden = false;
    } else {
      speakerEl.textContent = '';
      speakerEl.hidden = true; // narration: no speaker label
      portrait.hidden = true;
      head.hidden = !state.ended;
    }

    const picUri = state.image ? resolvePortrait(state.image) : null;
    if (picUri) {
      picture.src = picUri;
      picture.hidden = false;
    } else {
      picture.removeAttribute('src');
      picture.hidden = true;
    }

    textEl.textContent = state.text;
    textEl.hidden = !state.text;

    choicesEl.replaceChildren();
    for (const choice of state.choices) {
      const btn = el(doc, 'button', {
        className: 'me-story-choice',
        text: choice.text,
        attrs: { type: 'button' },
      });
      btn.addEventListener('click', () => runner.choose(choice.index));
      choicesEl.append(el(doc, 'li', {}, btn));
    }
    // Lines of another speaker wait behind Next; the last part of the story ends with Continue.
    if (state.choices.length === 0 && (state.canContinue || state.ended)) {
      const nextBtn = el(doc, 'button', {
        className: 'me-story-choice',
        text: state.canContinue ? 'Next' : 'Continue',
        attrs: { type: 'button' },
      });
      // Continue on the last line ends the story through continue(), which keeps the voices still queued.
      nextBtn.addEventListener('click', () => runner.continue());
      choicesEl.append(el(doc, 'li', {}, nextBtn));
    }
  }

  const off = runner.on('update', update);
  update(runner.state);

  return {
    setHud(next) {
      mode = next;
      update({ ...runner.state, hud: next });
    },
    dispose() {
      off();
      host.remove();
    },
  };
}
