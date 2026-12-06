'use strict';

// Only these presentation files replace their vendored browser counterparts.
// The protected package and the local multiplayer fixture share this list.
const gameFiles = Object.freeze([
    'turdrush-renderer.js',
    'turdrush-flat-renderer.js',
    'turdanoid-sprites-core.js',
    'turdtris-art.js',
    'turdomania-art.js',
    'chess-pieces.js'
]);
const assetFiles = Object.freeze([
    'turdsuite-table-art.css',
    'table-art/card-back-weave.svg',
    'table-art/paper-texture.svg',
    'turdanoid-capsules.webp',
    'turdrush-action-tiles.webp',
    'chess/chess-stone.webp',
    'chess/royal-flush-pieces.webp',
    'turdomania-art.css',
    'turdjack-chip-faces.webp',
    'rummy-well-grain.webp',
    'rummy-stock-foil.webp',
    'crapeights-suit-medallions.webp',
    'spades-trick-marks.webp',
    'turdrush-service-beacon.webp',
    'turdrush-ground-contact.webp'
]);
const presentationPaths = new Set([
    ...gameFiles.map(file => 'games/' + file),
    ...assetFiles.map(file => 'assets/' + file)
]);

function ownsArcadePresentation(assetPath) {
    return presentationPaths.has(assetPath);
}

module.exports = Object.freeze({ gameFiles, assetFiles, ownsArcadePresentation });
