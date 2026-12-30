// The menu or pause screen laid over the game: plain DOM, no three.js, no blur.
// The player holds the state (game.showMenu in scripts); this file only draws it and sends a choice back.
//
//   createMenuView({ root, onChoose }) -> { show(menu), hide(), dispose() }
//
// Buttons are real <button>s, so the keyboard and screen readers work. Escape picks the item with resume: true.

const STYLE = `
.me-menu{position:absolute;inset:0;z-index:30;display:flex;align-items:center;justify-content:center;padding:16px;box-sizing:border-box;background:rgba(5,7,12,.72);font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#e8eefc}
.me-menu[hidden]{display:none}
.me-menu-box{width:min(360px,100%);display:flex;flex-direction:column;gap:10px;padding:18px;border-radius:12px;background:#11151d;box-shadow:0 8px 28px rgba(0,0,0,.5)}
.me-menu-box h2{margin:0 0 6px;font-size:1.25rem;line-height:1.3;text-align:center}
.me-menu-button{min-height:44px;padding:0 12px;border-radius:8px;border:1px solid #3a4256;background:#1c2330;color:inherit;font:inherit;cursor:pointer}
.me-menu-button:focus-visible{outline:3px solid #9ccfff;outline-offset:2px}
@media (prefers-reduced-motion:reduce){.me-menu *{transition:none!important;animation:none!important}}
`;

// Presses and keys on the menu must not reach the game's own input.
const STOPPED_EVENTS = ['pointerdown', 'pointerup', 'pointermove', 'wheel', 'touchstart', 'touchmove', 'keydown', 'keyup'];

/**
 * @param {{ root: HTMLElement, onChoose: (index: number) => void }} options
 */
export function createMenuView({ root, onChoose }) {
  const doc = root.ownerDocument ?? globalThis.document;
  const host = doc.createElement('div');
  host.className = 'me-menu';
  host.hidden = true;
  const style = doc.createElement('style');
  style.textContent = STYLE;
  const box = doc.createElement('div');
  box.className = 'me-menu-box';
  const title = doc.createElement('h2');
  title.id = 'me-menu-title';
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  box.setAttribute('aria-labelledby', 'me-menu-title');
  box.append(title);
  host.append(style, box);
  root.append(host);

  let resumeIndex = -1;
  const buttons = [];

  const onKey = (event) => {
    if (event.key !== 'Escape' || resumeIndex < 0) return;
    event.preventDefault();
    onChoose(resumeIndex);
  };
  for (const type of STOPPED_EVENTS) host.addEventListener(type, (event) => event.stopPropagation());
  host.addEventListener('keydown', onKey);

  return {
    show(menu) {
      title.textContent = menu.title;
      buttons.length = 0;
      resumeIndex = menu.items.findIndex((item) => item.resume === true);
      box.querySelectorAll('.me-menu-button').forEach((node) => node.remove());
      menu.items.forEach((item, index) => {
        const button = doc.createElement('button');
        button.type = 'button';
        button.className = 'me-menu-button';
        button.textContent = item.label; // never as HTML: labels come from the scene
        button.addEventListener('click', () => onChoose(index));
        buttons.push(button);
        box.append(button);
      });
      host.hidden = false;
      buttons[0]?.focus?.({ preventScroll: true });
    },
    hide() {
      host.hidden = true;
      buttons.length = 0;
    },
    dispose() {
      host.remove();
    },
  };
}
