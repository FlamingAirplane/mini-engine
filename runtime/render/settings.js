// Scene-wide settings (sky, fog, ambient fill) and small lookups shared with the editor.

import { AmbientLight, Color, Fog, FogExp2 } from '../../vendor/three/three.module.js';

/** Apply scene.settings (sky colour, fog, ambient) to a three.js Scene. */
export function applySceneSettings(threeScene, settings) {
  const sky = settings?.sky?.color ?? '#8fb6e8';
  if (!threeScene.background || !threeScene.background.isColor) threeScene.background = new Color(sky);
  else threeScene.background.set(sky);

  const fog = settings?.fog;
  if (fog?.enabled) {
    const color = fog.color ?? '#c9d6e8';
    const near = Number.isFinite(fog.near) ? fog.near : 20;
    const far = Number.isFinite(fog.far) ? fog.far : 120;
    if (fog.density > 0) {
      // Thicker with distance, without a place where it begins or ends.
      if (threeScene.fog?.isFogExp2) {
        threeScene.fog.color.set(color);
        threeScene.fog.density = fog.density;
      } else {
        threeScene.fog = new FogExp2(color, fog.density);
      }
    } else if (threeScene.fog && threeScene.fog.isFog) {
      threeScene.fog.color.set(color);
      threeScene.fog.near = near;
      threeScene.fog.far = far;
    } else {
      threeScene.fog = new Fog(color, near, far);
    }
  } else {
    threeScene.fog = null;
  }

  // Scene-wide ambient fill from settings.ambient (separate from ambient light entities).
  let ambient = threeScene.userData.miniEngineAmbient;
  if (!ambient) {
    ambient = new AmbientLight('#ffffff', 0.4);
    ambient.name = 'MiniEngineAmbient';
    ambient.userData.isMiniEngineAmbient = true;
    threeScene.add(ambient);
    threeScene.userData.miniEngineAmbient = ambient;
  }
  const a = settings?.ambient;
  ambient.color.set(a?.color ?? '#ffffff');
  ambient.intensity = Number.isFinite(a?.intensity) ? a.intensity : 0.4;
  ambient.visible = true;
}

/** Walk up from an object to the entity id stored on its group. */
export function findEntityIdFromObject(object) {
  let current = object;
  while (current) {
    if (current.userData?.entityId) return current.userData.entityId;
    current = current.parent;
  }
  return null;
}
