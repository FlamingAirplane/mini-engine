// The object scripts know as `entity`. Every call goes to the World.

/** The screen of one object, as a script sees it. The look part that shows it does the work. */
export class ScriptScreen {
  #r;

  constructor(record) {
    this.#r = record;
  }

  get show() { return this.#r.world.readScreen(this.#r, 'show'); }
  set show(value) { this.#r.world.setScreen(this.#r, 'show', value); }

  get asset() { return this.#r.world.readScreen(this.#r, 'asset'); }
  set asset(value) { this.#r.world.setScreen(this.#r, 'asset', value); }

  get paused() { return this.#r.world.readScreen(this.#r, 'paused'); }
  set paused(value) { this.#r.world.setScreen(this.#r, 'paused', Boolean(value)); }

  get youtube() { return this.#r.world.readScreen(this.#r, 'youtube'); }
  set youtube(value) { this.#r.world.setScreen(this.#r, 'youtube', value); }

  draw(fn) {
    this.#r.world.drawOnScreen(this.#r, fn);
    return this;
  }

  toString() { return `screen of ${this.#r.data.name}`; }
}

export class ScriptEntity {
  #r;

  constructor(record) {
    this.#r = record;
    this.state = {};
  }

  /** For the engine: the record behind an entity. */
  static recordOf(entity) {
    return entity.#r;
  }

  get id() { return this.#r.id; }
  get name() { return this.#r.data.name; }
  get tags() { return this.#r.data.tags; }

  get position() { return this.#r.position; }
  set position(value) { this.#r.position.set(value); }
  get rotation() { return this.#r.rotation; }
  set rotation(value) { this.#r.rotation.set(value); }
  get scale() { return this.#r.scale; }
  set scale(value) { this.#r.scale.set(value); }

  get visible() { return this.#r.visible; }
  set visible(value) { this.#r.world.setVisible(this.#r, value); }
  setColor(color) { this.#r.world.dropTween(this.#r, 'color'); this.#r.world.setColor(this.#r, color); }
  /**
   * Moves some of position, rotation, scale or color to goals over time: { position: [2, 0, 0] }.
   * Options: seconds (default 1), delay, ease ('in out', 'in', 'out' or 'linear'). Returns { done, cancel }.
   */
  tween(fields, options) { return this.#r.world.tween(this.#r, fields, options); }
  /** The height picture now: { map, strength, mode }. Changed with setHeight. */
  get height() { return this.#r.world.readHeight(this.#r); }
  /** Changes some of the height: { mode: 'parallax' | 'displacement', strength: 0 to 4, map: texture id or null }. */
  setHeight(settings) { this.#r.world.setHeight(this.#r, settings); }
  lookAt(target, y, z) { this.#r.world.lookAt(this.#r, typeof target === 'number' ? [target, y, z] : target); }
  distanceTo(other) { return this.#r.world.distanceTo(this.#r, other); }
  moveToward(goal, step, stopAt = 0) { return this.#r.world.moveToward(this.#r, goal, step, stopAt); }

  playAnimation(clip, options) { this.#r.world.playAnimation(this.#r, clip, options); }
  stopAnimation(options) { this.#r.world.stopAnimation(this.#r, options); }
  isPlaying(clip) { return this.#r.world.isPlaying(this.#r, clip); }

  get screen() { return this.#r.screen; }

  playSound(sound, options) { this.#r.world.playSound(this.#r, sound, options); }
  setSoundEffect(sound, effects) { this.#r.world.setSoundEffect(this.#r, sound, effects); }
  stopSound(sound) { this.#r.world.stopSound(this.#r, sound); }

  /** The visual effect of this object (components.particles): start it, stop it (what is in the air finishes) or puff once. */
  startEffect() { this.#r.world.effect(this.#r, 'start'); }
  stopEffect() { this.#r.world.effect(this.#r, 'stop'); }
  burst() { this.#r.world.effect(this.#r, 'burst'); }

  get velocity() { return this.#r.world.velocityOf(this.#r); }
  set velocity(value) { this.#r.world.velocityOf(this.#r).set(value); }
  applyForce(x, y, z) { this.#r.world.push(this.#r, 'applyForce', x, y, z); }
  applyImpulse(x, y, z) { this.#r.world.push(this.#r, 'applyImpulse', x, y, z); }
  moveCharacter(x, y, z) { return this.#r.world.moveCharacter(this.#r, x, y, z); }

  getScript(className) { return this.#r.world.getScript(this.#r, className); }
  send(name, data) { this.#r.world.send(this.#r, name, data); }
  destroy() { this.#r.world.destroy(this.#r); }

  /** Opens this object's side panel. An optional override changes its title, text or items for this time. */
  openPanel(override) { this.#r.world.panelAction('openPanel', this.#r.id, override); }

  toString() { return this.#r.data.name; }
  toJSON() { return { id: this.id, name: this.name }; }
}
