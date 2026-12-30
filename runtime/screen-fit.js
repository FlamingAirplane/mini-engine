// Screen fit for an exported game (settings.screen in the scene): the pure parts, so they can be
// tested without a page. The standalone page (standalone.js) does the DOM work with these.

/**
 * The defaults when a scene has no `screen` setting, or only some of its keys. `aspect` is null
 * until the author gives the game's shape (width divided by height): without it the picture fills
 * the window and no turn notice is shown.
 */
export const SCREEN_DEFAULTS = Object.freeze({ fit: 'fill', aspect: null, fullscreen: false, turnNotice: true });

/** The shape used for 'keep' when the author has not given one. */
export const DEFAULT_KEEP_ASPECT = 16 / 9;

/** The screen settings with the defaults filled in. Bad values fall back to the defaults. */
export function screenOf(settings) {
  const given = settings?.screen ?? {};
  const screen = { ...SCREEN_DEFAULTS };
  if (given.fit === 'fill' || given.fit === 'keep') screen.fit = given.fit;
  if (Number.isFinite(given.aspect) && given.aspect >= 0.2 && given.aspect <= 5) screen.aspect = given.aspect;
  if (typeof given.fullscreen === 'boolean') screen.fullscreen = given.fullscreen;
  if (typeof given.turnNotice === 'boolean') screen.turnNotice = given.turnNotice;
  return screen;
}

/**
 * The largest box with the given width / height ratio that fits in the window, centred.
 * Returns { width, height, left, top } in the same units as the window.
 */
export function fitBox(windowWidth, windowHeight, aspect) {
  const width = Math.max(1, windowWidth);
  const height = Math.max(1, windowHeight);
  let boxWidth = width;
  let boxHeight = width / aspect;
  if (boxHeight > height) {
    boxHeight = height;
    boxWidth = height * aspect;
  }
  return { width: boxWidth, height: boxHeight, left: (width - boxWidth) / 2, top: (height - boxHeight) / 2 };
}

/** A wide game (wider than tall) on a window that is taller than wide: the phone should be turned. */
export function needsTurn(aspect, windowWidth, windowHeight) {
  return aspect > 1 && windowHeight > windowWidth;
}

/**
 * The full-screen button's look. Its tap area is at least 44 px square, the smallest that is
 * comfortable with a finger.
 */
export const BUTTON_STYLE = 'position:absolute;right:12px;bottom:12px;z-index:2;font:14px system-ui,sans-serif;'
  + 'min-width:44px;min-height:44px;box-sizing:border-box;padding:8px 12px;border-radius:6px;'
  + 'border:1px solid #e8eefc;background:#0b0e14;color:#e8eefc;cursor:pointer;';

/**
 * Turns full screen on, or off when it is on. The browser may refuse (no tap came first, or the
 * page sits in a frame that does not allow it), and that is not an error for the game: the page
 * stays as it is. `root` is the element to show full screen, `doc` the page's document.
 */
export async function toggleFullscreen(root, doc) {
  try {
    if (doc.fullscreenElement) await doc.exitFullscreen?.();
    else await root.requestFullscreen?.();
  } catch {
    // Refused. Nothing to show: the picture stays in the window.
  }
}
