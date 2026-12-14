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
const roomTableArt = Object.freeze([
    'turdsuite-table-art.css',
    'table-art/card-back-weave.svg',
    'table-art/paper-texture.svg'
]);

// The Worker copies these three files to /assets. Both local servers serve
// those exact aliases without exposing other play files via a room session.
function roomSourcePath(relative) {
    return relative.startsWith('/assets/') && roomTableArt.includes(relative.slice('/assets/'.length))
        ? '/play' + relative : relative;
}

const assetFiles = Object.freeze([
    ...roomTableArt,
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

module.exports = Object.freeze({ gameFiles, assetFiles, ownsArcadePresentation, roomTableArt, roomSourcePath });
