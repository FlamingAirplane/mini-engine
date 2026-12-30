// Starter scripts offered by the script panel (decision D15).
// Each one is a class with a single idea, and its settings named at the top.
// They use only the script API in docs/SCRIPT_API.md.
// `behaviour`: what an object must be for the script to work (BEHAVIOURS in editor/lib/inspector.js).

export const SCRIPT_TEMPLATES = [
  {
    id: 'spin',
    name: 'Spin',
    description: 'Turns the object round and round.',
    source: `// Turns the object round and round.
class Spin extends Script {
  speed = 90; // degrees per second (a minus number turns the other way)

  onUpdate(dt) {
    this.entity.rotation.y += this.speed * dt;
  }
}
`,
  },
  {
    id: 'bob',
    name: 'Bob up and down',
    description: 'Floats gently up and down.',
    source: `// Floats gently up and down.
class Bob extends Script {
  height = 0.3; // metres above and below where it starts
  seconds = 2; // time for one full up and down

  startY = this.entity.position.y;
  time = 0;

  onUpdate(dt) {
    this.time += dt;
    const wave = Math.sin((this.time / this.seconds) * Math.PI * 2);
    this.entity.position.y = this.startY + wave * this.height;
  }
}
`,
  },
  {
    id: 'move',
    name: 'Move with keys or stick',
    description: 'Slides the object with the arrow keys, W A S D or the on-screen stick.',
    source: `// Move with arrow keys, W A S D, or the stick on a touch screen.
class Move extends Script {
  speed = 3; // metres per second

  onUpdate(dt) {
    this.entity.position.x += this.game.input.axis('x') * this.speed * dt;
    this.entity.position.z -= this.game.input.axis('y') * this.speed * dt; // up = away from you
  }
}
`,
  },
  {
    id: 'walk',
    name: 'Walk as a character',
    description: 'Walks, turns and jumps, and is stopped by solid things. The object must be a “Character, walked by a script” (Details tab, Physics, When something touches it).',
    behaviour: 'character',
    source: `// Walk and jump, stopped by walls and floors.
// The object must be a character. In the Details tab, open Physics and set
// "When something touches it" to "Character, walked by a script".
class Walk extends Script {
  speed = 4; // metres per second
  jumpSpeed = 5; // how strong a jump is (space key or round button)
  gravity = 9.81; // how fast you fall
  fall = 0;

  onUpdate(dt) {
    const x = this.game.input.axis('x') * this.speed * dt;
    const z = -this.game.input.axis('y') * this.speed * dt;
    this.fall -= this.gravity * dt;
    const { grounded } = this.entity.moveCharacter([x, this.fall * dt, z]);
    if (grounded) this.fall = this.game.input.key('space') ? this.jumpSpeed : 0;
    const at = this.entity.position;
    if (x !== 0 || z !== 0) this.entity.lookAt([at.x + x, at.y, at.z + z]);
  }
}
`,
  },
  {
    id: 'follow',
    name: 'Follow a target',
    description: 'Goes after another object and stops close to it.',
    source: `// Goes after another object and stops close to it.
class Follow extends Script {
  targetName = 'Player'; // name of the object to follow
  speed = 2; // metres per second
  stopAt = 1.5; // how close it gets, in metres

  onUpdate(dt) {
    const target = this.game.find(this.targetName);
    if (!target) return;
    if (this.entity.moveToward(target, this.speed * dt, this.stopAt)) return;
    this.entity.lookAt(target);
  }
}
`,
  },
  {
    id: 'collect',
    name: 'Collect on touch',
    description: 'Disappears when the object named Player reaches it, like a coin.',
    source: `// Disappears when the player reaches it, like a coin.
class Collect extends Script {
  playerName = 'Player'; // name of the object that collects it
  reach = 1; // how close counts as touching, in metres

  onUpdate() {
    const player = this.game.find(this.playerName);
    if (!player || this.entity.distanceTo(player) > this.reach) return;
    this.game.log('Collected', this.entity.name);
    this.entity.destroy();
  }
}
`,
  },
  {
    id: 'door',
    name: 'Open a door on click',
    description: 'Click or tap to swing open, again to close.',
    source: `// Click or tap to swing open, again to close.
// It turns around its own middle. For a hinge, put the door inside an
// empty group placed at the hinge, and give this script to the group.
class Door extends Script {
  openAngle = 90; // degrees
  speed = 120; // degrees per second

  closedAt = this.entity.rotation.y;
  isOpen = false;

  onClick() {
    this.toggle();
  }

  toggle() { // other scripts can call this too
    this.isOpen = !this.isOpen;
  }

  onUpdate(dt) {
    const goal = this.isOpen ? this.closedAt + this.openAngle : this.closedAt;
    const left = goal - this.entity.rotation.y;
    this.entity.rotation.y += Math.sign(left) * Math.min(Math.abs(left), this.speed * dt);
  }
}
`,
  },
  {
    id: 'spawner',
    name: 'Spawn objects',
    description: 'Makes a new ball nearby every so often.',
    source: `// Makes a new object nearby every so often.
class Spawner extends Script {
  every = 1.5; // seconds between new objects
  most = 10; // stop after this many
  shape = 'sphere'; // cube, sphere, cylinder, cone or torus
  colour = '#ff8844';

  wait = 0;
  made = 0;

  onUpdate(dt) {
    this.wait += dt;
    if (this.wait < this.every || this.made >= this.most) return;
    this.wait = 0;
    this.made += 1;
    const made = this.game.spawn({ primitive: this.shape, color: this.colour });
    made.moveToward(this.entity, 1e9); // start at this object's world place, even inside a group
    made.position.x += this.game.random() * 4 - 2;
    made.position.z += this.game.random() * 4 - 2;
  }
}
`,
  },
  {
    id: 'click-animate',
    name: 'Play an animation on click',
    description: 'For imported models with animations. Click or tap to play one.',
    source: `// Click or tap an imported model to play one of its animations.
// A wrong name gives an error that lists the names your model has.
class ClickAnimate extends Script {
  clipName = 'Jump'; // the animation to play
  afterwards = ''; // animation to go back to, for example 'Idle'

  onClick() {
    this.entity.playAnimation(this.clipName, { loop: 'once' });
  }

  onAnimationFinished(clip) {
    if (clip === this.clipName && this.afterwards) this.entity.playAnimation(this.afterwards);
  }
}
`,
  },
  {
    id: 'touch-sound',
    name: 'Play a sound on touch',
    description: 'Plays a sound when the object named Player reaches it.',
    source: `// Plays a sound when the player reaches this object.
class TouchSound extends Script {
  playerName = 'Player'; // name of the object that touches it
  soundName = ''; // a sound in the scene, or '' for this object's own sound
  reach = 1; // how close counts as touching, in metres
  touching = false;

  onUpdate() {
    const player = this.game.find(this.playerName);
    const near = player !== null && this.entity.distanceTo(player) <= this.reach;
    if (near && !this.touching) this.entity.playSound(this.soundName || undefined);
    this.touching = near;
  }
}
`,
  },
];
