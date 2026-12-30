// The Project part of the Scene tab: the scenes of the open project, with add, remove, start and switch.
// Each button is on or off with a plain reason beside it. The editor passes in what changes the project.

import { el } from './dom.js';
import { sceneControls, freeSceneId, freeSceneName, addSceneToModel, setStartInModel } from './project-model.js';

/**
 * @param {object} options
 * @param {HTMLElement} options.root where the panel draws
 * @param {() => object | null} options.getModel the open project model, or null
 * @param {(model: object) => void} options.setModel stores a new model and redraws
 * @param {(id: string) => void} options.switchTo opens a listed scene (the editor saves the open one first)
 * @param {(name: string) => object} options.emptyScene data for a new scene, with that name
 * @param {(model: object) => void} options.makeProject starts a project from the open scene
 * @param {(text: string, problem?: boolean) => void} options.status
 * @param {(row: object) => void} options.removeScene asks, then removes a listed scene (the editor keeps it for Put back)
 * @param {() => ({ label: string } | null)} options.getPutBack what Put back would restore, or null
 * @param {() => void} options.putBack restores the scene that was removed last
 */
export function createProjectPanel({ root, getModel, setModel, switchTo, emptyScene, makeProject, status, removeScene, getPutBack, putBack }) {
  function attempt(change) {
    const model = getModel();
    try {
      setModel(change(model));
    } catch (error) {
      status(error.message, true);
    }
  }

  function button(label, { allowed, reason, onclick }) {
    return el('span', { class: 'project-action' },
      el('button', { type: 'button', class: 'secondary', disabled: !allowed, title: allowed ? label : reason, onclick }, label),
      allowed ? null : el('span', { class: 'hint' }, reason));
  }

  function render() {
    const model = getModel();
    root.replaceChildren();
    root.append(el('h3', null, 'Project'));
    if (!model) {
      root.append(
        el('p', { class: 'hint' }, 'This scene is on its own. Make a project to keep several scenes together.'),
        el('button', { type: 'button', onclick: () => makeProject() }, 'Make a project from this scene'),
      );
      return;
    }
    const controls = sceneControls(model);
    const list = el('ul', { class: 'project-scenes', 'aria-label': 'Scenes in the project' });
    for (const row of controls.rows) {
      list.append(el('li', { class: 'project-scene' },
        el('div', null, el('strong', null, row.name || row.id), el('span', { class: 'hint' }, row.start ? ' start scene' : ''), el('span', { class: 'hint' }, row.current ? ' open now' : '')),
        el('div', { class: 'project-actions' },
          button('Open', { allowed: row.canSwitch, reason: 'This scene is open now.', onclick: () => switchTo(row.id) }),
          button('Make start', { allowed: row.canSetStart, reason: 'This is already the start scene.', onclick: () => attempt((m) => setStartInModel(m, row.id)) }),
          button('Remove', { allowed: row.canRemove, reason: row.removeReason, onclick: () => removeScene(row) }))));
    }
    const back = getPutBack();
    root.append(
      back ? el('p', null, el('button', { type: 'button', class: 'secondary', onclick: () => putBack() }, back.label)) : null,
      list,
      el('div', { class: 'project-actions' },
        button('Add scene', {
          allowed: controls.canAdd,
          reason: controls.addReason,
          onclick: () => attempt((m) => {
            const id = freeSceneId(m);
            const name = freeSceneName(m);
            const scene = emptyScene(name);
            return addSceneToModel(m, { id, file: `${id}.json`, name, scene });
          }),
        })),
      el('p', { class: 'hint' }, `A new empty scene is named "${freeSceneName(model)}".`),
    );
  }

  return { render };
}
