// The words that are searched for in script text (decision D25). One list, so that nobody keeps a second.
// Plain words. How a word is searched for is up to the search: needsPhysics() matches anywhere and
// whatever the letter case, lookParts() only counts the use of a member of that name. The visual script
// builder writes a letter of each as a \uXXXX escape inside typed text, so typed text is never found.

/** A script with one of these may use physics (decision D13, needsPhysics in io.js). */
export const PHYSICS_WORDS = Object.freeze(['raycast', 'applyForce', 'applyImpulse', 'velocity', 'moveCharacter', 'collider', 'rigidbody']);

/** A script with one of these may use a part of the 1.1 look. */
export const LOOK_WORDS = Object.freeze(['setMood', 'screen']);

/** A script with one of these may use the sound effects part (release 1.3, docs/design/audio-dsp.md). */
export const AUDIO_WORDS = Object.freeze(['setSoundEffect']);

/** A script with one of these may use the UI side panel / announcement part (release 1.3, docs/design/room-panels.md). */
/** A scene whose scripts spawn an object with an effect needs the particle part (core/particle-parts.js). */
export const PARTICLE_WORDS = Object.freeze(['particles']);

export const UI_WORDS = Object.freeze(['openPanel', 'closePanel', 'announce', 'arriveAt']);
