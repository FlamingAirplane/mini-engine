// Pleria (mosaic look) editor defaults, choices, and scene.set command builders.
// Uncoupled from core so editor UI and tests stay self-contained.

export const PLERIA_DEFAULTS = Object.freeze({
  emptySpace: 'flat',
  size: 6,
  minShape: 0,
  shapeContrast: 0.5,
  followShapes: true,
  style: 'calm',
  minPieceSize: 3,
  maxPieceSize: 14,
  raised: true,
  lineDarkness: 0.35,
  shadeVariety: 0.35,
  unevenness: 0.25,
});

export const PLERIA_EMPTY_SPACE_CHOICES = Object.freeze([
  ['flat', 'Flat colour'],
  ['dark', 'Dark gaps'],
  ['sharp', 'Sharp picture'],
]);

export const PLERIA_STYLE_CHOICES = Object.freeze([
  ['calm', 'Calm'],
  ['lively', 'Lively'],
]);

export function pleriaOf(settings) {
  const pleria = settings?.look?.pleria;
  return pleria !== null && typeof pleria === 'object' && !Array.isArray(pleria) ? pleria : null;
}

export function pleriaValue(settings, key) {
  const pleria = pleriaOf(settings);
  return pleria && pleria[key] !== undefined ? pleria[key] : PLERIA_DEFAULTS[key];
}

function clampPleriaField(settings, key, value) {
  if (key === 'minPieceSize') {
    const max = pleriaValue(settings, 'maxPieceSize');
    return Math.min(Math.max(2, value), Math.min(24, max));
  }
  if (key === 'maxPieceSize') {
    const min = pleriaValue(settings, 'minPieceSize');
    return Math.max(Math.min(48, value), Math.max(4, min));
  }
  return value;
}

export function pleriaToggleCommand(on) {
  return {
    type: 'scene.set',
    path: 'settings.look.pleria',
    value: on ? { ...PLERIA_DEFAULTS } : null,
  };
}

export function pleriaFieldCommand(settings, key, value) {
  const next = clampPleriaField(settings, key, value);
  if (pleriaOf(settings)) {
    return { type: 'scene.set', path: `settings.look.pleria.${key}`, value: next };
  }
  return { type: 'scene.set', path: 'settings.look.pleria', value: { ...PLERIA_DEFAULTS, [key]: next } };
}
