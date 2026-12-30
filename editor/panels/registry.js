// The one place where editor tabs and panels are registered.
//
// To add a panel: write editor/panels/<name>.js that exports
//   mountPanel({ root, editor }) -> { update(), dispose(), flush?() }
// and add one line to PANELS. `tab` is the id of an existing tab, or, for a tab of its own,
// also add a line to TABS. Nothing else changes: the layout, the tab bars, the phone
// dock and mounting again for another scene follow from these two lists.
//
// A panel draws inside its own root only. It never looks up another panel; it talks to the
// rest through `editor` (execute, select, on, setStatus). A button that belongs elsewhere goes
// into a named place: editor.slot('view-tools') is the end of the toolbar. dispose() removes it.
//
// place: 'left'  a sheet of its own on a phone. On a computer `desk` says where it goes: 'top' is above
//                the tabs at the right, 'none' is nowhere (the Add button in the top bar holds it)
//        'right' one at a time, beside the 3D view
//        'wide'  below the 3D view over its full width, and can take its place; for a canvas or a timeline
// On a phone every tab is a sheet under the 3D view; after four tabs the others go under More.
// when(entity): show the panel only for some selections; entity is null when nothing is selected.
// live: the tab stays usable during Play.
// full: while it is open it takes more of the middle, on a phone all of it (a canvas).
// `place` and `desk` give where a tab starts; on a computer the person can close and move tabs.
// tab: 'stage' is no tab: the panel's root lies over the 3D view (the Views and Mood menus).

import { mountPanel as script } from './script-panel.js';
import { mountPanel as animation } from './animation-panel.js';
import { mountPanel as graph } from './graph-panel.js';
import { mountPanel as views } from './views-panel.js';
import { mountPanel as moods } from './mood-menu.js';
import { mountPanel as files } from './files-panel.js';
import { mountPanel as consolePanel } from './console-panel.js';
import { mountPanel as actionList } from './action-list.js';

export const TABS = [
  { id: 'add', label: 'Add', icon: 'plus', place: 'left', desk: 'none' },
  { id: 'objects', label: 'Objects', icon: 'list', place: 'left', desk: 'top', live: true }, // live: picking an object also works during Play
  { id: 'object', label: 'Details', short: 'Edit', icon: 'sliders', place: 'right', live: true },
  { id: 'script', label: 'Script', icon: 'code', place: 'right', live: true },
  { id: 'scene', label: 'Scene', icon: 'world', place: 'right' },
  { id: 'blocks', label: 'Blocks', icon: 'blocks', place: 'wide', live: true, full: true },
  { id: 'files', label: 'Files', icon: 'folder', place: 'wide' }, // not live: inert during Play (nothing in it works until Stop), and it does not take the middle
  { id: 'console', label: 'Console', icon: 'console', place: 'wide', live: true }, // live: what scripts say arrives during Play
  { id: 'actions', label: 'Actions', icon: 'list', place: 'right' }, // the Action List: every action in the scene, with its sound and animation
];

export const PANELS = [
  { id: 'animation', tab: 'object', mount: animation, when: (entity) => Boolean(entity?.components.mesh?.model) },
  { id: 'script', tab: 'script', mount: script },
  { id: 'blocks', tab: 'blocks', mount: graph },
  { id: 'files', tab: 'files', mount: files },
  { id: 'console', tab: 'console', mount: consolePanel },
  { id: 'actions', tab: 'actions', mount: actionList },
  { id: 'views', tab: 'stage', mount: views },
  { id: 'moods', tab: 'stage', mount: moods },
];
