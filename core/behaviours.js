// Ready-made behaviours (release 1.2, row D2): patrol, chase when seen, collect, hurt on touch, health.
// Each one is a library script with script settings (core/schema.js). Nothing is in a scene until a
// script.behaviour.add command copies one into the library, so an unused behaviour costs nothing.
// Design: docs/design/behaviours.md (option A).
//
// The values in `settings` are the defaults. Scripts read them as this.settings.<name>, which the
// runtime fills with the defaults plus each object's overrides. The scripts do not declare copies of them.
//
// Health is kept per object: game.state["health:<entity id>"]. Hurt on touch lowers the same key.
// A health object sends the message "health-zero" with { id } when its key reaches 0.

export const BEHAVIOUR_HEALTH_PREFIX = 'health:';

export const BEHAVIOURS = Object.freeze([
  {
    id: 'patrol',
    name: 'Patrol',
    description: 'Walks to and fro along the x axis, pausing at each end.',
    settings: {
      speed: { type: 'number', default: 1.5, min: 0, label: 'Speed (metres per second)' },
      distance: { type: 'number', default: 3, min: 0, label: 'Distance each way (metres)' },
      pause: { type: 'number', default: 1, min: 0, label: 'Pause at each end (seconds)' },
    },
    source: `// Walks to and fro along the x axis, pausing at each end.
// Settings: speed (metres per second), distance (metres each way), pause (seconds at each end).
class Patrol extends Script {
  startX = 0;
  dir = 1;
  wait = 0;

  onStart() {
    this.startX = this.entity.position.x;
  }

  onUpdate(dt) {
    if (this.settings.distance <= 0) return; // nowhere to walk: stand still
    if (this.wait > 0) {
      this.wait -= dt;
      return;
    }
    this.entity.position.x += this.settings.speed * dt * this.dir;
    if (Math.abs(this.entity.position.x - this.startX) >= this.settings.distance) {
      this.entity.position.x = this.startX + this.dir * this.settings.distance;
      this.dir = -this.dir;
      this.wait = this.settings.pause;
    }
  }
}
`,
  },
  {
    id: 'chaseWhenSeen',
    name: 'Chase when seen',
    description: 'Follows the named object once it comes within sight range.',
    settings: {
      speed: { type: 'number', default: 2, min: 0, label: 'Speed (metres per second)' },
      sightRange: { type: 'number', default: 6, min: 0, label: 'Sight range (metres)' },
      target: { type: 'text', default: 'Player', label: 'Object to chase (its name)' },
    },
    source: `// Follows the named object once it comes within sight range. Stops one metre short.
// Settings: speed (metres per second), sightRange (metres), target (the object's name).
class ChaseWhenSeen extends Script {
  onUpdate(dt) {
    const goal = this.game.find(this.settings.target);
    if (!goal) return;
    if (this.entity.distanceTo(goal) <= this.settings.sightRange) {
      this.entity.moveToward(goal, this.settings.speed * dt, 1);
    }
  }
}
`,
  },
  {
    id: 'collect',
    name: 'Collect',
    description: 'Taken by the player when it touches the object (a trigger). Adds to game.state.score.',
    settings: {
      points: { type: 'number', default: 1, label: 'Points added to the score' },
      sound: { type: 'text', default: 'coin', label: 'Sound to play (from the scene, or empty)' },
    },
    source: `// Taken by the player when it touches this trigger. Adds to game.state.score.
// Settings: points (added to the score), sound (a sound from the scene, or empty for none).
class Collect extends Script {
  taken = false;

  onTriggerEnter(other) {
    if (this.taken || !other.tags.includes('player')) return;
    this.taken = true;
    this.game.state.score = (this.game.state.score ?? 0) + this.settings.points;
    if (this.settings.sound !== '') other.playSound(this.settings.sound);
    this.entity.destroy();
  }
}
`,
  },
  {
    id: 'hurtOnTouch',
    name: 'Hurt on touch',
    description: 'Takes hit points from an object with health when it touches it.',
    settings: {
      damage: { type: 'number', default: 1, min: 0, label: 'Hit points taken per touch' },
      targetTag: { type: 'text', default: 'player', label: 'Tag of the objects it hurts' },
    },
    source: `// Takes hit points from an object with health (see the Health behaviour) when it touches it.
// Settings: damage (hit points per touch), targetTag (only objects with this tag are hurt).
class HurtOnTouch extends Script {
  onCollision(other) {
    this.hurt(other);
  }

  onTriggerEnter(other) {
    this.hurt(other);
  }

  hurt(other) {
    if (!other.tags.includes(this.settings.targetTag)) return;
    const key = 'health:' + other.id;
    const hp = this.game.state[key];
    if (hp === undefined) return; // no health on that object
    this.game.state[key] = Math.max(0, hp - this.settings.damage);
  }
}
`,
  },
  {
    id: 'health',
    name: 'Health',
    description: 'Keeps hit points for this object and sends "health-zero" when they run out.',
    settings: {
      max: { type: 'number', default: 3, min: 1, label: 'Most hit points' },
      current: { type: 'number', default: 3, min: 0, label: 'Hit points at the start' },
    },
    source: `// Keeps hit points for this object. Sends "health-zero" with { id } when they reach 0.
// Settings: max (most hit points), current (hit points at the start, up to max).
class Health extends Script {
  dead = false;

  onStart() {
    const key = 'health:' + this.entity.id;
    if (this.game.state[key] === undefined) {
      this.game.state[key] = Math.min(this.settings.current, this.settings.max);
    }
  }

  onUpdate() {
    const hp = this.game.state['health:' + this.entity.id];
    if (this.dead || hp === undefined || hp > 0) return;
    this.dead = true;
    this.game.broadcast('health-zero', { id: this.entity.id });
  }
}
`,
  },
  {
    id: 'effectOnClick',
    name: 'Effect when clicked',
    description: 'A click on this object puffs one burst of its visual effect. Add an effect to the object too.',
    settings: {},
    source: `// A click on this object puffs one burst of its visual effect (add one with Add > Effects).
class EffectOnClick extends Script {
  onClick() {
    this.entity.burst();
  }
}
`,
  },
]);

/** The behaviour with this id, or null. */
export function behaviourById(id) {
  return BEHAVIOURS.find((behaviour) => behaviour.id === id) ?? null;
}
