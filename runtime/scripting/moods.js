// Moods while the game runs: game.setMood(id), and the scene's start mood.
//
// core/moods.js says how the scene looks in a mood. This file compares the look before and after and
// moves only what is different: the air (sky, fog, ambient), the look and the surroundings, and colour,
// glow, light and place of the objects that some mood names. What scripts did to other things stays.
// Nothing runs between changes.

import { Color, Vector3 } from '../../vendor/three/three.module.js';
import { DEFAULTS, moodHidden, withMood } from '../../core/index.js';
import { applySceneSettings } from '../render/settings.js';
import { LiveVector } from './vectors.js';

const mixed = new Color();
const place = new Vector3();
const PLAIN = { color: '#cccccc', emissive: '#000000' }; // a built-in shape without a material

// What a missing field means. Written out, because an export does not carry core's defaults for these
// (LEFT_OUT in tools/build-runtime.mjs); tests/play/moods-look.test.mjs compares the two.
export const PLAIN_LOOK = {
  exposure: 1, tone: 'none', brightness: 0, contrast: 0, saturation: 1, warmth: 0,
  bloom: 0, bloomFrom: 1, contact: 0, contactSize: 0.3, vignette: 0, edges: 'auto',
};
export const PLAIN_SURROUNDINGS = { show: false, light: 0, turn: 0, blur: 0, tint: '#ffffff' };
const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);

const materialOf = ({ mesh, material }) => material ?? (mesh?.primitive ? PLAIN : undefined);
const airOf = ({ sky, fog, ambient }) => ({ sky: { ...sky }, fog: { density: 0, ...fog }, ambient: { ...ambient } });

export class Moods {
  /**
   * @param {object} plain the normalized scene; it stays as it is
   * @param {object} view the SceneView
   * @param {object} [threeScene] gets the sky, the fog and the ambient light
   */
  constructor(plain, view, threeScene) {
    const named = new Set(Object.values(plain.moods).flatMap(({ entities }) => Object.keys(entities ?? {})));
    this.named = named;
    this.plain = { settings: plain.settings, moods: plain.moods, entities: plain.entities.filter(({ id }) => named.has(id)) };
    this.view = view;
    this.threeScene = threeScene;
    this.world = null;
    this.id = plain.settings.mood ?? null;
    this.scene = withMood(plain, this.id); // what the game starts with
    this.goal = withMood(this.plain, this.id);
    this.hidden = new Set(moodHidden(plain, this.id));
    // What is drawn now; on its way from one mood to the next it differs from the goal.
    this.air = airOf(this.goal.settings);
    this.drawn = this.goal.entities.map(({ components }) => {
      const material = materialOf(components);
      return { mesh: components.mesh, material: material && { ...material }, light: { ...components.light }, way: null };
    });
    this.shown = {
      picture: { ...PLAIN_LOOK, ...this.goal.settings.look },
      light: { ...PLAIN_SURROUNDINGS, ...this.goal.settings.environment },
    };
    this.colors = new Map(); // from scripts, for the objects that moods name
    this.tracks = []; // values on their way
    this.looks = []; // objects to draw again
    this.ways = []; // objects that move
    this.changing = []; // look parts that have something to show
    this.fog = null; // the fog that comes or goes, and which of the two
    this.time = 0;
    this.seconds = 0; // 0: nothing is on its way
  }

  /** The start mood in the picture, before the game runs. */
  show() {
    this.drawAir(this.air);
    this.sky = this.threeScene?.background;
    for (const id of this.hidden) this.view.setVisible(id, false);
  }

  /** `parts` gets the look parts that run, by name, when they start: 'picture' and 'light' as live parts (live-part.js). */
  join(world, parts) {
    this.world = world;
    this.parts = parts;
    world.moods = this;
    world.mood = this.id;
    for (const id of this.hidden) world.records.get(id).visible = false;
  }

  drawAir(settings) {
    if (this.threeScene) applySceneSettings(this.threeScene, settings);
  }

  /** The same while the surroundings may be shown as the sky: they stay, and the colour behind them is ready for when they go. */
  drawAirBehind(settings) {
    const { sky, threeScene } = this;
    const shown = threeScene?.background;
    const covered = Boolean(sky && shown && !shown.isColor);
    if (covered) threeScene.background = sky;
    this.drawAir(settings);
    if (covered) threeScene.background = shown;
  }

  /** A script gave this object a colour. */
  paint(id, color) {
    if (this.named.has(id)) this.colors.set(id, color);
  }

  /** Go to a mood of the scene; null is the scene without a mood. */
  set(id) {
    if (id === this.id) return;
    const { world, plain, goal: before, hidden: hiddenBefore } = this;
    const { seconds = DEFAULTS.moodSeconds } = plain.moods[id ?? this.id];
    const goal = withMood(plain, id);
    this.goal = goal;
    this.hidden = new Set(moodHidden(plain, id));
    this.id = id;
    world.mood = id;
    this.tracks.length = this.looks.length = this.ways.length = 0;
    this.time = 0;
    this.seconds = seconds;

    this.surround(goal.settings.environment);
    this.aimPart('pleria', 'look');
    this.aimPart('picture', 'look', PLAIN_LOOK);
    this.aimPart('light', 'environment', PLAIN_SURROUNDINGS);
    this.aimAir(goal.settings);
    for (let i = 0; i < goal.entities.length; i++) this.aim(this.drawn[i], before.entities[i], goal.entities[i], hiddenBefore);
    if (!seconds) this.draw(1);
  }

  /** The panorama walls go to other surroundings. The look parts read them in this.scene, also for a wall that comes later. */
  surround(environment) {
    const { settings } = this.scene;
    const id = environment?.asset;
    if (id === settings.environment?.asset) return;
    settings.environment = environment;
    // One after the other: a picture that loads slowly must not replace a newer one. Without surroundings the walls stay.
    this.walls = Promise.resolve(this.walls).then(() => id && this.parts.screens?.setSurroundings(id))
      .catch((error) => this.world.running && this.world.warn(`The surroundings "${id}" could not be shown. ${error.message}`));
  }

  /**
   * A look part goes to its settings in the new mood. It reads them in this.scene, so they change there.
   * Numbers glide when the part can do that; everything else is there at once.
   */
  aimPart(name, field, plain) {
    const { settings } = this.scene;
    const part = this.parts[name];
    const was = this.shown[name];
    const goal = this.goal.settings[field];
    const next = { ...plain, ...goal };
    this.shown[name] = next;
    settings[field] = goal;
    // Two moods in one frame: the part has not been told of the first one, so `was` is not what it shows.
    const others = this.changing.filter((change) => change.part !== part);
    const waits = others.length < this.changing.length;
    this.changing = others;
    if (!part || (was && !waits && Object.keys({ ...was, ...next }).every((key) => same(was[key], next[key])))) return;

    let glides = false;
    if (part.glides && plain) {
      const other = was.asset !== next.asset; // another picture brings its own turn
      for (const key of Object.keys(plain)) {
        // Every other blur is another lighting picture: too slow to make in each frame.
        if (typeof plain[key] !== 'number' || key === 'blur' || (other && key !== 'light')) continue;
        const end = next[key];
        next[key] = was[key];
        glides = this.track(next, key, end) || glides;
      }
      // The retro look has two numbers of its own. Its palette and colour swaps are there at once.
      if (was.retro && next.retro) {
        const from = { ...DEFAULTS.retro, ...was.retro };
        const { lines, dither } = { ...DEFAULTS.retro, ...next.retro };
        next.retro = { ...next.retro, lines: from.lines, dither: from.dither };
        glides = this.track(next.retro, 'lines', lines) || glides;
        glides = this.track(next.retro, 'dither', dither) || glides;
      }
      // Surroundings that go away give their light until it is gone.
      if (glides && was.asset && !next.asset) next.asset = was.asset;
      // A part may look at the settings before the first step is drawn.
      if (glides) settings[field] = { ...next };
    }
    part.nextMood();
    this.changing.push({ part, field, values: next, goal, glides });
  }

  /** A value goes from what it is to `end`; one that was not there, or goes away, changes at once. */
  track(holder, key, end) {
    const from = holder[key];
    if (from === end) return false;
    if (typeof from !== typeof end) holder[key] = end;
    else {
      const color = typeof end === 'string';
      this.tracks.push({ holder, key, color, from: color ? new Color(from) : from, to: color ? new Color(end) : end, end });
    }
    return true;
  }

  aimAir({ sky, fog, ambient }) {
    const { air } = this;
    this.track(air.sky, 'color', sky.color);
    this.track(air.ambient, 'color', ambient.color);
    this.track(air.ambient, 'intensity', ambient.intensity);
    const { density = 0 } = fog;
    this.fog = null;
    if (fog.enabled !== air.fog.enabled) this.fog = { ...(fog.enabled ? fog : air.fog), comes: fog.enabled };
    if (this.fog || (fog.enabled && (density > 0) !== (air.fog.density > 0))) {
      // Two kinds of fog have no middle: the other kind is there at once.
      if (fog.enabled) air.fog = { ...fog, density };
    } else {
      for (const key of ['color', 'near', 'far']) this.track(air.fog, key, fog[key]);
      this.track(air.fog, 'density', density);
    }
  }

  aim(drawn, before, goal, hiddenBefore) {
    const { world } = this;
    const { id, components } = goal;
    // Copies made from now on look like this mood.
    const { data } = world.templates.get(id);
    data.components = components;
    data.transform = goal.transform;
    const record = world.records.get(id);
    if (!record) return; // destroyed

    const hide = this.hidden.has(id);
    if (hide !== hiddenBefore.has(id)) world.setVisible(record, !hide);

    const look = {};
    const from = materialOf(before.components);
    const to = materialOf(components);
    if (from || to) {
      const own = this.colors.get(id); // from a script: it stays, unless this change names the colour
      if (own && drawn.material) drawn.material.color = own;
      let changed = false;
      if (!drawn.material || !to) {
        changed = drawn.material !== to;
        drawn.material = to && { ...to };
        if (changed) this.colors.delete(id);
      } else {
        if (from?.color !== to.color || !own) {
          this.colors.delete(id);
          changed = this.track(drawn.material, 'color', to.color);
        }
        changed = this.track(drawn.material, 'emissive', to.emissive) || changed;
      }
      if (changed) {
        look.mesh = drawn.mesh;
        look.material = drawn.material;
      }
    }
    if (components.light) {
      const color = this.track(drawn.light, 'color', components.light.color);
      const ground = this.track(drawn.light, 'ground', components.light.ground);
      if (this.track(drawn.light, 'intensity', components.light.intensity) || color || ground) look.light = drawn.light;
    }
    if (look.mesh || look.light) this.looks.push({ record, look });

    const [x, y, z] = goal.transform.position;
    const was = before.transform.position;
    const onItsWay = drawn.way !== null && this.follows(drawn.way);
    drawn.way = null;
    if (was[0] === x && was[1] === y && was[2] === z && !onItsWay) return;
    // Physics moves these itself, so they cannot be led along a line.
    if (record.body === 'dynamic' || record.character) record.position.set(x, y, z);
    else {
      const start = LiveVector.peek(record.position, new Vector3());
      drawn.way = { record, start, end: new Vector3(x, y, z), last: start.clone() };
      this.ways.push(drawn.way);
    }
  }

  /** Is the object still where the change of mood has put it? If not, a script has taken over. */
  follows({ record, last }) {
    return LiveVector.peek(record.position, place).equals(last);
  }

  /** Once per frame, in game time. */
  update(dt) {
    if (!this.seconds) return;
    this.time += dt;
    const t = Math.min(1, this.time / this.seconds);
    this.draw(t * t * (3 - 2 * t));
  }

  /** Everything `t` of the way, from 0 to 1. */
  draw(t) {
    const { air, changing, fog, goal, looks, tracks, ways } = this;
    for (let i = 0; i < tracks.length; i++) {
      const { holder, key, color, from, to, end } = tracks[i];
      if (t === 1) holder[key] = end;
      else holder[key] = color ? `#${mixed.lerpColors(from, to, t).getHexString()}` : from + (to - from) * t;
    }
    if (fog) {
      // Fog comes from far away and goes back there.
      const part = fog.comes ? t : 1 - t;
      air.fog.enabled = part > 0;
      if (part > 0) {
        air.fog.near = fog.near / part;
        air.fog.far = fog.far / part;
        air.fog.density = (fog.density ?? 0) * part;
      }
    }
    if (t === 1) Object.assign(air, airOf(goal.settings));
    this.drawAirBehind(air);
    for (let i = 0; i < changing.length; i++) {
      const { part, field, values, goal: end, glides } = changing[i];
      this.scene.settings[field] = glides && t < 1 ? { ...values } : end;
      part.change();
    }
    if (changing.length > 0) this.changing = changing.filter(({ glides }) => glides && t < 1);

    for (let i = 0; i < looks.length; i++) {
      const { record, look } = looks[i];
      const own = this.colors.get(record.id);
      if (own && look.material) look.material.color = own; // a script was here meanwhile
      this.view.setLook(record.id, look, t === 1);
    }
    for (let i = 0; i < ways.length; i++) {
      const way = ways[i];
      if (!way.record.alive || !this.follows(way)) continue;
      if (t === 1) way.last.copy(way.end);
      else way.last.lerpVectors(way.start, way.end, t);
      way.record.position.set(way.last);
    }
    if (t === 1) this.seconds = 0;
  }
}
