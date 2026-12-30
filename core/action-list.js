// The Action List: every action that the scene's objects can make happen, as rows.
//
// Pure: it reads plain scene data and never draws, never runs scene code and never imports runtime/.
// The caller gives what only the runtime knows:
//   blocks      the visual-script block table: type -> { name }  (runtime/scripting/graph/blocks.js)
//   scanSource  reads one class script's text: (text) -> { problem, handlers, calls }
//               (runtime/scripting/action-scan.js). Without it, class scripts are listed as "can't read".
// The panel, `mini-engine actions` and the tests all call buildActionList, so they agree.
//
// A row says what starts it (trigger), what happens, and which sound and animation it plays.
// A cell is a name, "none yet" (nothing plays and it is a to-do), or "can't tell" (the code does
// not say, so nothing is guessed). "can't tell" is counted apart from "none yet".

export const NONE = 'none yet';
export const CANT_TELL = "can't tell";

/** Kinds used for filtering and sorting. */
export const KINDS = ['Click', 'Trigger', 'Message', 'Mood', 'Animation', 'Sound', 'Effect', 'Key', 'Timer', 'Start', 'Move or change', 'Other'];

const HANDLER_TRIGGERS = {
  onStart: ['Game starts', 'Start'],
  onUpdate: ['Every frame', 'Timer'],
  onClick: ['Clicked', 'Click'],
  onTriggerEnter: ['Enters trigger', 'Trigger'],
  onTriggerExit: ['Leaves trigger', 'Trigger'],
  onCollision: ['Collides', 'Trigger'],
  onCollisionStart: ['Starts colliding', 'Trigger'],
  onCollisionEnd: ['Stops colliding', 'Trigger'],
  onMessage: ['Message received', 'Message'],
  onAnimationFinished: ['Animation ends', 'Animation'],
  onMood: ['Mood changed', 'Mood'],
  onKey: ['Key or button', 'Key'],
};

/** Class-script calls this list reads. `sound`, `animation`, `mood` and `message` take a name first. */
const NAMED_CALLS = {
  playSound: 'Sound',
  playAnimation: 'Animation',
  setMood: 'Mood',
  send: 'Message',
};
/** Calls that change or move an object; the row names the call. */
const CHANGE_CALLS = new Set(['tween', 'setColor', 'setHeight', 'lookAt', 'moveToward', 'applyForce', 'applyImpulse',
  'moveCharacter', 'destroy', 'setSoundEffect', 'stopSound', 'stopAnimation', 'openPanel']);
const EFFECT_CALLS = { startEffect: 'Starts its effect', stopEffect: 'Stops its effect', burst: 'Puffs a burst of its effect' };

/** Flow inputs: a wire into one of these means "then this block runs". */
const FLOW_INPUTS = new Set(['run', 'then', 'else', 'body', 'next']);

const KIND_OF_TRIGGER = {
  'when.click': 'Click', 'when.trigger': 'Trigger', 'when.touch': 'Trigger', 'when.message': 'Message',
  'when.mood': 'Mood', 'when.animation': 'Animation', 'when.key': 'Key', 'when.every': 'Timer', 'when.frame': 'Timer',
  'when.start': 'Start',
};

const KIND_OF_DO = {
  'do.play-sound': 'Sound', 'do.sound-effect': 'Sound', 'do.animate': 'Animation', 'do.mood': 'Mood',
  'do.start-effect': 'Effect', 'do.stop-effect': 'Effect', 'do.burst': 'Effect',
  'do.retro': 'Mood', 'do.send': 'Message', 'do.log': 'Other',
};

const str = (value) => (typeof value === 'string' ? value.trim() : '');

/** A cell for a sound or animation name, with the rules above. */
const nameCell = (name) => (name === null ? NONE : name);

/**
 * The rows, the summary and the sound list of a scene.
 * @param {object} data plain scene data (Scene.toJSON() or parsed file)
 * @param {{ blocks?: object, scanSource?: function }} [opts]
 * @returns {{ rows: object[], summary: object, sounds: object[] }}
 */
export function buildActionList(data, { blocks = {}, scanSource = null } = {}) {
  const scripts = data.scripts ?? {};
  const entities = [];
  for (const entity of data.entities ?? []) entities.push({ id: entity.id, name: entity.name ?? entity.id, components: entity.components ?? {}, where: 'object' });
  for (const [prefabId, prefab] of Object.entries(data.prefabs ?? {})) {
    const parts = [prefab.root, ...(prefab.children ?? [])].filter(Boolean);
    for (const part of parts) {
      entities.push({ id: `${prefabId}/${part.id ?? part.name ?? '?'}`, name: `${part.name ?? prefab.name ?? prefabId} (in prefab "${prefab.name ?? prefabId}")`,
        components: part.components ?? {}, where: 'prefab' });
    }
  }
  const byName = new Map();
  for (const entity of entities) if (!byName.has(entity.name)) byName.set(entity.name, entity);
  const scanned = new Map();
  const scanOf = (scriptId) => {
    if (!scanned.has(scriptId)) {
      let result;
      if (!scanSource) result = { problem: 'no reader for class scripts', handlers: [], calls: [] };
      else {
        try { result = scanSource(String(scripts[scriptId]?.source ?? '')); } catch (error) { result = { problem: String(error?.message ?? error), handlers: [], calls: [] }; }
      }
      scanned.set(scriptId, result);
    }
    return scanned.get(scriptId);
  };

  const rows = [];
  const usedSounds = new Map(); // sound id -> row ids

  const ownSound = (entity) => (entity && typeof entity.components.audio?.sound === 'string' ? entity.components.audio.sound : null);
  const ownClip = (entity) => (entity && typeof entity.components.animator?.defaultClip === 'string' ? entity.components.animator.defaultClip : null);

  /** Adds one row. `target` is the entity whose sound/animation counts; `status` is 'ok', 'off', 'cantTell' or 'notRead'. */
  function add(owner, row) {
    const id = `${owner.id}|${row.where}|${rows.length + 1}`;
    // A row with no object (a target that cannot be named) keeps objectId null: it is not the script's owner.
    const full = { id, object: row.object ?? owner.name, objectId: row.objectId !== undefined ? row.objectId : owner.id, trigger: row.trigger, happens: row.happens,
      kind: row.kind, sound: row.sound ?? NONE, animation: row.animation ?? NONE, where: row.where, status: row.status ?? 'ok', notes: row.notes ?? [] };
    rows.push(full);
    if (full.sound !== NONE && full.sound !== CANT_TELL && full.status !== 'off') {
      if (!usedSounds.has(full.sound)) usedSounds.set(full.sound, []);
      usedSounds.get(full.sound).push(id);
    }
    return full;
  }

  /** Where a call or block points: the owner, a named object, or nobody we can be sure of. */
  function receiverOf(owner, receiver) {
    if (receiver.kind === 'self') return { entity: owner, object: owner.name, objectId: owner.id, ok: true, note: null };
    // The game is not an object: its calls are not the owner's, and no sound or animation is taken from the owner.
    if (receiver.kind === 'game') return { entity: null, object: 'the game', objectId: null, ok: true, isGame: true, note: null };
    if (receiver.kind === 'named') {
      const found = byName.get(receiver.name);
      return { entity: found ?? null, object: receiver.name, objectId: found?.id ?? null, ok: true, note: found ? null : `no object named "${receiver.name}" in the scene` };
    }
    return { entity: null, object: CANT_TELL, objectId: null, ok: false, note: 'the object is not known from the code' };
  }

  /** Sound or animation a call plays when its name is missing (the object's own one). */
  function soundFor(target, argKind, arg) {
    if (argKind === 'literal') return { sound: arg, note: null };
    if (argKind === 'dynamic') return { sound: CANT_TELL, note: 'the name is made at run time' };
    const own = ownSound(target);
    return own ? { sound: own, note: null } : { sound: NONE, note: 'no sound of its own; the engine fails here' };
  }

  // Objects that play on their own when the game starts.
  for (const entity of entities) {
    const audio = entity.components.audio;
    if (audio?.playOnStart && typeof audio.sound === 'string') {
      add(entity, { object: entity.name, objectId: entity.id, trigger: 'Game starts', happens: 'Plays its sound', kind: 'Sound',
        sound: audio.sound, where: `${entity.where} audio`, status: 'ok' });
    }
    const particles = entity.components.particles;
    if (particles && (particles.playOnStart ?? particles.effect !== 'burst')) {
      add(entity, { object: entity.name, objectId: entity.id, trigger: 'Game starts', happens: `Plays effect "${particles.effect}"`, kind: 'Effect',
        where: `${entity.where} effect`, status: 'ok' });
    }
    const animator = entity.components.animator;
    if (animator?.autoplay && typeof animator.defaultClip === 'string') {
      add(entity, { object: entity.name, objectId: entity.id, trigger: 'Game starts', happens: `Plays animation "${animator.defaultClip}"`, kind: 'Animation',
        animation: animator.defaultClip, where: `${entity.where} animator`, status: 'ok' });
    }
  }

  // Scripts attached to each object.
  for (const entity of entities) {
    const attached = [];
    const script = entity.components.script;
    if (script && typeof script.src === 'string') attached.push({ src: script.src, enabled: script.enabled !== false });
    for (const extra of Array.isArray(script?.more) ? script.more : []) {
      if (extra && typeof extra.src === 'string') attached.push({ src: extra.src, enabled: script.enabled !== false && extra.enabled !== false });
    }
    for (const { src, enabled } of attached) {
      const def = scripts[src];
      if (!def) {
        add(entity, { trigger: 'Script', happens: `Script "${src}" is missing from the scene`, kind: 'Other', status: 'notRead', where: `script "${src}"` });
        continue;
      }
      const name = def.name ?? src;
      if (def.graph && Array.isArray(def.graph.blocks)) {
        addGraphRows(entity, def, name, enabled, add, blocks, soundFor, (n) => byName.get(n) ?? null);
      } else {
        const result = scanOf(src);
        if (result.problem) {
          add(entity, { trigger: 'Script', happens: "can't read this script", kind: 'Other', sound: CANT_TELL, animation: CANT_TELL,
            status: 'notRead', where: `script "${name}"`, notes: [result.problem] });
          continue;
        }
        addClassRows(entity, name, result, enabled, add, receiverOf, soundFor);
      }
    }
  }

  // Side panels: each one has a hotspot button; a click opens it when "openOnClick" is set.
  for (const entity of entities) {
    const panel = entity.components.panel;
    if (!panel || typeof panel !== 'object') continue;
    const label = str(panel.label) || entity.name;
    add(entity, { trigger: panel.openOnClick === true ? 'Clicked' : 'Hotspot button', happens: `Opens side panel "${label}"`,
      kind: 'Click', where: `${entity.where} side panel`, status: 'ok' });
  }

  // Each sound row used by a sound: turned into the sound list below.
  const usedBy = (soundId) => usedSounds.get(soundId) ?? [];
  const audioAssets = data.assets?.audio && typeof data.assets.audio === 'object' ? Object.keys(data.assets.audio) : [];
  const sounds = audioAssets.map((soundId) => {
    const objects = entities.filter((entity) => entity.components.audio?.sound === soundId).map((entity) => entity.name);
    const rowIds = usedBy(soundId);
    return { id: soundId, name: data.assets.audio[soundId]?.name ?? soundId, rows: rowIds.length, objects, unused: rowIds.length === 0 && objects.length === 0 };
  });

  const counted = rows.filter((row) => row.status !== 'off');
  const summary = {
    rows: rows.length,
    noneSound: counted.filter((row) => row.sound === NONE).length,
    noneAnimation: counted.filter((row) => row.animation === NONE).length,
    cantTell: counted.filter((row) => row.sound === CANT_TELL || row.animation === CANT_TELL || row.status === 'cantTell' || row.object === CANT_TELL).length,
    off: rows.filter((row) => row.status === 'off').length,
    notRead: rows.filter((row) => row.status === 'notRead').length,
    unusedSounds: sounds.filter((sound) => sound.unused).length,
  };
  // Objects of the scene with no row at all: listed apart, for the animators.
  const acted = new Set(rows.map((row) => row.objectId).filter(Boolean));
  const idle = entities.filter((entity) => entity.where === 'object' && !acted.has(entity.id)).map((entity) => ({ object: entity.name, objectId: entity.id }));
  summary.idle = idle.length;
  return { rows, summary, sounds, idle };
}

/** Rows of a visual script: each action reached from a trigger block by its flow wires. */
function addGraphRows(entity, def, name, enabled, add, blocks, soundFor, findByName) {
  const graph = def.graph;
  const list = graph.blocks.filter((block) => block && typeof block.id === 'string');
  const byId = new Map(list.map((block) => [block.id, block]));
  const wires = (Array.isArray(graph.wires) ? graph.wires : []).filter((wire) => Array.isArray(wire) && wire.length === 2);
  const status = enabled ? 'ok' : 'off';
  const detail = (block) => {
    const set = block.set ?? {};
    for (const value of Object.values(set)) if (typeof value === 'string' && value.trim() !== '') return value.trim();
    return '';
  };

  for (const trigger of list) {
    if (!trigger.type.startsWith('when.')) continue;
    const triggerName = blocks[trigger.type]?.name ?? trigger.type;
    const triggerDetail = detail(trigger);
    const label = triggerDetail ? `${triggerName} "${triggerDetail}"` : triggerName;
    const reached = new Set([trigger.id]);
    const queue = [trigger.id];
    while (queue.length) {
      const current = queue.shift();
      for (const [from, to] of wires) {
        const [fromId] = from.split('.');
        const [toId, toPort] = to.split('.');
        if (fromId !== current || !FLOW_INPUTS.has(toPort) || reached.has(toId) || !byId.has(toId)) continue;
        reached.add(toId);
        queue.push(toId);
      }
    }
    for (const id of reached) {
      if (id === trigger.id) continue;
      const block = byId.get(id);
      if (!block.type.startsWith('do.')) continue;
      const doName = blocks[block.type]?.name ?? block.type;
      const doDetail = detail(block);
      // The object the block acts on. No wire into "target" means this object. A wire from a Find block
      // with a typed name is that object; from This object, this object; any other wire is "can't tell".
      const wire = wires.find(([, to]) => to === `${block.id}.target`);
      const wired = Boolean(wire);
      const notes = [];
      let owner = { object: entity.name, objectId: entity.id, target: entity };
      let unknown = false;
      if (wired) {
        const source = byId.get(wire[0].split('.')[0]);
        if (source?.type === 'value.self') {
          // this object, as above
        } else if (source?.type === 'value.find' && str(source.set?.name) !== '') {
          const found = findByName(str(source.set.name));
          if (found) owner = { object: found.name, objectId: found.id, target: found };
          else { owner = { object: str(source.set.name), objectId: null, target: null }; unknown = true; notes.push(`no object named "${str(source.set.name)}" in the scene`); }
        } else {
          owner = { object: CANT_TELL, objectId: null, target: null };
          unknown = true;
          notes.push('the target comes from another block; not followed');
        }
      }
      const kind = KIND_OF_DO[block.type] ?? 'Move or change';
      let sound = NONE;
      let animation = NONE;
      if (unknown) {
        sound = block.type === 'do.play-sound' || block.type === 'do.sound-effect' ? CANT_TELL : sound;
        animation = block.type === 'do.animate' ? CANT_TELL : animation;
      } else if (block.type === 'do.play-sound' || block.type === 'do.sound-effect') {
        const named = str(block.set?.sound);
        const resolved = soundFor(owner.target, named ? 'literal' : 'own', named);
        sound = resolved.sound;
        if (resolved.note) notes.push(resolved.note);
      } else if (block.type === 'do.animate') {
        const clip = str(block.set?.clip);
        const usual = typeof owner.target?.components.animator?.defaultClip === 'string' ? owner.target.components.animator.defaultClip : NONE;
        animation = clip || usual;
      }
      add(entity, {
        object: owner.object, objectId: owner.objectId, trigger: label,
        happens: doDetail ? `${doName} "${doDetail}"` : doName, kind, sound, animation,
        where: `script "${name}" block ${block.id}`, status: unknown && enabled ? 'cantTell' : status, notes,
      });
    }
  }
}

/** Rows of a class script, from the calls its code makes. Calls in helper methods are shown as "not followed". */
function addClassRows(entity, name, result, enabled, add, receiverOf, soundFor) {
  const status = enabled ? 'ok' : 'off';
  for (const call of result.calls) {
    const trigger = triggerOf(call.inMethod);
    const receiver = receiverOf(entity, call.receiver);
    const notes = [];
    if (receiver.note) notes.push(receiver.note);
    if (trigger.notFollowed) notes.push('called from a helper method; the trigger is not followed');
    const where = `script "${name}" line ${call.line}`;
    // The object whose own sound or animation counts: the named one, or nobody when the code does not say.
    const subject = receiver.ok ? receiver.entity : null;
    let kind = NAMED_CALLS[call.method];
    let happens;
    let sound = NONE;
    let animation = NONE;
    if (call.method === 'playSound') {
      if (!receiver.ok) sound = CANT_TELL;
      else if (subject) {
        const resolved = soundFor(subject, call.argKind, call.arg);
        sound = resolved.sound;
        if (resolved.note) notes.push(resolved.note);
      }
      happens = call.argKind === 'literal' ? `Plays sound "${call.arg}"` : call.argKind === 'dynamic' ? 'Plays a sound named at run time' : 'Plays its own sound';
    } else if (call.method === 'playAnimation') {
      if (call.argKind === 'literal') animation = call.arg;
      else if (call.argKind === 'dynamic') animation = CANT_TELL;
      else if (subject && typeof subject.components.animator?.defaultClip === 'string') animation = subject.components.animator.defaultClip;
      else notes.push('no usual animation set; the engine fails here');
      happens = call.argKind === 'literal' ? `Plays animation "${call.arg}"` : call.argKind === 'dynamic' ? 'Plays an animation named at run time' : 'Plays its usual animation';
    } else if (call.method === 'setMood') {
      happens = call.argKind === 'literal' ? `Changes mood to "${call.arg}"` : 'Changes mood to a name made at run time';
    } else if (call.method === 'send') {
      happens = call.argKind === 'literal' ? `Sends message "${call.arg}"` : 'Sends a message named at run time';
    } else if (Object.hasOwn(EFFECT_CALLS, call.method)) {
      kind = 'Effect';
      happens = EFFECT_CALLS[call.method];
    } else if (CHANGE_CALLS.has(call.method)) {
      kind = 'Move or change';
      happens = `Calls ${call.method}()`;
    } else if (call.method.startsWith('set ')) {
      const prop = call.method.slice(4);
      kind = prop === 'screen' ? 'Other' : 'Move or change';
      happens = { position: 'Moves', rotation: 'Turns', scale: 'Resizes', visible: 'Shows or hides', screen: 'Changes its screen' }[prop];
    } else if (receiver.isGame) {
      kind = 'Other';
      happens = `Calls game.${call.method}()`;
    } else {
      continue;
    }
    add(entity, {
      object: receiver.object, objectId: receiver.objectId, trigger: trigger.label, happens, kind: kind ?? 'Other',
      sound, animation, where, status: (!receiver.ok || trigger.notFollowed) && enabled ? 'cantTell' : status, notes,
    });
  }
}

/** The trigger of a class-script method: its handler label, or "not followed" for a helper. */
function triggerOf(method) {
  if (method && Object.hasOwn(HANDLER_TRIGGERS, method)) return { label: HANDLER_TRIGGERS[method][0], kind: HANDLER_TRIGGERS[method][1], notFollowed: false };
  if (method && method.startsWith('on')) return { label: method, kind: 'Other', notFollowed: false };
  return { label: CANT_TELL, kind: 'Other', notFollowed: true };
}

// ---- output -----------------------------------------------------------------

const COLUMNS = [
  ['Object', 'object'], ['Object id', 'objectId'], ['Trigger', 'trigger'], ['What happens', 'happens'], ['Kind', 'kind'],
  ['Sound', 'sound'], ['Animation', 'animation'], ['Defined in', 'where'], ['Status', 'status'], ['Notes', 'notes'],
];

/** One CSV cell: quoted when needed, and a leading = + - @ tab or CR is neutralised so spreadsheets do not run it as a formula. */
export function csvCell(value) {
  let text = Array.isArray(value) ? value.join('; ') : value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** The rows as CSV text, one header line. */
export function actionListCsv(list) {
  const lines = [COLUMNS.map(([label]) => csvCell(label)).join(',')];
  for (const row of list.rows) lines.push(COLUMNS.map(([, key]) => csvCell(row[key])).join(','));
  return `${lines.join('\n')}\n`;
}

/** The whole list as JSON text: rows, summary and the sound list. */
export function actionListJson(list) {
  return `${JSON.stringify(list, null, 2)}\n`;
}

/**
 * The rows that match a search text and a kind ('' is every kind). The search looks at the object, the
 * trigger, what happens, the sound and the animation, without caring about capitals.
 */
export function filterActionRows(rows, { query = '', kind = '' } = {}) {
  const words = String(query).trim().toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter((row) => {
    if (kind && row.kind !== kind) return false;
    if (words.length === 0) return true;
    const text = [row.object, row.trigger, row.happens, row.sound, row.animation, row.kind].join(' ').toLowerCase();
    return words.every((word) => text.includes(word));
  });
}
