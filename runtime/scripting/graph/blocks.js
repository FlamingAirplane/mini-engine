// The blocks of a visual script (docs/design/visual-scripting.md, section 2). The builder, the check,
// the canvas, the search list and `script blocks` all read this catalogue. A new block is one entry.
//
// An entry has:
//   group, name, help   what people read
//   fields              chosen or typed inside the block, never wired:
//                       { label, type, start } or { label, choices, start } or { label, variable: [types] or true }
//   inputs              typed or wired: { label, type, start?, min?, max?, whole?, optional? }
//                       An object input is "this object" unless it is wired; `optional` allows "nothing" there.
//                       The type "place" takes an object or a position.
//   outputs             values it gives: { label, type }; the type "chosen" is the one in the field `kind`;
//                       `sure` says that an object is never "nothing"
// and one of these three:
//   event + gives       a When: the event function, and the words in it that hold its outputs
//   run                 a step: gives its lines; go('yes') stands for the steps wired to the output "yes"
//   value               a value: gives one expression, or three for a position
//
// A When can also say: `only(args)`, a condition that lets it run; `interval(args)`, seconds between runs
// (its function is then set up in onStart()). `event` and `gives` may be functions of the fields.
// `usesDt(args)` says that a step needs the seconds of the last frame, which it finds in this.dt.
//
// Steps also say: `outs` (flow outputs), `then` (the one that simply comes next), `ways` (how the
// others run: 'one' of them, 'all' in turn, or 'rounds'), `skips` (may run none of them), `waits`,
// and `keeps` (the start value of a field of its own, `own`). `waits` is true, or a function of the values
// set in the block that says whether this one waits (see waitsOf). An output `on` one flow output is known only there.
//
// run() and value() get expressions, never what was typed: typed text becomes code in quote() (build.js) only.
// Chosen words (a key, "hide", a shape) arrive as they are, after the check has found them in their list.

import { PRIMITIVES, SCREEN_SHOWS } from '../../../core/schema.js';

/** What people read for each type, and what a value is before anybody sets it. */
export const TYPES = Object.freeze({
  number: { words: 'a number', start: 0 },
  text: { words: 'text', start: '' },
  'yes-no': { words: 'yes or no', start: false },
  position: { words: 'a position', start: Object.freeze([0, 0, 0]) },
  colour: { words: 'a colour', start: '#ffffff' },
  object: { words: 'an object', start: null },
});

/** Stands for the steps behind a flow output, among the lines of run(). */
export const go = (output) => ({ output });

const number = (label, start = 0, limits = {}) => ({ label, type: 'number', start, ...limits });
const yesNo = (label) => ({ label, type: 'yes-no' });
const object = (label = 'object') => ({ label, type: 'object' });
const gives = (type, label = 'value') => ({ value: { label, type } });
const position = (label, start = [0, 0, 0]) => ({ label, type: 'position', start: Object.freeze(start) });
const place = (label) => ({ label, type: 'place' });
const choice = (label, choices) => ({ label, choices: Object.freeze(choices), start: choices[0] });
const typed = (label, start = '') => ({ label, type: 'text', start });
const flag = (label) => ({ label, type: 'yes-no', start: false });

/** One line for every part that changes something; `still` is the number that changes nothing. */
const axes = (parts, still, line) => ['x', 'y', 'z'].flatMap((axis, i) => (parts[i] === still ? [] : [line(axis, parts[i])]));
/** An optional name, as an argument: nothing when the field was left empty. */
const named = (text) => (text === '""' ? 'undefined' : text);

/** What "Set sound effect" gives setSoundEffect() for each choice. What the block has no field for keeps its usual value. */
const SOUND_EFFECTS = {
  'low-pass filter': ({ frequency }) => `filter: { type: "lowpass", frequency: ${frequency} }`,
  'high-pass filter': ({ frequency }) => `filter: { type: "highpass", frequency: ${frequency} }`,
  echo: ({ strength, delay }) => `echo: { mix: ${strength}, delay: ${delay} }`,
  reverb: ({ strength, length }) => `reverb: { mix: ${strength}, seconds: ${length} }`,
  'no effect': () => 'filter: null, echo: null, reverb: null',
};

const KEYS = ['space', 'up', 'down', 'left', 'right', ...'abcdefghijklmnopqrstuvwxyz', ...'0123456789', 'enter', 'shift', 'ctrl', 'alt', 'escape', 'tab'];
const KEY_MOMENTS = { 'goes down': ", 'pressed'", 'goes up': ", 'released'", 'is held': '' };
/** What "message arrives" reads for each kind. A value of another kind counts as nothing. */
const MESSAGE_VALUES = {
  number: '(Number.isFinite(data) ? data : 0)',
  text: '(typeof data === "string" ? data : "")',
  'yes-no': '(data === true)',
};

/** What a value looks like as text. */
function asText(value, type) {
  if (type === 'position') return `[${value.join(', ')}].join(", ")`;
  if (type === 'yes-no') return `(${value} ? "yes" : "no")`;
  if (type === 'object') return `(${value} === null ? "nothing" : ${value}.name)`;
  return type === 'number' ? `String(${value})` : value;
}

/** A value as one expression, for a variable. A position is copied: the engine's own one is live. */
const asOne = (value) => (Array.isArray(value) ? `[${value.join(', ')}]` : value);

const MATHS = {
  '+': (a, b) => `${a} + ${b}`,
  '-': (a, b) => `${a} - ${b}`,
  '*': (a, b) => `${a} * ${b}`,
  '/': (a, b) => `${b} === 0 ? 0 : ${a} / ${b}`,
  smaller: (a, b) => `Math.min(${a}, ${b})`,
  larger: (a, b) => `Math.max(${a}, ${b})`,
  round: (a) => `Math.round(${a})`,
  sine: (a) => `Math.sin(${a})`,
};

function same(a, b, type) {
  if (type !== 'position') return `${a} === ${b}`;
  return a.map((part, i) => `${part} === ${b[i]}`).join(' && ');
}
const COMPARE = {
  '=': same,
  'not =': (a, b, type) => `!(${same(a, b, type)})`,
  '<': (a, b) => `${a} < ${b}`,
  '>': (a, b) => `${a} > ${b}`,
};

/** What "Glide" changes for each choice: the field of tween(), and the input that holds its goal. */
const GLIDES = {
  move: 'position',
  turn: 'rotation',
  scale: 'scale',
  'change colour': 'color',
  fade: 'opacity',
};

/** The goal of a "Glide" as code. "by" adds to the value of now (scale: multiplies it), "to" is the goal itself. */
function glideGoal({ target, change, how, position, rotation, scale, colour, opacity }) {
  const field = GLIDES[change];
  if (field === 'color') return colour;
  if (field === 'opacity') return opacity;
  const parts = { position, rotation, scale }[field];
  if (how === 'to') return `[${parts.join(', ')}]`;
  const [sign, still] = field === 'scale' ? ['*', '1'] : ['+', '0'];
  // A part that is more than one name or number stays together. Plain ones are written as before.
  const whole = (part) => (String(part).includes(' ') ? `(${part})` : part);
  return `[${['x', 'y', 'z'].map((axis, i) => `${target}.${field}.${axis}${parts[i] === still ? '' : ` ${sign} ${whole(parts[i])}`}`).join(', ')}]`;
}

/** For a When: what happens when the event comes again while its steps still wait. */
export const AGAIN = Object.freeze(['ignore it', 'start another']);
const again = { label: 'again while it waits', choices: AGAIN, start: AGAIN[0] };

export const BLOCKS = Object.freeze({
  // --- When ------------------------------------------------------------------
  'when.start': {
    group: 'When', name: 'Game starts', help: 'Runs once, when the object enters the game. Unity: Start.',
    event: 'onStart()',
  },
  'when.frame': {
    group: 'When', name: 'Every frame', help: 'Runs about 60 times a second. Multiply speeds by the seconds it gives. Unity: Update.',
    event: 'onUpdate(dt)', gives: { seconds: 'dt' },
    outputs: { seconds: { label: 'seconds since last frame', type: 'number' } },
  },
  'when.click': {
    group: 'When', name: 'Clicked', help: 'Runs when the object is clicked or tapped. Unity: OnMouseDown.',
    event: 'onClick(hit)', gives: { place: 'hit.point' },
    fields: { again }, outputs: { place: { label: 'place', type: 'position' } },
  },
  'when.every': {
    group: 'When', name: 'Every N seconds', help: 'Runs again and again, this many seconds apart, but at most once per frame. Unity: InvokeRepeating.',
    event: 'onStart()', interval: ({ seconds }) => seconds,
    fields: { seconds: number('seconds', 1, { min: 0 }), again },
  },
  'when.key': {
    group: 'When', name: 'Key or button', help: 'Runs when a key goes down, goes up or is held. On a phone, the round button is "space" and the stick is the arrow keys. Unity: Input.GetKeyDown.',
    event: 'onUpdate(dt)', only: ({ key, moment }) => `game.input.key("${key}"${KEY_MOMENTS[moment]})`,
    fields: { key: choice('key', KEYS), moment: choice('when it', Object.keys(KEY_MOMENTS)), again },
  },
  'when.touch': {
    group: 'When', name: 'Touches', help: 'Runs when this object bumps into another one, or lets go of it. Both need a collider. Unity: OnCollisionEnter.',
    event: ({ moment }) => (moment === 'ends' ? 'onCollisionEnd(other)' : 'onCollision(other)'),
    only: ({ name }) => (name === '""' ? null : `other.name === ${name}`),
    gives: { other: 'other' }, outputs: { other: { label: 'other object', type: 'object', sure: true } },
    fields: { name: typed('only by (name)'), moment: choice('when it', ['begins', 'ends']), again },
  },
  'when.trigger': {
    group: 'When', name: 'Trigger', help: 'Runs when an object goes into a trigger, or out of it. One of the two has a collider that is a trigger. Unity: OnTriggerEnter.',
    event: ({ moment }) => (moment === 'leaves' ? 'onTriggerExit(other)' : 'onTriggerEnter(other)'),
    only: ({ name }) => (name === '""' ? null : `other.name === ${name}`),
    gives: { other: 'other' }, outputs: { other: { label: 'other object', type: 'object', sure: true } },
    fields: { name: typed('only by (name)'), moment: choice('when it', ['enters', 'leaves']), again },
  },
  'when.message': {
    group: 'When', name: 'Message arrives', help: 'Runs when a script sends this object a message with this name. Unity: SendMessage.',
    event: 'onMessage(name, data)', only: ({ message }) => `name === ${message}`,
    gives: ({ kind }) => ({ value: MESSAGE_VALUES[kind] }), outputs: { value: { label: 'value', type: 'chosen' } },
    fields: { message: typed('message name', 'message'), kind: choice('kind of value', Object.keys(MESSAGE_VALUES)), again },
  },
  'when.animation': {
    group: 'When', name: 'Animation ends', help: 'Runs when an animation that plays once is over. Leave the name empty for any of them. Unity: Animation Event.',
    event: 'onAnimationFinished(clip)', only: ({ clip }) => (clip === '""' ? null : `clip === ${clip}`),
    fields: { clip: typed('animation (empty: any)'), again },
  },
  'when.mood': {
    group: 'When', name: 'Mood changed', help: 'Runs when the scene goes to another mood. Leave the mood empty for any of them. "Mood" gives its id, or empty text without a mood. Unity: activeSceneChanged.',
    event: 'onMood(mood)', only: ({ name }) => (name === '""' ? null : `mood === ${name}`),
    gives: { mood: '(mood ?? "")' }, outputs: { mood: { label: 'mood', type: 'text' } },
    fields: { name: typed('mood (empty: any)'), again },
  },

  // --- Do --------------------------------------------------------------------
  'do.log': {
    group: 'Do', name: 'Log', help: 'Writes something in the log. Unity: Debug.Log.',
    inputs: { value: { label: 'value', type: 'any', start: '' } },
    run: ({ value, types }) => [`game.log(${asText(value, types.value)});`],
  },
  'do.move': {
    group: 'Do', name: 'Move', help: 'Moves the object by these metres. With "per second" they are metres in one second. Unity: Translate.',
    fields: { perSecond: flag('per second') }, inputs: { target: object(), by: position('by') },
    usesDt: ({ perSecond }) => perSecond === 'true',
    run: ({ target, by, perSecond }) => axes(by, '0', (axis, amount) => `${target}.position.${axis} += ${amount}${perSecond === 'true' ? ' * this.dt' : ''};`),
  },
  'do.turn': {
    group: 'Do', name: 'Turn', help: 'Turns the object by these degrees, or to them. "Per second" counts with "by" only. Unity: Rotate.',
    fields: { how: choice('how', ['by', 'to']), perSecond: flag('per second') }, inputs: { target: object(), degrees: position('degrees') },
    usesDt: ({ how, perSecond }) => how === 'by' && perSecond === 'true',
    run: ({ target, degrees, how, perSecond }) => (how === 'to'
      ? [`${target}.rotation.set(${degrees.join(', ')});`]
      : axes(degrees, '0', (axis, amount) => `${target}.rotation.${axis} += ${amount}${perSecond === 'true' ? ' * this.dt' : ''};`)),
  },
  'do.scale': {
    group: 'Do', name: 'Scale', help: 'Makes the object bigger or smaller: "by" multiplies its size, "to" sets it. Unity: localScale.',
    fields: { how: choice('how', ['by', 'to']) }, inputs: { target: object(), size: position('size', [1, 1, 1]) },
    run: ({ target, size, how }) => (how === 'to'
      ? [`${target}.scale.set(${size.join(', ')});`]
      : axes(size, '1', (axis, amount) => `${target}.scale.${axis} *= ${amount};`)),
  },
  'do.tween': {
    group: 'Do', name: 'Glide', help: 'Changes the object smoothly over some seconds: it moves, turns, grows, changes colour or fades. Choose what under "change"; only that goal counts. "By" adds to what it is now (size: multiplies), "to" is the goal. Unity: DOTween.',
    fields: {
      change: choice('change', Object.keys(GLIDES)), how: choice('how (not colour, fade)', ['by', 'to']),
      ease: choice('ease', ['in out', 'in', 'out', 'linear']), wait: flag('wait until done'),
    },
    inputs: {
      target: object(), position: position('metres (move)', [0, 1, 0]), rotation: position('degrees (turn)', [0, 90, 0]),
      scale: position('size (scale)', [1.5, 1.5, 1.5]), colour: { label: 'colour', type: 'colour', start: '#ff8800' },
      opacity: number('opacity (fade)', 0, { min: 0, max: 1 }), seconds: number('seconds', 1, { min: 0 }),
    },
    waits: (set) => set.wait === true,
    run: (args) => {
      const { target, change, seconds, ease, wait } = args;
      const call = `${target}.tween({ ${GLIDES[change]}: ${glideGoal(args)} }, { seconds: ${seconds}, ease: "${ease}" })`;
      // It asks again in each frame, so Pause holds these steps as it holds the change itself.
      return [wait === 'true' ? `yield* ${call}.frames();` : `${call};`];
    },
  },
  'do.look': {
    group: 'Do', name: 'Look at', help: 'Turns the object to face another object or a place in the world. Unity: LookAt.',
    inputs: { target: object(), at: place('at') },
    run: ({ target, at }) => [`${target}.lookAt(${asOne(at)});`],
  },
  'do.move-toward': {
    group: 'Do', name: 'Move toward', help: 'Moves one frame\'s worth toward an object or a place, so use it in "Every frame". "Arrived" says yes once it is there. Unity: MoveTowards.',
    inputs: { target: object(), goal: place('goal'), speed: number('metres per second', 1, { min: 0 }), stopAt: number('stop at (metres)', 0, { min: 0 }) },
    outputs: { arrived: { label: 'arrived', type: 'yes-no' } },
    usesDt: () => true,
    run: ({ target, goal, speed, stopAt, out }) => [`const ${out.arrived} = ${target}.moveToward(${asOne(goal)}, ${speed} * this.dt, ${stopAt});`],
  },
  'do.show': {
    group: 'Do', name: 'Show or hide', help: 'Shows the object, hides it, or switches over between the two. Unity: SetActive.',
    fields: { how: choice('how', ['show', 'hide', 'switch over']) }, inputs: { target: object() },
    run: ({ target, how }) => [`${target}.visible = ${how === 'switch over' ? `!${target}.visible` : how === 'show'};`],
  },
  'do.colour': {
    group: 'Do', name: 'Change colour', help: 'Gives the object another colour. Unity: material.color.',
    inputs: { target: object(), colour: { label: 'colour', type: 'colour', start: '#ffffff' } },
    run: ({ target, colour }) => [`${target}.setColor(${colour});`],
  },
  'do.mood': {
    group: 'Do', name: 'Change mood', help: 'Changes light, colours, sky and fog to a mood of the scene. Type its id, such as lights-off. Leave it empty to go back to the plain scene. Unity: RenderSettings.',
    fields: { name: typed('mood (empty: none)') },
    run: ({ name }) => [`game.setMood(${name === '""' ? 'null' : name});`],
  },
  'do.retro': {
    group: 'Do', name: 'Set retro look', help: 'Turns the retro look (the old-screen, bit-crushed picture) on or off. The player can also switch it. Unity: a post-process volume switched on or off.',
    fields: { on: choice('retro look', ['on', 'off']) },
    run: ({ on }) => [`game.setRetroLook(${on === 'on'});`],
  },
  'do.animate': {
    group: 'Do', name: 'Play animation', help: 'Plays an animation of the model. Leave the name empty for its usual one. Unity: Animator.Play.',
    fields: { clip: typed('animation'), loop: choice('how often', ['once', 'loop']) },
    inputs: { target: object(), fade: number('fade (seconds)', 0.2, { min: 0 }) },
    run: ({ target, clip, loop, fade }) => [`${target}.playAnimation(${named(clip)}, { loop: ${loop === 'loop'}, fade: ${fade} });`],
  },
  'do.play-sound': {
    group: 'Do', name: 'Play sound', help: 'Plays a sound of the scene. Leave the name empty for the sound of the object. Speed 1 and pan 0 leave those of the object as they are. Unity: AudioSource.Play.',
    fields: { sound: typed('sound'), loop: flag('loop') },
    inputs: {
      target: object(), volume: number('volume', 1, { min: 0, max: 1 }),
      rate: number('speed', 1, { min: 0.25, max: 4 }), pan: number('pan (-1 left, 1 right)', 0, { min: -1, max: 1 }),
    },
    run: ({ target, sound, volume, loop, rate, pan }) => [
      `${target}.playSound(${named(sound)}, { volume: ${volume}, loop: ${loop}${rate === '1' ? '' : `, rate: ${rate}`}${pan === '0' ? '' : `, pan: ${pan}`} });`,
    ],
  },
  'do.sound-effect': {
    group: 'Do', name: 'Set sound effect', help: 'Changes how a sound of this object is heard, also while it plays. Leave the name empty for the sound of the object. Unity: AudioLowPassFilter, AudioEchoFilter, AudioReverbFilter.',
    fields: { sound: typed('sound'), effect: choice('effect', Object.keys(SOUND_EFFECTS)) },
    inputs: {
      target: object(), frequency: number('frequency (filter)', 1000, { min: 20, max: 20000 }),
      strength: number('strength (echo, reverb)', 0.3, { min: 0, max: 1 }),
      delay: number('seconds between echoes', 0.25, { min: 0.001, max: 5 }), length: number('seconds of reverb', 1.5, { min: 0.1, max: 10 }),
    },
    run: ({ target, sound, effect, ...numbers }) => [`${target}.setSoundEffect(${named(sound)}, { ${SOUND_EFFECTS[effect](numbers)} });`],
  },
  'do.room-sound': {
    group: 'Do', name: 'Set room sound', help: 'Turns ray-traced sound on or off for the whole scene: walls muffle sounds and rooms echo. Unity: an audio occlusion and reverb system.',
    fields: { on: { label: 'room sound', type: 'yes-no', start: true } },
    run: ({ on }) => [`game.setAudioRays(${on});`],
  },
  'do.stop-sound': {
    group: 'Do', name: 'Stop sound', help: 'Stops a sound of this object. Leave the name empty to stop all of its sounds. Unity: AudioSource.Stop.',
    fields: { sound: typed('sound') }, inputs: { target: object() },
    run: ({ target, sound }) => [`${target}.stopSound(${sound === '""' ? '' : sound});`],
  },
  'do.start-effect': {
    group: 'Do', name: 'Start effect', help: 'Starts the visual effect of an object, such as its fire or rain. Unity: ParticleSystem.Play.',
    inputs: { target: object() },
    run: ({ target }) => [`${target}.startEffect();`],
  },
  'do.stop-effect': {
    group: 'Do', name: 'Stop effect', help: 'Stops the visual effect of an object. What is already in the air finishes. Unity: ParticleSystem.Stop.',
    inputs: { target: object() },
    run: ({ target }) => [`${target}.stopEffect();`],
  },
  'do.burst': {
    group: 'Do', name: 'Burst', help: 'One short puff of the visual effect of an object. Unity: ParticleSystem.Emit.',
    inputs: { target: object() },
    run: ({ target }) => [`${target}.burst();`],
  },
  'do.screen': {
    group: 'Do', name: 'Show on screen', help: 'Changes what the screen of an object shows. Leave the asset empty to keep the one it has. Unity: RawImage, VideoPlayer.',
    fields: { show: choice('show', SCREEN_SHOWS), asset: typed('asset (empty: keep)') },
    inputs: { target: object() },
    run: ({ target, show, asset }) => [
      `${target}.screen.show = ${JSON.stringify(show)};${asset === '""' ? '' : ` ${target}.screen.asset = ${asset};`}`,
    ],
  },
  'do.push': {
    group: 'Do', name: 'Push', help: 'Gives an object with a dynamic rigidbody one push. Unity: AddForce with Impulse.',
    inputs: { target: object(), by: position('by') },
    run: ({ target, by }) => [`${target}.applyImpulse(${by.join(', ')});`],
  },
  'do.speed': {
    group: 'Do', name: 'Set speed', help: 'Sets how fast an object with a dynamic rigidbody moves, in metres per second. Unity: velocity.',
    inputs: { target: object(), to: position('to') },
    run: ({ target, to }) => [`${target}.velocity.set(${to.join(', ')});`],
  },
  'do.spawn': {
    group: 'Do', name: 'Spawn', help: 'Makes a new object: a copy of one with this name, or a simple shape. Unity: Instantiate.',
    fields: { what: choice('what', ['copy of', 'shape']), name: typed('copy of (name)'), shape: choice('shape', [...PRIMITIVES]) },
    inputs: { colour: { label: 'colour of the shape', type: 'colour', start: '#ffffff' }, at: position('at') },
    outputs: { object: { label: 'new object', type: 'object', sure: true } },
    run: ({ what, name, shape, colour, at, out }) => [
      `const ${out.object} = game.spawn(${what === 'shape' ? `{ primitive: "${shape}", color: ${colour} }` : name}, { position: ${asOne(at)} });`,
    ],
  },
  'do.remove': {
    group: 'Do', name: 'Remove', help: 'Takes the object out of the game at the end of this frame. Unity: Destroy.',
    inputs: { target: object() },
    run: ({ target }) => [`${target}.destroy();`],
  },
  'do.send': {
    group: 'Do', name: 'Send message', help: 'Sends a message with a value to one object, or to everyone. It arrives later in the same frame or in the next one. Unity: SendMessage.',
    fields: { to: choice('to', ['one object', 'everyone']), message: typed('message name', 'message') },
    inputs: { object: object(), value: { label: 'value', type: 'any', start: '' } },
    run: ({ to, message, object: which, value }) => [
      `${to === 'everyone' ? 'game.broadcast' : `${which}.send`}(${message}, ${asOne(value)});`,
    ],
  },
  'do.keep': {
    group: 'Do', name: 'Keep when the scene changes', help: 'Keeps this object, with its parts, when the game goes to another scene. It keeps its place and its scripts start again there. Unity: DontDestroyOnLoad.',
    inputs: { target: object() },
    run: ({ target }) => [`game.keep(${target});`],
  },
  'do.load-scene': {
    group: 'Do', name: 'Load scene', help: 'Switches the game to another scene of the project by its id. Game variables stay, and objects marked with Keep go along. Unity: SceneManager.LoadScene.',
    fields: { scene: typed('scene id', '') },
    run: ({ scene }) => [`game.loadScene(${scene});`],
  },
  'do.menu': {
    group: 'Do', name: 'Show menu', help: 'Shows a start menu or pause screen over the game and pauses it. A button with a scene goes there; the resume button closes the menu, and Escape resumes. Leave a button label empty to hide that button. Unity: a Canvas with buttons.',
    fields: {
      title: typed('title', 'Menu'),
      label1: typed('button 1', ''), scene1: typed('button 1 goes to scene', ''),
      label2: typed('button 2', ''), scene2: typed('button 2 goes to scene', ''),
      resume: typed('resume button', 'Resume'),
    },
    // A button with a label must say where it goes; the engine would refuse it at play time otherwise.
    // A menu with no button at all (every label empty) would open with nothing to press, so it is refused too.
    refuse: (valueOf) => {
      const problems = [1, 2].flatMap((n) => (valueOf(`label${n}`) !== '' && valueOf(`scene${n}`) === ''
        ? [{ input: `scene${n}`, message: `Button ${n} has a label but no scene. Type the scene it goes to, or leave the label empty.` }]
        : []));
      if (valueOf('label1') === '' && valueOf('label2') === '' && valueOf('resume') === '') {
        problems.push({ input: 'resume', message: 'The menu has no button. Give one a label: a button with a scene, or the resume button.' });
      }
      return problems;
    },
    run: ({ title, label1, scene1, label2, scene2, resume }) => {
      const items = [];
      if (label1 !== '""') items.push(`{ label: ${label1}, scene: ${scene1} }`);
      if (label2 !== '""') items.push(`{ label: ${label2}, scene: ${scene2} }`);
      if (resume !== '""') items.push(`{ label: ${resume}, resume: true }`);
      return [`game.showMenu({ title: ${title}, items: [${items.join(', ')}] });`];
    },
  },

  // --- Flow ------------------------------------------------------------------
  'flow.if': {
    group: 'Flow', name: 'If', help: 'Goes one of two ways, and then on with "after". Unity: If.',
    inputs: { test: yesNo('test') },
    outs: { yes: 'yes', no: 'no', after: 'after' }, then: 'after', ways: 'one',
    run: ({ test, wired }) => [`if (${test}) {`, go('yes'), ...(wired.no ? ['} else {', go('no')] : []), '}'],
  },
  'flow.wait': {
    group: 'Flow', name: 'Wait', help: 'Goes on after this many seconds. 0 waits until the next frame. Unity: WaitForSeconds.',
    inputs: { seconds: number('seconds', 1, { min: 0 }) }, waits: true,
    run: ({ seconds }) => [`yield ${seconds};`],
  },
  'flow.repeat': {
    group: 'Flow', name: 'Repeat', help: 'Runs the same steps several times, and then goes on with "after". Rounds count from 1. Unity: For Loop.',
    fields: { most: number('at most', 100, { min: 1, max: 1000, whole: true }) },
    inputs: { times: number('times', 3, { min: 0, max: 1000, whole: true }) },
    outputs: { round: { label: 'round number', type: 'number', on: 'each' } },
    outs: { each: 'each round', after: 'after' }, then: 'after', ways: 'rounds',
    // A wired number may change while the rounds run, so it is worked out once, before the first.
    run: ({ times, most, out: { round }, wired }) => {
      const [also, last] = wired.times ? [`, ${round}end = Math.min(${times}, ${most})`, `${round}end`] : ['', times];
      return [`for (let ${round} = 1${also}; ${round} <= ${last}; ${round}++) {`, go('each'), '}'];
    },
  },
  'flow.once': {
    group: 'Flow', name: 'Do once', help: 'Lets the steps through the first time only. Unity: Once.',
    outs: { next: 'next' }, then: null, ways: 'one', skips: true, keeps: 'false',
    run: ({ own }) => [`if (!${own}) {`, `${own} = true;`, go('next'), '}'],
  },
  'flow.toggle': {
    group: 'Flow', name: 'Toggle', help: 'First one way, the next time the other way, and so on. Unity: Flip Flop.',
    outs: { first: 'first', second: 'second' }, then: null, ways: 'one', keeps: 'false',
    run: ({ own, wired }) => [`${own} = !${own};`, `if (${own}) {`, go('first'), ...(wired.second ? ['} else {', go('second')] : []), '}'],
  },
  'flow.sequence': {
    group: 'Flow', name: 'Sequence', help: 'Runs 1, then 2, then 3, then 4. A Wait in 1 also delays 2. Unity: Sequence.',
    outs: { 1: '1', 2: '2', 3: '3', 4: '4' }, then: null, ways: 'all',
    run: () => [go('1'), go('2'), go('3'), go('4')],
  },

  // --- Values ----------------------------------------------------------------
  'value.number': {
    group: 'Values', name: 'Number', help: 'A number that you type.',
    fields: { number: number('number') }, outputs: gives('number'), inline: true,
    value: ({ number: typed }) => typed,
  },
  'value.text': {
    group: 'Values', name: 'Text', help: 'Text that you type, or any wired value turned into text.',
    inputs: { value: { label: 'value', type: 'any', start: '' } }, outputs: gives('text'),
    value: ({ value, types }) => asText(value, types.value),
  },
  'value.yes-no': {
    group: 'Values', name: 'Yes or no', help: 'Yes or no, as you choose.',
    fields: { answer: { label: 'answer', type: 'yes-no', start: true } }, outputs: gives('yes-no'), inline: true,
    value: ({ answer }) => answer,
  },
  'value.colour': {
    group: 'Values', name: 'Colour', help: 'A colour that you choose.',
    fields: { colour: { label: 'colour', type: 'colour', start: '#ffffff' } }, outputs: gives('colour'), inline: true,
    value: ({ colour }) => colour,
  },
  'value.position': {
    group: 'Values', name: 'Position', help: 'Three numbers as one position, turn or size. Unity: Vector3.',
    inputs: { x: number('x'), y: number('y'), z: number('z') }, outputs: gives('position', 'position'), inline: true,
    value: ({ x, y, z }) => [x, y, z],
  },
  'value.place': {
    group: 'Values', name: 'Position of', help: 'Where an object is, seen from the group it is in. Unity: localPosition.',
    inputs: { object: object() }, outputs: gives('position', 'position'),
    value: ({ object: which }) => `${which}.position`,
  },
  'value.self': {
    group: 'Values', name: 'This object', help: 'The object that this script is on. Unity: gameObject.',
    outputs: gives('object', 'object'), inline: true,
    value: () => 'this.entity',
  },
  'value.find': {
    group: 'Values', name: 'Find object', help: 'The first object with this name, or nothing. Unity: GameObject.Find.',
    fields: { name: { label: 'name', type: 'text', start: '' } }, outputs: gives('object', 'object'),
    value: ({ name }) => `game.find(${name})`,
  },
  'value.exists': {
    group: 'Values', name: 'Is there', help: 'Yes when Find object found something. Put it in an If before you use the object.',
    inputs: { object: { ...object(), optional: true } }, outputs: gives('yes-no', 'answer'),
    value: ({ object: which }) => `${which} !== null`,
  },
  'value.distance': {
    group: 'Values', name: 'Distance', help: 'How far two objects are from each other, in metres. Unity: Vector3.Distance.',
    inputs: { from: object('from'), to: object('to') }, outputs: gives('number', 'metres'),
    value: ({ from, to }) => `${from}.distanceTo(${to})`,
  },
  'value.random': {
    group: 'Values', name: 'Random', help: 'A new number for each block that uses it. Store it in a variable to use the same one twice. Unity: Random.Range.',
    inputs: { from: number('from', 0), to: number('to', 1) }, outputs: gives('number', 'number'),
    value: ({ from, to }) => `${from} + game.random() * (${to} - ${from})`,
  },
  'value.time': {
    group: 'Values', name: 'Time', help: 'Seconds since the game started. Unity: Time.time.',
    outputs: gives('number', 'seconds'),
    value: () => 'game.time',
  },
  'value.maths': {
    group: 'Values', name: 'Maths', help: 'Works with two numbers; "round" and "sine" use only the first. Dividing by 0 gives 0.',
    fields: { how: { label: 'how', choices: Object.keys(MATHS), start: '+' } },
    inputs: { a: number('first'), b: number('second') }, outputs: gives('number', 'result'),
    value: ({ a, b, how }) => MATHS[how](a, b),
  },
  'value.compare': {
    group: 'Values', name: 'Compare', help: 'Asks how two values of the same type compare. < and > are for numbers.',
    fields: { how: { label: 'how', choices: Object.keys(COMPARE), start: '=' } },
    inputs: { a: { label: 'first', type: 'same' }, b: { label: 'second', type: 'same' } }, outputs: gives('yes-no', 'answer'),
    value: ({ a, b, how, types }) => COMPARE[how](a, b, types.a),
  },
  'value.and': {
    group: 'Values', name: 'And', help: 'Yes when both are yes. Both sides are always worked out.',
    inputs: { a: yesNo('first'), b: yesNo('second') }, outputs: gives('yes-no', 'answer'),
    value: ({ a, b }) => `${a} && ${b}`,
  },
  'value.or': {
    group: 'Values', name: 'Or', help: 'Yes when at least one is yes. Both sides are always worked out.',
    inputs: { a: yesNo('first'), b: yesNo('second') }, outputs: gives('yes-no', 'answer'),
    value: ({ a, b }) => `${a} || ${b}`,
  },
  'value.not': {
    group: 'Values', name: 'Not', help: 'Turns yes into no and no into yes.',
    inputs: { a: yesNo('value') }, outputs: gives('yes-no', 'answer'),
    value: ({ a }) => `!${a}`,
  },

  // --- Memory ----------------------------------------------------------------
  'memory.set': {
    group: 'Memory', name: 'Set variable', help: 'Puts a value in a variable, which keeps it until it is set again.',
    fields: { variable: { label: 'variable', variable: true } }, inputs: { to: { label: 'to', type: 'variable' } },
    run: ({ variable, to }) => [`${variable} = ${asOne(to)};`],
  },
  'memory.change': {
    group: 'Memory', name: 'Change variable', help: 'Adds to a number variable. Use a number below 0 to take away.',
    fields: { variable: { label: 'variable', variable: ['number'] } }, inputs: { by: number('by', 1) },
    run: ({ variable, by }) => [`${variable} += ${by};`],
  },
  'memory.read': {
    group: 'Memory', name: 'Read variable', help: 'The value that is in a variable now.',
    fields: { variable: { label: 'variable', variable: true } }, outputs: gives('variable'), inline: true,
    value: ({ variable, types }) => (types.variable === 'position' ? [0, 1, 2].map((i) => `${variable}[${i}]`) : variable),
  },
});

/** The entry of a block type, or null. A type like "constructor" is not one. */
export const blockOf = (type) => (Object.hasOwn(BLOCKS, type) ? BLOCKS[type] : null);

/** Does a block with these set values make the steps behind it wait? */
export const waitsOf = (def, set) => (typeof def.waits === 'function' ? def.waits(set) : Boolean(def.waits));

/** The flow outputs of an entry, { name: label }. Values have none. */
export const outsOf = (def) => def.outs ?? (def.value ? {} : { next: 'next' });

/** The flow output whose steps simply come next, or null. */
export const thenOf = (def) => (def.then === undefined ? 'next' : def.then);
