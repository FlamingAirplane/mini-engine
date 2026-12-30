// The room's side panels and the labels for screen readers, drawn with plain DOM (no three.js).
// Built into runtime/dist/mini-engine.ui.js. A page carries it only for scenes that need it (core/ui-parts.js).
//
//   createPanelView({ root, controller }) -> { dispose() }
//
// The controller (panel-controller.js) holds the state; this file only shows it and sends presses back.

import { isSafePanelUrl } from '../../core/panel-schema.js';

const STYLE = `
.me-ui-labels{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.me-ui-labels:focus-within{position:fixed;left:8px;top:8px;width:auto;height:auto;clip:auto;z-index:20;display:flex;flex-wrap:wrap;gap:6px;padding:6px;border-radius:8px;background:rgba(11,14,20,.92)}
.me-ui-status{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.me-ui-panel{position:fixed;z-index:10;top:0;right:0;bottom:0;width:min(400px,90vw);display:flex;flex-direction:column;background:#11151d;color:#e8eefc;box-shadow:-4px 0 18px rgba(0,0,0,.45);font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;box-sizing:border-box}
.me-ui-panel[hidden]{display:none}
@media (max-width:640px){.me-ui-panel{top:auto;left:0;width:auto;max-height:85dvh;border-radius:14px 14px 0 0}}
.me-ui-head{position:sticky;top:0;display:flex;align-items:center;gap:8px;padding:8px 12px;background:#11151d;border-bottom:1px solid #2a3140}
.me-ui-head h2{flex:1;margin:0;font-size:1.1rem;line-height:1.3}
.me-ui-button{min-width:44px;min-height:44px;padding:0 12px;border-radius:8px;border:1px solid #3a4256;background:#1c2330;color:inherit;font:inherit;cursor:pointer}
.me-ui-button[aria-pressed="true"]{background:#2b3a5c}
.me-ui-body{overflow:auto;padding:12px;flex:1;min-height:0}
.me-ui-text{margin:0 0 12px;white-space:pre-line}
.me-ui-items{list-style:none;margin:0;padding:0}
.me-ui-items li{padding:10px 0;border-bottom:1px solid #222a38}
.me-ui-items p{margin:4px 0 0;color:#b9c4d8}
.me-ui-items a{display:inline-flex;align-items:center;min-height:44px;color:#9ccfff}
.me-ui-label{min-width:44px;min-height:44px;padding:0 12px;border-radius:8px;border:1px solid #3a4256;background:#1c2330;color:#e8eefc;font:inherit;cursor:pointer}
@media (prefers-reduced-motion:reduce){.me-ui *{transition:none!important;animation:none!important}}
`;

// Presses inside the drawer must not reach the game's own mouse, touch or wheel handling.
const STOPPED_EVENTS = ['pointerdown', 'pointermove', 'wheel', 'touchstart', 'touchmove'];

function element(doc, tag, { className, text, attrs = {} } = {}, ...children) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text; // never as HTML: names and text come from the scene
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
  node.append(...children);
  return node;
}

/**
 * Draws the side panel and the hotspot labels into `root`.
 * @param {{ root: HTMLElement, controller: object }} options
 */
export function createPanelView({ root, controller }) {
  const doc = root.ownerDocument ?? globalThis.document;

  const labels = element(doc, 'nav', { className: 'me-ui-labels', attrs: { 'aria-label': 'Room hotspots' } });
  for (const hotspot of controller.state.hotspots) {
    const button = element(doc, 'button', { className: 'me-ui-label', text: hotspot.label, attrs: { type: 'button' } });
    button.addEventListener('click', () => controller.activateHotspot(hotspot.id));
    labels.append(button);
  }

  const status = element(doc, 'div', { className: 'me-ui-status', attrs: { role: 'status', 'aria-live': 'polite' } });
  const title = element(doc, 'h2', { attrs: { id: 'me-ui-title', tabindex: '-1' } });
  const pauseButton = element(doc, 'button', { className: 'me-ui-button', attrs: { type: 'button', 'aria-pressed': 'false' } });
  const closeButton = element(doc, 'button', { className: 'me-ui-button', text: 'Close', attrs: { type: 'button', 'aria-label': 'Close panel' } });
  const header = element(doc, 'header', { className: 'me-ui-head' }, title, pauseButton, closeButton);
  const body = element(doc, 'div', { className: 'me-ui-body' });
  const panel = element(doc, 'aside', {
    className: 'me-ui-panel',
    attrs: { role: 'dialog', 'aria-modal': 'false', 'aria-labelledby': 'me-ui-title', hidden: '' },
  }, header, body);
  const host = element(doc, 'div', { className: 'me-ui' }, element(doc, 'style', { text: STYLE }), labels, status, panel);
  root.append(host);

  let shownId = null; // the panel now drawn
  let focusBefore = null; // where the keyboard was before the drawer opened

  // A finger tap that opens the drawer can end in a click on whatever now lies under the finger (a "ghost click"),
  // for example on Pause. So a mouse or touch click counts only if its press also began in the open drawer.
  // A click from the keyboard or a screen reader has detail 0 and always counts.
  let pressedInside = false;
  panel.addEventListener('pointerdown', () => { pressedInside = true; }, true);
  panel.addEventListener('click', (event) => {
    if (event.detail === 0 || pressedInside) return;
    event.preventDefault();
    event.stopPropagation();
  }, true);

  pauseButton.addEventListener('click', () => controller.togglePause());
  closeButton.addEventListener('click', () => controller.closePanel());
  for (const type of STOPPED_EVENTS) panel.addEventListener(type, (event) => event.stopPropagation());

  // Escape closes the drawer from anywhere on the page, and does nothing else.
  const onKey = (event) => {
    if (event.key !== 'Escape' || shownId === null) return;
    event.preventDefault();
    event.stopPropagation();
    controller.closePanel();
  };
  doc.addEventListener('keydown', onKey, true);

  function renderBody(data) {
    body.replaceChildren();
    title.textContent = data?.title ?? data?.label ?? '';
    if (!data) return;
    if (data.text) body.append(element(doc, 'p', { className: 'me-ui-text', text: data.text }));
    if (data.items?.length) {
      const list = element(doc, 'ul', { className: 'me-ui-items' });
      for (const item of data.items) {
        const row = element(doc, 'li', {}, element(doc, 'strong', { text: item.title }));
        if (item.note) row.append(element(doc, 'p', { text: item.note }));
        if (item.url && isSafePanelUrl(item.url)) {
          row.append(element(doc, 'a', {
            text: item.linkLabel ?? item.url,
            attrs: { href: item.url, target: '_blank', rel: 'noopener noreferrer' },
          }));
        }
        list.append(row);
      }
      body.append(list);
    }
  }

  function update(state) {
    const id = state.open?.id ?? null;
    if (id !== shownId) {
      if (id !== null && shownId === null) focusBefore = doc.activeElement;
      shownId = id;
      pressedInside = false;
      renderBody(state.open?.panel ?? null);
      panel.hidden = id === null;
      if (id !== null) title.focus?.({ preventScroll: true });
      else if (focusBefore?.isConnected) {
        focusBefore.focus?.({ preventScroll: true });
        focusBefore = null;
      }
    }
    pauseButton.textContent = state.paused ? 'Resume' : 'Pause';
    pauseButton.setAttribute('aria-pressed', String(state.paused));
    if (status.textContent !== state.announcement) status.textContent = state.announcement;
  }

  const stopListening = controller.subscribe(update);
  update(controller.state);

  return {
    dispose() {
      stopListening();
      doc.removeEventListener('keydown', onKey, true);
      host.remove();
    },
  };
}
