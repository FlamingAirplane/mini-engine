// Mini Engine core: the ready-made look styles of the editor and the CLI.
// They are values copied into settings.look, not stored by name (docs/design/1.1b-format.md, 6.1).
// Not exported from core/index.js: the runtime never needs them.

export const LOOK_STYLES = Object.freeze([
  Object.freeze({ id: 'natural', name: 'Natural', look: Object.freeze({}) }),
  Object.freeze({ id: 'film', name: 'Film', look: Object.freeze({ tone: 'film', contrast: 0.15, saturation: 1.1, vignette: 0.15 }) }),
  Object.freeze({ id: 'cosy', name: 'Cosy', look: Object.freeze({ warmth: 0.35, saturation: 1.05, vignette: 0.2, bloom: 0.25 }) }),
  Object.freeze({ id: 'crisp', name: 'Crisp', look: Object.freeze({ contrast: 0.2, saturation: 1.15, edges: 'smooth' }) }),
]);

/** One style by id, or undefined. */
export function lookStyle(id) {
  return LOOK_STYLES.find((style) => style.id === id);
}
