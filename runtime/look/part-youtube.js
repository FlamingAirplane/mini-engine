// The "youtube" part: while a screen's `youtube` is set to a video's address, YouTube's own player
// (the official IFrame Player API) stands behind the canvas, turned and sized to the screen with one
// CSS transform, and the screen is drawn see-through, so the video shows exactly there. Things in
// front of the screen hide the video as they would a real one.
//
// Where it cannot work (a page opened from a file, no internet, a canvas or a look that cannot be
// see-through) nothing is loaded and the screen keeps its own picture: a title card.
// Nothing of ours is ever drawn onto the player, and no video is downloaded or copied.
import { Frustum, Matrix4, MeshBasicMaterial, NoBlending, Vector3 } from '../../vendor/three/three.module.js';

const API = 'https://www.youtube.com/iframe_api';
const LINK = /(?:youtu\.be\/|youtube(?:-nocookie)?\.com\/(?:watch\?(?:[^#\s]*&)?v=|embed\/|shorts\/|live\/))([\w-]{11})/;
const WIDTH = 640; // the player's own width in CSS pixels, before it is turned and sized
const PLAYING = 1;
const PAUSED = 2;

/** The video id in a YouTube address, or null. */
export const youtubeId = (link) => LINK.exec(String(link ?? ''))?.[1] ?? null;

let loading = null;
function loadApi() {
  if (globalThis.YT?.Player) return Promise.resolve(globalThis.YT);
  loading ??= new Promise((resolve, reject) => {
    const before = globalThis.onYouTubeIframeAPIReady;
    globalThis.onYouTubeIframeAPIReady = () => {
      before?.();
      resolve(globalThis.YT);
    };
    const script = document.createElement('script');
    script.src = API;
    script.onerror = () => {
      script.remove();
      loading = null;
      reject(new Error('YouTube could not be reached'));
    };
    document.head.append(script);
  });
  return loading;
}

/**
 * The CSS transform (origin at the top left) that lays a box of `tall` by 640 CSS pixels on a screen's
 * surface as a camera sees it in a canvas of `width` by `height` CSS pixels. null when the surface
 * shows its back or is edge-on. `clip` is projection x view x surface, 16 numbers in columns, and
 * `across` and `up` are the surface's own size.
 *
 * It is one flat transform on one element on purpose: CSS 3D nested in a parent with `perspective` and
 * `preserve-3d` can be drawn out of place by Safari once the camera moves.
 */
export function screenTransform(clip, across, up, tall, width, height) {
  // Where a point (px, py) of the box lands, as x, y and w: each is px * [0] + py * [1] + [2].
  const row = (r) => [
    (clip[r] * across) / WIDTH,
    (-clip[4 + r] * up) / tall,
    clip[12 + r] - (clip[r] * across) / 2 + (clip[4 + r] * up) / 2,
  ];
  const cx = row(0);
  const cy = row(1);
  const w = row(3);
  const x = cx.map((value, i) => ((w[i] + value) * width) / 2);
  const y = cy.map((value, i) => ((w[i] - value) * height) / 2);
  // Seen from behind, the picture would be mirrored.
  const facing = x[0] * (y[1] * w[2] - y[2] * w[1]) - x[1] * (y[0] * w[2] - y[2] * w[0]) + x[2] * (y[0] * w[1] - y[1] * w[0]);
  if (!(facing > 0)) return null;
  const unit = Math.abs(w[2]) || 1;
  const n = (value) => {
    const small = value / unit;
    return Math.abs(small) < 1e-10 ? 0 : small;
  };
  return `matrix3d(${[
    n(x[0]), n(y[0]), 0, n(w[0]), n(x[1]), n(y[1]), 0, n(w[1]), 0, 0, 1, 0, n(x[2]), n(y[2]), 0, n(w[2]),
  ].join(',')})`;
}

export function start({ viewport, sceneView, scene, warn, isHidden }) {
  const canvas = viewport.renderer?.domElement;
  const said = new Set();
  const say = (message) => {
    if (!said.has(message)) warn?.(message);
    said.add(message);
  };
  const hole = new MeshBasicMaterial({
    color: 0, opacity: 0, blending: NoBlending, fog: false, toneMapped: false,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4,
  });
  let now = null; // the one player: { api, video, box, holder, player, ready, run, plane, kept }
  let failed = null; // a video that could not be loaded is not asked for again until another is set
  const shields = []; // unseen areas over the canvas, one for each screen in front of the video

  /** Presses and mouse moves that reach `element` instead of the canvas are handed back to the game. */
  function handBack(element) {
    for (const type of ['pointerdown', 'pointermove']) {
      element.addEventListener(type, (event) => {
        event.preventDefault();
        canvas.dispatchEvent(new PointerEvent(event.type, event));
      });
    }
    element.addEventListener('contextmenu', (event) => event.preventDefault());
  }

  /** The first screen with a video of YouTube's. One player only. */
  function wanted() {
    for (const { id, components } of scene.entities) {
      if (!components?.screen) continue;
      const object = sceneView.objectForEntity(id);
      const api = object?.userData.screen;
      if (!api?.youtube) continue;
      const video = youtubeId(api.youtube);
      if (!video) say(`"${api.youtube}" is not the address of a YouTube video`);
      // No surface to see it through (a model still loading): no player, so nothing plays unseen.
      else if (object.children.some((child) => child.userData.screenOf === id)) return { id, object, api, video };
    }
    return null;
  }

  function possible() {
    if (!/^https?:$/.test(globalThis.location?.protocol) || globalThis.navigator?.onLine === false) return false;
    if (!canvas?.parentElement || viewport.renderer.getContext().getContextAttributes()?.alpha !== true) return false;
    if (viewport.pipeline && !viewport.pipeline.seeThrough) {
      say('A YouTube video cannot show while post effects are on, so the screen keeps its title card');
      return false;
    }
    return true;
  }

  function open({ api, video }) {
    const parent = canvas.parentElement;
    const box = document.createElement('div');
    box.dataset.miniEngine = 'youtube';
    // Below the canvas: it shows only where the canvas is see-through.
    box.style.cssText = 'position:absolute;z-index:-1;overflow:hidden;touch-action:none';
    const holder = document.createElement('div');
    holder.style.cssText = 'position:absolute;left:0;top:0;transform-origin:0 0;pointer-events:auto;background:#000';
    const target = document.createElement('div');
    holder.append(target);
    box.append(holder);
    // While the video shows, the canvas lets presses through to the player. Presses and mouse moves
    // that miss the player arrive here and are handed back to the game.
    handBack(box);

    const one = { api, video, box, holder, isolation: parent.style.isolation, ready: false, run: false, plane: null };
    parent.style.isolation = 'isolate';
    parent.insertBefore(box, canvas);
    now = one;
    loadApi().then((YT) => {
      if (now !== one) return;
      one.asked = one.video;
      one.player = new YT.Player(target, {
        width: '100%',
        height: '100%',
        videoId: one.video,
        playerVars: { playsinline: 1, rel: 0, origin: location.origin },
        events: {
          onReady: () => {
            if (now === one) one.ready = true;
          },
          // A press on YouTube's own buttons counts like a press on ours.
          onStateChange: ({ data }) => {
            if (now !== one || isHidden?.() || (data !== PLAYING && data !== PAUSED) || one.run === (data === PLAYING)) return;
            one.run = data === PLAYING;
            one.api.paused = !one.run;
          },
        },
      });
    }).catch((error) => {
      if (now !== one) return;
      failed = one.video;
      say(`${error.message}, so the screen keeps its title card`);
      close();
    });
  }

  /**
   * Another screen standing in front of the video (a button, a message) is drawn over it, but the
   * canvas lets presses through to the player. An unseen area over each gives its presses back.
   */
  function shield(video, camera) {
    let used = 0;
    if (video && canvas.style.pointerEvents === 'none') {
      const normal = new Vector3().setFromMatrixColumn(video.matrixWorld, 2).normalize();
      const centre = new Vector3().setFromMatrixPosition(video.matrixWorld);
      const side = Math.sign(normal.dot(new Vector3().setFromMatrixPosition(camera.matrixWorld).sub(centre)));
      for (const { id, components } of scene.entities) {
        if (!components?.screen) continue;
        const sheet = sceneView.objectForEntity(id)?.children.find((child) => child.userData.screenOf === id);
        if (!sheet || sheet === video || !shown(sheet)) continue;
        sheet.updateWorldMatrix(true, false);
        const { width, height } = sheet.geometry.parameters;
        let left = Infinity;
        let top = Infinity;
        let right = -Infinity;
        let bottom = -Infinity;
        let front = true;
        for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
          const at = new Vector3((x * width) / 2, (y * height) / 2, 0).applyMatrix4(sheet.matrixWorld);
          front &&= side * normal.dot(at.clone().sub(centre)) > 1e-3;
          at.applyMatrix4(camera.matrixWorldInverse);
          front &&= at.z < -camera.near;
          at.applyMatrix4(camera.projectionMatrix);
          const across = ((at.x + 1) / 2) * canvas.clientWidth;
          const down = ((1 - at.y) / 2) * canvas.clientHeight;
          left = Math.min(left, across);
          right = Math.max(right, across);
          top = Math.min(top, down);
          bottom = Math.max(bottom, down);
        }
        left = Math.max(left, 0);
        top = Math.max(top, 0);
        right = Math.min(right, canvas.clientWidth);
        bottom = Math.min(bottom, canvas.clientHeight);
        if (!front || right <= left || bottom <= top) continue;
        let area = shields[used];
        if (!area) {
          area = document.createElement('div');
          area.dataset.miniEngine = 'youtube-shield';
          area.style.cssText = 'position:absolute;touch-action:none';
          handBack(area);
          canvas.parentElement.insertBefore(area, canvas.nextSibling);
          shields.push(area);
        }
        Object.assign(area.style, {
          left: `${canvas.offsetLeft + left}px`, top: `${canvas.offsetTop + top}px`,
          width: `${right - left}px`, height: `${bottom - top}px`,
        });
        used++;
      }
    }
    while (shields.length > used) shields.pop().remove();
  }

  /** The screen's own picture is back, and the game takes the presses again. */
  function cover() {
    const { plane, kept } = now;
    if (!plane) return;
    if (plane.material === hole) {
      plane.material = kept;
      viewport.requestRender?.();
    }
    delete plane.onAfterRender;
    now.plane = null;
    canvas.style.pointerEvents = '';
    shield();
  }

  /** Make the screen see-through. */
  function uncover({ id, object }) {
    const plane = object.children.find((child) => child.userData.screenOf === id);
    if (plane && plane === now.plane && plane.material === hole) return;
    cover();
    if (!plane) return;
    now.plane = plane;
    now.kept = plane.material;
    plane.material = hole;
    plane.onAfterRender = (_renderer, _scene, camera) => place(plane, camera);
    viewport.requestRender?.();
  }

  const frustum = new Frustum();
  const view = new Matrix4();
  const clip = new Matrix4();

  /** True when the object and its parents are shown. */
  function shown(object) {
    for (; object; object = object.parent) if (object.visible === false) return false;
    return true;
  }

  /** True while the picture draws the surface: it and its parents are shown, inside the camera's view. */
  function drawn(plane) {
    if (!shown(plane)) return false;
    const { camera } = viewport;
    camera.updateWorldMatrix(true, false);
    plane.updateWorldMatrix(true, false);
    return frustum.setFromProjectionMatrix(view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)).intersectsObject(plane);
  }

  /** The player is there, taking presses, only while its surface is drawn: nothing places it otherwise. */
  function show(seen) {
    canvas.style.pointerEvents = seen ? 'none' : '';
    if (!seen) shield();
    const visibility = seen ? '' : 'hidden';
    if (now.holder.style.visibility === visibility) return;
    now.holder.style.visibility = visibility;
    viewport.requestRender?.();
  }

  function close() {
    if (!now) return;
    cover();
    const { player, box, isolation } = now;
    now = null;
    try { player?.destroy(); } catch { /* half made */ }
    box.parentElement.style.isolation = isolation;
    box.remove();
  }

  // Runs as the screen is drawn, with the very camera of that picture, so the two never drift apart.
  function place(plane, camera) {
    if (!now || !camera.isPerspectiveCamera) return;
    const { box, holder } = now;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    const m = plane.matrixWorld.elements;
    const { width: planeWidth, height: planeHeight } = plane.geometry.parameters;
    const across = planeWidth * Math.hypot(m[0], m[1], m[2]);
    const up = planeHeight * Math.hypot(m[4], m[5], m[6]);
    const tall = Math.round(WIDTH * up / across);
    clip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(plane.matrixWorld);
    Object.assign(box.style, {
      left: `${canvas.offsetLeft}px`, top: `${canvas.offsetTop}px`,
      width: `${width}px`, height: `${height}px`,
    });
    Object.assign(holder.style, {
      width: `${WIDTH}px`,
      height: `${tall}px`,
      transform: screenTransform(clip.elements, planeWidth, planeHeight, tall, width, height) ?? 'scale(0)',
    });
    shield(plane, camera);
  }

  function frame() {
    const next = wanted();
    if (!next || next.video !== failed) failed = null;
    if (!next || failed || !possible()) {
      close();
      return;
    }
    if (now && now.api !== next.api) close();
    if (!now) open(next);
    const one = now;
    if (!one) return;
    one.video = next.video;
    if (!one.ready) return; // the screen keeps its picture until the player is there
    uncover(next);
    show(drawn(one.plane));
    const run = !next.api.paused && !isHidden?.();
    if (one.asked !== one.video) {
      one.asked = one.video;
      one.run = run;
      one.player[run ? 'loadVideoById' : 'cueVideoById'](one.video);
    } else if (one.run !== run) {
      one.run = run;
      one.player[run ? 'playVideo' : 'pauseVideo']();
    }
  }

  const offFrame = viewport.addFrameCallback(frame);
  document.addEventListener('visibilitychange', frame); // a hidden tab draws no frames

  return {
    dispose() {
      offFrame();
      document.removeEventListener('visibilitychange', frame);
      close();
      hole.dispose();
    },
  };
}
