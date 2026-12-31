// Clean local wrapper around Pleria (lib/pleria.js) so the demo stays 100% offline.
// Exposes mosaic presets and helper functions for canvas images and live Mini Engine looks.
(function (global) {
  'use strict';

  var base = global.Pleria;
  if (!base) {
    console.warn('Pleria library (lib/pleria.js) was not loaded before pleria-filter.js');
    return;
  }

  var CRAWLER_PRESETS = Object.freeze({
    cryptStone: Object.freeze({ look: 'follow', size: 18, gaps: 'dark', variety: 0.65, minShape: 0.15, style: 'calm', raised: true, lineDarkness: 0.45 }),
    roseGlass: Object.freeze({ look: 'follow', size: 14, gaps: 'dark', variety: 0.75, minShape: 0.1, style: 'lively', raised: true, lineDarkness: 0.5 }),
    fastSquare: Object.freeze({ look: 'square', size: 12, gaps: 'dark', variety: 0.5, minShape: 0.1, raised: false }),
  });

  /**
   * Applies the Pleria mosaic filter to a 2D canvas or ImageData object.
   * Returns a new ImageData with the processed pixels.
   */
  function applyToImageData(imageData, presetOrOpts) {
    var opts = typeof presetOrOpts === 'string'
      ? (CRAWLER_PRESETS[presetOrOpts] || base.PRESETS[presetOrOpts] || CRAWLER_PRESETS.cryptStone)
      : (presetOrOpts || CRAWLER_PRESETS.cryptStone);
    var out = base.render(imageData.data, imageData.width, imageData.height, opts);
    return new ImageData(out, imageData.width, imageData.height);
  }

  /**
   * Creates a Mini Engine settings.look.pleria configuration object.
   */
  function miniEngineLookConfig(overrides) {
    return Object.assign({
      emptySpace: 'dark',
      size: 9,
      minShape: 0.1,
      shapeContrast: 0.55,
      followShapes: false, // square mode stays crisp and fast on phones
      style: 'calm',
      minPieceSize: 4,
      maxPieceSize: 16,
      raised: true,
      lineDarkness: 0.4,
      shadeVariety: 0.35,
      unevenness: 0.25,
    }, overrides || {});
  }

  global.PleriaFilter = Object.freeze({
    render: base.render,
    prepare: base.prepare,
    PRESETS: base.PRESETS,
    CRAWLER_PRESETS: CRAWLER_PRESETS,
    DARK: base.DARK,
    LIGHT: base.LIGHT,
    applyToImageData: applyToImageData,
    miniEngineLookConfig: miniEngineLookConfig,
  });
})(typeof self !== 'undefined' ? self : this);
