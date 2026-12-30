// Keyboard, mouse, touch, and the on-screen stick and button for phones.
// Play mode makes one per game and removes it on Stop. Browser events are collected as they
// come; beginFrame() turns them into the state scripts read, so a quick tap is never missed.

const CLICK_SLOP = 10; // a press that moves less than this many pixels is a click
const MAX_CLICKS = 8;
const DEAD_ZONE = 0.15;
const STICK_SIZE = 120;
const KNOB_SIZE = 54;
const BUTTON_SIZE = 72;
const EDGE = 24;
// The stick counts as an arrow key from here on, and lets go a little earlier, so that it never flickers.
const STICK_PRESS = 0.5;
const STICK_RELEASE = 0.4;

const ALIASES = {
  ' ': 'space',
  spacebar: 'space',
  control: 'ctrl',
  esc: 'escape',
  return: 'enter',
};
const ARROWS = { arrowup: 'up', arrowdown: 'down', arrowleft: 'left', arrowright: 'right' };
const STICK_KEYS = {
  left: { code: 'on-screen-stick-left', names: ['left'] },
  right: { code: 'on-screen-stick-right', names: ['right'] },
  up: { code: 'on-screen-stick-up', names: ['up'] },
  down: { code: 'on-screen-stick-down', names: ['down'] },
};

/** Every name a key answers to: what it types, and its place on the keyboard. */
function namesOf(event) {
  const names = new Set();
  const code = String(event.code ?? '').toLowerCase();
  let key = String(event.key ?? '').toLowerCase();
  key = ALIASES[key] ?? key;
  if (key && key !== 'unidentified' && key !== 'dead' && key !== 'process') names.add(key);
  if (code) names.add(code);
  if (ARROWS[code] ?? ARROWS[key]) names.add(ARROWS[code] ?? ARROWS[key]);
  if (/^(digit|numpad)\d$/.test(code)) names.add(code.slice(-1));
  // On a layout without Latin letters, 'w' means the key in that place.
  if (/^key[a-z]$/.test(code) && !/^[a-z]$/.test(key)) names.add(code[3]);
  return names;
}

function isTyping(target) {
  if (!target || typeof target !== 'object') return false;
  if (target.isContentEditable) return true;
  const tag = String(target.tagName ?? '').toLowerCase();
  return tag === 'textarea' || tag === 'select' || tag === 'input';
}

/**
 * @param {object} options
 * @param {HTMLCanvasElement} options.canvas
 * @param {() => void} [options.onGesture] called inside every key press, click and tap (to start sound)
 */
export function createInput({ canvas, onGesture, win = globalThis.window, doc = globalThis.document }) {
  const listeners = [];
  const keys = new Map(); // name -> state
  const keyList = []; // the same states, for a loop without an iterator
  const asked = new Map(); // what a script wrote -> state
  const held = new Map(); // physical key -> the states it pressed, so a changed Shift leaves nothing stuck
  let enabled = true;

  const pointer = { x: 0, y: 0, nx: 0, ny: 0, dx: 0, dy: 0, down: false, pressed: false, released: false };
  const live = { id: null, finger: false, isDown: false, x: 0, y: 0, seen: false, pressed: false, released: false, startX: 0, startY: 0, travel: 0 };
  const clicks = Array.from({ length: MAX_CLICKS }, () => ({ nx: 0, ny: 0 }));
  let clickCount = 0;
  let pressListener = null; // see setPressListener

  let touch = win?.matchMedia?.('(pointer: coarse)')?.matches ?? false;
  let wantsStick = false;
  let wantsButton = false;
  let stick = null;
  let button = null;
  let disposed = false;

  function listen(target, type, fn, options) {
    target.addEventListener(type, fn, options);
    listeners.push([target, type, fn, options]);
  }

  // --- keys ----------------------------------------------------------------

  function stateFor(name) {
    let state = keys.get(name);
    if (!state) {
      state = { count: 0, wasPressed: false, wasReleased: false, down: false, pressed: false, released: false };
      keys.set(name, state);
      keyList.push(state);
    }
    return state;
  }

  function press(code, names) {
    if (held.has(code)) return;
    const states = [];
    for (const name of names) {
      const state = stateFor(name);
      if (state.count === 0) state.wasPressed = true;
      state.count += 1;
      states.push(state);
    }
    held.set(code, states);
    pressListener?.(code);
  }

  function release(code) {
    const states = held.get(code);
    if (!states) return;
    held.delete(code);
    for (const state of states) {
      state.count -= 1;
      if (state.count === 0) state.wasReleased = true;
    }
  }

  function releaseAll() {
    for (const code of [...held.keys()]) release(code);
    if (live.isDown) {
      live.isDown = false;
      live.released = true;
    }
    live.id = null;
    stick?.let();
    button?.let();
  }

  function onKeyDown(event) {
    if (!enabled) return;
    onGesture?.();
    if (isTyping(event.target)) return;
    const names = namesOf(event);
    // Keep the page from scrolling, but leave browser shortcuts alone.
    if (!event.ctrlKey && !event.metaKey && (names.has('space') || names.has('up') || names.has('down')
      || names.has('left') || names.has('right'))) event.preventDefault();
    if (!event.repeat) press(event.code || event.key, names);
  }

  function onKeyUp(event) {
    if (!enabled) return;
    release(event.code || event.key);
    // While Cmd is held, macOS never says that other keys went up.
    if (event.key === 'Meta') releaseAll();
  }

  // --- pointer -------------------------------------------------------------

  function place(event) {
    const rect = canvas.getBoundingClientRect();
    live.x = event.clientX - rect.left;
    live.y = event.clientY - rect.top;
    pointer.width = rect.width || 1;
    pointer.height = rect.height || 1;
    if (!live.seen) {
      // The first event is a place, not a movement.
      live.seen = true;
      pointer.x = live.x;
      pointer.y = live.y;
    }
  }

  function onPointerDown(event) {
    if (!enabled) return;
    if (event.pointerType === 'touch') {
      if (!touch) {
        touch = true;
        showControls();
      }
      if (live.id !== null) return; // only the first finger
      live.seen = false; // a finger jumps to a new place; that is not a movement
    }
    if (event.button !== 0) return;
    place(event);
    live.id = event.pointerId;
    live.finger = event.pointerType === 'touch';
    live.isDown = true;
    live.pressed = true;
    live.startX = live.x;
    live.startY = live.y;
    live.travel = 0;
    try {
      canvas.setPointerCapture?.(event.pointerId);
    } catch {
      // The pointer is already gone; its "up" still reaches the window.
    }
  }

  function onPointerMove(event) {
    if (!enabled) return;
    if (live.id !== null && event.pointerId !== live.id) return;
    if (live.id === null && event.target !== canvas) return;
    place(event);
    if (live.isDown) live.travel = Math.max(live.travel, Math.hypot(live.x - live.startX, live.y - live.startY));
  }

  function onPointerUp(event) {
    if (!enabled) return;
    if (event.pointerId !== live.id || (event.type === 'pointerup' && event.button !== 0)) return;
    if (event.type === 'pointerup') place(event);
    live.id = null;
    if (!live.isDown) return;
    live.isDown = false;
    live.released = true;
    if (event.type === 'pointerup' && live.travel < CLICK_SLOP && clickCount < MAX_CLICKS) {
      const click = clicks[clickCount++];
      click.nx = (live.x / pointer.width) * 2 - 1;
      click.ny = 1 - (live.y / pointer.height) * 2;
    }
  }

  // --- lost releases --------------------------------------------------------

  // A phone browser can fail to say that a finger went up (reported on an iPhone). A control that
  // waits for it would stay held, so the window is asked too.

  /** No finger that was holding something is on the screen any more: let go of all of it. */
  function letFingers() {
    if (stick?.finger) stick.let();
    if (button?.finger) button.let();
    if (live.finger && live.id !== null) {
      live.id = null;
      if (live.isDown) {
        live.isDown = false;
        live.released = true; // no click: where it was lifted is not known
      }
    }
  }

  // The primary touch is the only finger on the screen, so whatever an older one holds is left over.
  function onFirstFinger(event) {
    if (event.pointerType === 'touch' && event.isPrimary) letFingers();
  }

  function onTouchesGone(event) {
    if (event.touches?.length === 0) letFingers();
  }

  /** The control's own listeners miss a release that lands elsewhere. */
  function onPadUp(event) {
    if (stick && stick.id === event.pointerId) stick.let();
    if (button && button.id === event.pointerId) button.let();
  }

  // --- on-screen stick and button ------------------------------------------

  function makePad(size, side, round) {
    const element = doc.createElement('div');
    element.setAttribute('aria-hidden', 'true');
    element.dataset.miniEngine = round;
    element.style.cssText = `position:fixed;box-sizing:border-box;width:${size}px;height:${size}px;border-radius:50%;`
      + 'border:2px solid rgba(255,255,255,.75);background:rgba(20,26,40,.35);z-index:5;'
      + 'touch-action:none;user-select:none;-webkit-user-select:none;-webkit-tap-highlight-color:transparent;';
    const position = () => {
      const rect = canvas.getBoundingClientRect();
      element.style.left = `${side === 'left' ? rect.left + EDGE : rect.right - EDGE - size}px`;
      element.style.top = `${rect.bottom - EDGE - size}px`;
    };
    position();
    (canvas.parentElement ?? doc.body).appendChild(element);
    return { element, position };
  }

  function makeStick() {
    const pad = makePad(STICK_SIZE, 'left', 'stick');
    const knob = doc.createElement('div');
    const middle = (STICK_SIZE - KNOB_SIZE) / 2 - 2;
    knob.style.cssText = `position:absolute;left:${middle}px;top:${middle}px;width:${KNOB_SIZE}px;height:${KNOB_SIZE}px;`
      + 'border-radius:50%;background:rgba(255,255,255,.8);pointer-events:none;';
    pad.element.appendChild(knob);
    const reach = STICK_SIZE / 2;
    const self = { ...pad, x: 0, y: 0, id: null, finger: false, let: null };
    self.let = () => {
      self.id = null;
      self.x = 0;
      self.y = 0;
      knob.style.transform = '';
      release(STICK_KEYS.left.code);
      release(STICK_KEYS.right.code);
      release(STICK_KEYS.up.code);
      release(STICK_KEYS.down.code);
    };
    const push = ({ code, names }, amount) => {
      if (amount >= STICK_PRESS) press(code, names);
      else if (amount < STICK_RELEASE) release(code);
    };
    const move = (event) => {
      if (event.pointerId !== self.id) return;
      const rect = pad.element.getBoundingClientRect();
      let x = (event.clientX - rect.left - rect.width / 2) / reach;
      let y = (event.clientY - rect.top - rect.height / 2) / reach;
      const length = Math.hypot(x, y);
      if (length > 1) {
        x /= length;
        y /= length;
      }
      knob.style.transform = `translate(${x * (reach - KNOB_SIZE / 2)}px, ${y * (reach - KNOB_SIZE / 2)}px)`;
      const still = length < DEAD_ZONE;
      self.x = still ? 0 : x;
      self.y = still ? 0 : -y;
      push(STICK_KEYS.left, -self.x);
      push(STICK_KEYS.right, self.x);
      push(STICK_KEYS.up, self.y);
      push(STICK_KEYS.down, -self.y);
    };
    capture(pad.element, self, move, move, self.let);
    return self;
  }

  function makeButton() {
    const pad = makePad(BUTTON_SIZE, 'right', 'button');
    const self = { ...pad, id: null, finger: false, let: null };
    const names = ['space'];
    self.let = () => {
      self.id = null;
      pad.element.style.background = 'rgba(20,26,40,.35)';
      release('on-screen-button');
    };
    capture(pad.element, self, () => {
      pad.element.style.background = 'rgba(255,255,255,.55)';
      press('on-screen-button', names);
    }, null, self.let);
    return self;
  }

  // One finger owns a control from its first touch until it lifts, wherever it slides. A new
  // touch takes the control over: the old finger may be long gone without the browser saying so.
  function capture(element, self, down, move, up) {
    element.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      if (!enabled) return;
      if (self.id !== null) up();
      self.id = event.pointerId;
      self.finger = event.pointerType === 'touch';
      try {
        element.setPointerCapture?.(event.pointerId);
      } catch {
        // Not captured: it still works while the finger stays on the control.
      }
      down(event);
    });
    if (move) element.addEventListener('pointermove', move);
    const end = (event) => {
      if (event.pointerId === self.id) up();
    };
    element.addEventListener('pointerup', end);
    element.addEventListener('pointercancel', end);
    element.addEventListener('lostpointercapture', end);
    element.addEventListener('contextmenu', (event) => event.preventDefault());
  }

  function showControls() {
    if (disposed || !touch || !doc) return;
    if (wantsStick) stick ??= makeStick();
    if (wantsButton) button ??= makeButton();
  }

  function placeControls() {
    stick?.position();
    button?.position();
  }

  // --- what scripts use ----------------------------------------------------

  /** Is the key held down? when: 'pressed' or 'released' for the frame in which that happened. */
  function key(name, when) {
    let state = asked.get(name);
    if (!state) {
      const text = String(name).toLowerCase();
      const known = ALIASES[text] ?? ARROWS[text] ?? text;
      state = stateFor(known);
      asked.set(name, state);
      if (known === 'space') {
        wantsButton = true;
        showControls();
      } else if (Object.hasOwn(STICK_KEYS, known)) {
        wantsStick = true;
        showControls();
      }
    }
    if (when === undefined) return state.down;
    if (when === 'pressed') return state.pressed;
    if (when === 'released') return state.released;
    throw new TypeError(`game.input.key: "${String(when)}" is not known. Use 'pressed' or 'released'`);
  }

  // The real arrow keys only: the stick presses 'left' and so on, and axis() adds its finer value itself.
  const direction = {
    left: [stateFor('keya'), stateFor('arrowleft')],
    right: [stateFor('keyd'), stateFor('arrowright')],
    up: [stateFor('keyw'), stateFor('arrowup')],
    down: [stateFor('keys'), stateFor('arrowdown')],
  };
  const isOn = (pair) => (pair[0].down || pair[1].down ? 1 : 0);

  /** 'x' is left to right, 'y' is down to up, each from -1 to 1. */
  function axis(name) {
    if (!wantsStick) {
      wantsStick = true;
      showControls();
    }
    let value;
    if (name === 'x' || name === 'horizontal') value = isOn(direction.right) - isOn(direction.left) + (stick ? stick.x : 0);
    else if (name === 'y' || name === 'vertical') value = isOn(direction.up) - isOn(direction.down) + (stick ? stick.y : 0);
    else throw new TypeError(`game.input.axis: "${String(name)}" is not known. Use 'x' or 'y'`);
    return value > 1 ? 1 : value < -1 ? -1 : value;
  }

  // --- the frame -----------------------------------------------------------

  /** Everything that happened since the last frame becomes this frame's state. */
  function beginFrame() {
    for (let i = 0; i < keyList.length; i++) {
      const state = keyList[i];
      state.pressed = state.wasPressed;
      state.released = state.wasReleased;
      state.down = state.count > 0 || state.wasPressed; // a very quick tap still counts for one frame
      state.wasPressed = false;
      state.wasReleased = false;
    }
    pointer.dx = live.x - pointer.x;
    pointer.dy = live.y - pointer.y;
    pointer.x = live.x;
    pointer.y = live.y;
    if (live.seen) {
      pointer.nx = (live.x / pointer.width) * 2 - 1;
      pointer.ny = 1 - (live.y / pointer.height) * 2;
    }
    pointer.pressed = live.pressed;
    pointer.released = live.released;
    pointer.down = live.isDown || live.pressed;
    live.pressed = false;
    live.released = false;
  }

  /** Forget presses and clicks nobody has seen yet, for example those made during Pause. */
  function dropPending() {
    for (let i = 0; i < keyList.length; i++) {
      const state = keyList[i];
      state.wasPressed = false;
      state.wasReleased = state.down && !state.released && state.count === 0; // the game saw it down, so it must see it go up
    }
    live.pressed = false;
    live.released = pointer.down && !pointer.released && !live.isDown;
    clickCount = 0;
    pointer.x = live.x; // where the mouse went meanwhile is not a movement
    pointer.y = live.y;
  }

  // --- start and end -------------------------------------------------------

  Object.defineProperty(pointer, 'width', { value: 1, writable: true, enumerable: false });
  Object.defineProperty(pointer, 'height', { value: 1, writable: true, enumerable: false });

  const oldTouchAction = canvas.style.touchAction;
  const oldTabIndex = canvas.getAttribute('tabindex');
  const oldOutline = canvas.style.outline;
  canvas.style.touchAction = 'none'; // no page scroll or zoom from a finger on the game
  canvas.style.outline = 'none';
  if (oldTabIndex === null) canvas.setAttribute('tabindex', '-1');

  /** Take the keyboard, so that Space does not press the Play button again. */
  function focus() {
    canvas.focus?.({ preventScroll: true });
  }

  /** Pause hands input back to the editor; Continue starts with a clean slate. */
  function setEnabled(value) {
    const on = Boolean(value);
    if (enabled === on) return;
    enabled = on;
    releaseAll();
    dropPending();
    if (on) live.seen = false; // the mouse was not followed: its next event is a place, not a movement
  }

  listen(win, 'keydown', onKeyDown);
  listen(win, 'keyup', onKeyUp);
  listen(win, 'blur', releaseAll);
  listen(doc, 'visibilitychange', () => {
    if (doc.hidden) releaseAll();
  });
  listen(canvas, 'pointerdown', onPointerDown);
  listen(win, 'pointermove', onPointerMove);
  listen(win, 'pointerup', onPointerUp);
  listen(win, 'pointercancel', onPointerUp);
  // Capture: these run before the controls, and nothing on the page can stop them.
  listen(win, 'pointerdown', onFirstFinger, true);
  listen(win, 'pointerup', onPadUp, true);
  listen(win, 'pointercancel', onPadUp, true);
  listen(win, 'touchend', onTouchesGone, true);
  listen(win, 'touchcancel', onTouchesGone, true);
  listen(canvas, 'contextmenu', (event) => event.preventDefault());
  listen(win, 'resize', placeControls);
  if (onGesture) {
    // Browsers differ in which of these may start sound.
    for (const type of ['pointerdown', 'pointerup', 'click']) listen(win, type, onGesture, true);
  }
  let observer = null;
  if (typeof win.ResizeObserver === 'function') {
    observer = new win.ResizeObserver(placeControls);
    observer.observe(canvas);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    for (const [target, type, fn, options] of listeners) target.removeEventListener(type, fn, options);
    listeners.length = 0;
    observer?.disconnect();
    stick?.let(); // a finger that is still down no longer counts
    button?.let();
    stick?.element.remove();
    button?.element.remove();
    stick = null;
    button = null;
    canvas.style.touchAction = oldTouchAction;
    canvas.style.outline = oldOutline;
    if (oldTabIndex === null) canvas.removeAttribute('tabindex');
    held.clear();
    for (const state of keyList) {
      state.count = 0;
      state.down = false;
    }
    dropPending();
    pointer.down = false;
  }

  return {
    /** The part scripts see as game.input. */
    api: Object.freeze({ key, axis, pointer }),
    beginFrame,
    dropPending,
    focus,
    setEnabled,
    dispose,
    clicks,
    get clickCount() { return clickCount; },
    clearClicks() { clickCount = 0; },
    /** The profiler's hook: called with the code of each new press (a key, or 'on-screen-button'). Null removes it. */
    setPressListener(fn) { pressListener = typeof fn === 'function' ? fn : null; },
  };
}
