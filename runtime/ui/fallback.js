// What a browser without WebGL 2 shows for a scene with side panels: the panel text, in a <main>, with no 3D and no scripts.
// Plain DOM; every value is text, and a link only when its address is safe (core/panel-schema.js).

import { isSafePanelUrl } from '../../core/panel-schema.js';

function el(doc, tag, text, attrs = {}) {
  const node = doc.createElement(tag);
  if (text !== undefined) node.textContent = text;
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
  return node;
}

/**
 * @param {Document} doc
 * @param {object} scene the scene data, as exported
 * @returns {HTMLElement|null} a <main>, or null when no entity has a panel
 */
export function renderPanelFallback(doc, scene) {
  const withPanels = (scene.entities ?? []).filter((entity) => entity?.components?.panel);
  if (withPanels.length === 0) return null;
  const main = el(doc, 'main');
  main.setAttribute('aria-label', scene.name || 'Game');
  for (const entity of withPanels) {
    const panel = entity.components.panel;
    const section = el(doc, 'section');
    section.append(el(doc, 'h2', panel.title ?? panel.label ?? entity.name ?? entity.id));
    if (panel.text) section.append(el(doc, 'p', panel.text));
    if (Array.isArray(panel.items) && panel.items.length > 0) {
      const list = el(doc, 'ul');
      for (const item of panel.items) {
        const row = el(doc, 'li', undefined);
        row.append(el(doc, 'strong', item.title ?? ''));
        if (item.note) row.append(el(doc, 'p', item.note));
        if (item.url && isSafePanelUrl(item.url)) {
          row.append(el(doc, 'a', item.linkLabel ?? item.url, { href: item.url, target: '_blank', rel: 'noopener noreferrer' }));
        }
        list.append(row);
      }
      section.append(list);
    }
    main.append(section);
  }
  return main;
}
