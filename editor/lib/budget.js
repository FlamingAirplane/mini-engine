// The performance budget and the Optimize button (release 1.4 "Fast and small").
//
// What it checks, per scene, against a phone and a laptop limit:
//   - total triangles of the loaded models (from the editor's three.js view)
//   - a model that alone takes a big share of the triangle limit ("heavy")
//   - the biggest side of each picture the scene uses (from the picture's own data)
//   - shadow-casting lights, and all lights
// Optimize fixes what can be fixed safely in one undo step: it turns shadows off on extra
// shadow-casting lights and swaps oversized pictures for smaller copies. It does not delete
// lights or models; those are reported and left to the owner.
//
// The numbers, findings and command plan are plain data, so tests run in Node. Only pictureSize
// at the bottom uses the browser (an image decoder). The smaller copy is made in editor.js with
// shrinkPicture (lib/files.js).
import { SCREEN_ASSET_KINDS, assetUsers } from '../../core/index.js';
import { MATERIAL_MAP_KEYS } from '../../core/schema-look.js';

/**
 * The limits. These are first numbers, chosen by the team, not measured on a phone yet; the
 * owner's phone test decides whether they stay. Triangles are for the whole scene's models.
 */
export const BUDGETS = Object.freeze({
  phone: Object.freeze({ label: 'Phone', triangles: 150000, pictureSide: 1024, shadowLights: 2, lights: 6 }),
  laptop: Object.freeze({ label: 'Laptop', triangles: 1000000, pictureSide: 2048, shadowLights: 4, lights: 16 }),
});

/** One model above this share of the triangle limit is called heavy. */
export const HEAVY_SHARE = 0.25;

const NO_SHADOW_TYPES = Object.freeze(['ambient', 'hemisphere']);

/** Whether a light component casts shadows (ambient and hemisphere lights cannot). */
export function castsShadow(light) {
  return light?.castShadow === true && !NO_SHADOW_TYPES.includes(light.type);
}

/** Ids of the pictures the scene uses: material pictures and picture screens. */
export function usedPictureIds(scene) {
  const used = new Set();
  for (const entity of scene.entities) {
    const { material, screen } = entity.components;
    if (material) for (const slot of MATERIAL_MAP_KEYS) if (material[slot]) used.add(material[slot]);
    if (screen?.asset && SCREEN_ASSET_KINDS[screen.show] === 'textures') used.add(screen.asset);
  }
  return used;
}

/**
 * Triangles of each entity's loaded model, from the editor's three.js view. An object that belongs
 * to another entity is not counted twice. Returns Map entityId -> triangles.
 * @param {object} scene core scene
 * @param {object} sceneView the editor's SceneView (objectForEntity)
 */
export function measureTriangles(scene, sceneView) {
  const roots = new Map();
  for (const entity of scene.entities) {
    const object = sceneView?.objectForEntity?.(entity.id);
    if (object) roots.set(object, entity.id);
  }
  const counts = new Map();
  for (const [root, id] of roots) {
    let total = 0;
    const visit = (object) => {
      if (object !== root && roots.has(object)) return;
      if (object.isMesh && object.geometry) {
        const geometry = object.geometry;
        total += (geometry.index ? geometry.index.count : (geometry.attributes.position?.count ?? 0)) / 3;
      }
      for (const child of object.children) visit(child);
    };
    visit(root);
    counts.set(id, Math.round(total));
  }
  return counts;
}

/**
 * Everything the checks need, as plain numbers.
 * @param {object} scene core scene
 * @param {object} [loaded]
 * @param {Map<string, number>} [loaded.triangles] entityId -> triangles (measureTriangles)
 * @param {Map<string, {width: number, height: number}>} [loaded.pictures] pictureId -> size
 */
export function measureScene(scene, { triangles = new Map(), pictures = new Map() } = {}) {
  const models = [];
  let total = 0;
  let lights = 0;
  const shadowIds = [];
  for (const entity of scene.entities) {
    const count = triangles.get(entity.id) ?? 0;
    if (count > 0) {
      total += count;
      models.push({ id: entity.id, name: entity.name, triangles: count });
    }
    const light = entity.components.light;
    if (light) {
      lights += 1;
      if (castsShadow(light)) shadowIds.push(entity.id);
    }
  }
  models.sort((a, b) => b.triangles - a.triangles);
  const used = [...usedPictureIds(scene)].filter((id) => scene.assets.textures?.[id]);
  const picturesOut = used.map((id) => {
    const size = pictures.get(id);
    const readable = Boolean(size && size.width > 0 && size.height > 0);
    return { id, name: scene.assets.textures[id].name ?? id, readable, width: size?.width ?? 0, height: size?.height ?? 0, side: readable ? Math.max(size.width, size.height) : 0 };
  }).sort((a, b) => b.side - a.side);
  return {
    triangles: total,
    models,
    pictures: picturesOut,
    largestPicture: picturesOut[0]?.side ?? 0,
    lights,
    shadowLights: shadowIds.length,
    shadowIds,
  };
}

/**
 * The places where the scene is over a limit, as words and a fixable flag.
 * kind: triangles | heavy | picture | shadows | lights.
 */
export function findings(measure, budget) {
  const out = [];
  if (measure.triangles > budget.triangles) {
    out.push({ kind: 'triangles', fixable: false, text: `${measure.triangles.toLocaleString('en')} triangles, the limit is ${budget.triangles.toLocaleString('en')}` });
  }
  for (const model of measure.models) {
    if (model.triangles > budget.triangles * HEAVY_SHARE) {
      out.push({ kind: 'heavy', fixable: false, id: model.id, text: `${model.name}: ${model.triangles.toLocaleString('en')} triangles, a heavy model; use a lighter file` });
    }
  }
  for (const picture of measure.pictures) {
    if (!picture.readable) {
      // Not counted as inside the limit: its size is unknown until the picture can be read.
      out.push({ kind: 'unread', fixable: false, id: picture.id, text: `${picture.name}: the picture could not be read, so its size is unknown` });
    } else if (picture.side > budget.pictureSide) {
      out.push({ kind: 'picture', fixable: true, id: picture.id, text: `${picture.name}: ${picture.width} x ${picture.height} px, the limit is ${budget.pictureSide} px` });
    }
  }
  if (measure.shadowLights > budget.shadowLights) {
    out.push({ kind: 'shadows', fixable: true, text: `${measure.shadowLights} lights cast shadows, the limit is ${budget.shadowLights}` });
  }
  if (measure.lights > budget.lights) {
    out.push({ kind: 'lights', fixable: false, text: `${measure.lights} lights, the limit is ${budget.lights}; remove or merge some` });
  }
  return out;
}

/** The table rows: now, and the phone and laptop limits, for the bar and its tests. */
export function budgetRows(measure) {
  return [
    { label: 'Triangles', now: measure.triangles, phone: BUDGETS.phone.triangles, laptop: BUDGETS.laptop.triangles },
    { label: 'Biggest model', now: measure.models[0]?.triangles ?? 0, phone: Math.round(BUDGETS.phone.triangles * HEAVY_SHARE), laptop: Math.round(BUDGETS.laptop.triangles * HEAVY_SHARE) },
    { label: 'Largest picture (px)', now: measure.largestPicture, phone: BUDGETS.phone.pictureSide, laptop: BUDGETS.laptop.pictureSide },
    { label: 'Shadow lights', now: measure.shadowLights, phone: BUDGETS.phone.shadowLights, laptop: BUDGETS.laptop.shadowLights },
    { label: 'Lights', now: measure.lights, phone: BUDGETS.phone.lights, laptop: BUDGETS.laptop.lights },
  ];
}

/**
 * Whether anything other than the picture's own users names it by id: a script, a block graph,
 * a mood, a setting. Those are text, so a renamed id would break them; Optimize leaves the picture.
 */
export function namedElsewhere(scene, id) {
  const data = JSON.parse(JSON.stringify(scene.toJSON()));
  delete data.assets?.textures?.[id];
  for (const entity of data.entities ?? []) {
    const { material, screen } = entity.components ?? {};
    if (material) for (const slot of MATERIAL_MAP_KEYS) if (material[slot] === id) delete material[slot];
    if (screen?.asset === id) delete screen.asset;
  }
  const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^A-Za-z0-9_-])${escaped}(?![A-Za-z0-9_-])`).test(JSON.stringify(data));
}

/** Fresh id for a smaller copy of a picture, not used by any picture. */
function freshPictureId(scene, base, taken) {
  const stem = base.slice(0, 50).replace(/-+$/, '') || 'picture';
  let n = 1;
  let candidate = `${stem}-small`;
  while (scene.assets.textures?.[candidate] || taken.has(candidate)) {
    n += 1;
    candidate = `${stem}-small-${n}`;
  }
  return candidate;
}

/**
 * The one-step fix for the findings that can be fixed. Nothing is changed here: it returns the
 * commands (run them as one batch, so a refusal changes nothing), what was fixed, and what was
 * skipped with the reason.
 * @param {object} scene core scene
 * @param {object} measure measureScene(...)
 * @param {object} budget one of BUDGETS
 * @param {Map<string, {uri: string, width: number, height: number}>} smaller pictureId -> smaller copy
 */
export function optimizePlan(scene, measure, budget, smaller = new Map()) {
  const skipped = [];
  const fixed = [];
  // Copies of each changed entity's components, so several edits to one entity become one command.
  const working = new Map();
  const componentsOf = (id) => {
    if (!working.has(id)) working.set(id, structuredClone(scene.require(id).components));
    return working.get(id);
  };
  const adds = [];
  const removes = [];
  const taken = new Set();

  // Shadows: keep the first few shadow-casting lights (in scene order), turn the rest off.
  const extra = measure.shadowIds.slice(budget.shadowLights);
  for (const id of extra) {
    const components = componentsOf(id);
    components.light = { ...components.light, castShadow: false };
  }
  if (extra.length) fixed.push(`shadows off on ${extra.length} ${extra.length === 1 ? 'light' : 'lights'}`);

  // Pictures: a smaller copy replaces the big one for every user; the big one is then removed.
  for (const picture of measure.pictures) {
    if (picture.side <= budget.pictureSide) continue;
    const copy = smaller.get(picture.id);
    if (!copy) { skipped.push(`${picture.name}: no smaller copy could be made`); continue; }
    if (namedElsewhere(scene, picture.id)) { skipped.push(`${picture.name}: a script, graph or setting names it; change that by hand`); continue; }
    const users = assetUsers(scene, 'textures', picture.id);
    // Only object users (materials and picture screens) can be re-pointed here. A prefab, view,
    // setting or mood user is changed by hand, so the picture stays.
    const handled = users.every((user) => user.id !== undefined && (user.component === 'material' || user.component === 'screen'));
    if (!handled) { skipped.push(`${picture.name}: used in a prefab or elsewhere; change it by hand`); continue; }
    const newId = freshPictureId(scene, picture.id, taken);
    taken.add(newId);
    adds.push({ type: 'asset.add', kind: 'textures', id: newId, uri: copy.uri, name: `${picture.name} (small)`.slice(0, 120) });
    for (const user of users) {
      const components = componentsOf(user.id);
      if (user.component === 'material') {
        const material = { ...components.material };
        for (const slot of MATERIAL_MAP_KEYS) if (material[slot] === picture.id) material[slot] = newId;
        components.material = material;
      } else if (user.component === 'screen') {
        components.screen = { ...components.screen, asset: newId };
      }
    }
    removes.push({ type: 'asset.remove', kind: 'textures', id: picture.id });
    fixed.push(`${picture.name}: ${picture.side} px down to ${Math.max(copy.width, copy.height)} px`);
  }

  const edits = [];
  for (const [id, components] of working) {
    const before = scene.require(id).components;
    for (const key of Object.keys(components)) {
      if (JSON.stringify(before[key]) === JSON.stringify(components[key])) continue;
      edits.push({ type: 'entity.set', id, path: `components.${key}`, value: components[key] });
    }
  }
  // New pictures first, then the edits that use them, then the old pictures that nothing uses.
  return { commands: [...adds, ...edits, ...removes], fixed, skipped };
}

// ---- browser helpers: picture sizes and smaller copies (not used in Node tests) ----

/** Loads a picture from its address (a data: address in the scene) and says its size. */
export function pictureSize(uri) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve({ width: image.naturalWidth, height: image.naturalHeight });
    image.onerror = () => reject(new Error('the picture could not be read'));
    image.src = uri;
  });
}
