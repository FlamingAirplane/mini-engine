// What Unreal's Blueprints call each of our blocks (docs/design/ui-unreal.md, section 6). Ours are
// plain words; these go into the help text (title for the mouse, aria-description for a screen
// reader), into the side panel, and into the search of the block list. Names are our own wording of
// what the Blueprint nodes do and are not checked against Epic's pages on the day (marked [memory]
// in the design note's sense). A new block in runtime/scripting/graph/blocks.js needs a line here; a
// test fails until it has one.

export const UNREAL_BLOCK = Object.freeze({
  'when.start': 'Event BeginPlay',
  'when.frame': 'Event Tick',
  'when.click': 'On Clicked',
  'when.every': 'Set Timer by Event (looping)',
  'when.key': 'Input Action Event',
  'when.touch': 'Event Hit',
  'when.trigger': 'On Component Begin Overlap, End Overlap',
  'when.message': 'Custom Event',
  'when.animation': 'Anim Notify, On Montage Ended',
  'when.mood': 'Level Variant Sets, Switch on Variant',
  'do.log': 'Print String',
  'do.move': 'Add Actor Local Offset',
  'do.turn': 'Add Actor Local Rotation',
  'do.scale': 'Set Actor Scale 3D',
  'do.tween': 'Timeline',
  'do.look': 'Find Look at Rotation',
  'do.move-toward': 'Move Component To, VInterp To Constant',
  'do.show': 'Set Actor Hidden in Game',
  'do.colour': 'Set Vector Parameter Value',
  'do.mood': 'Switch on Variant',
  'do.retro': 'Post Process Volume (Enabled)',
  'do.animate': 'Play Animation',
  'do.play-sound': 'Play Sound 2D, Spawn Sound Attached',
  'do.sound-effect': 'Audio Component, Submix Effect',
  'do.room-sound': 'Audio Component, Occlusion and Reverb',
  'do.stop-sound': 'Stop (Audio Component)',
  'do.start-effect': 'Activate (Niagara Component)',
  'do.stop-effect': 'Deactivate (Niagara Component)',
  'do.burst': 'Spawn System at Location (Niagara)',
  'do.screen': 'Set Texture Parameter Value, Media Player Open Source',
  'do.push': 'Add Impulse',
  'do.speed': 'Set Physics Linear Velocity',
  'do.spawn': 'Spawn Actor from Class',
  'do.remove': 'Destroy Actor',
  'do.send': 'Call Event Dispatcher, Blueprint Interface Message',
  'do.keep': 'Seamless Travel',
  'do.load-scene': 'Open Level',
  'do.menu': 'Create Widget, Add to Viewport',
  'flow.if': 'Branch',
  'flow.wait': 'Delay',
  'flow.repeat': 'For Loop',
  'flow.once': 'DoOnce',
  'flow.toggle': 'FlipFlop',
  'flow.sequence': 'Sequence',
  'value.number': 'Make Literal Float',
  'value.text': 'Make Literal String',
  'value.yes-no': 'Make Literal Bool',
  'value.colour': 'Make Linear Color',
  'value.position': 'Make Vector',
  'value.place': 'Get Actor Location',
  'value.self': 'Get a Reference to Self',
  'value.find': 'Get All Actors with Tag',
  'value.exists': 'Is Valid',
  'value.distance': 'Distance (Vector)',
  'value.random': 'Random Float in Range',
  'value.time': 'Get Game Time in Seconds',
  'value.maths': 'Add, Subtract, Multiply, Divide',
  'value.compare': 'Equal, Less, Greater',
  'value.and': 'AND Boolean',
  'value.or': 'OR Boolean',
  'value.not': 'NOT Boolean',
  'memory.set': 'Set (a variable)',
  'memory.change': 'Set with Add, Increment Int',
  'memory.read': 'Get (a variable)',
});

/** The settings of a block that most people never touch. They go under "Advanced", closed. */
export const ADVANCED_ROWS = Object.freeze(['again', 'fade', 'rate', 'pan', 'stopAt']);

/** Our block name with Unreal's, for the mouse and for a screen reader. */
export const blockHelp = (type, name, help) => `${help ?? name}${UNREAL_BLOCK[type] ? ` Unreal: ${UNREAL_BLOCK[type]}.` : ''}`;
