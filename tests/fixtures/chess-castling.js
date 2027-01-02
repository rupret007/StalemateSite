'use strict';

// Every fixture starts from the standard position and reaches the tested
// position through legal half-moves, so it loads through the normal
// version-one local save path instead of a custom FEN shortcut.
const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

const CHESS_CASTLING_FIXTURES = [
    {
        name: 'legal kingside castling for both sides',
        moves: ['e2e4', 'e7e5', 'g1f3', 'g8f6', 'f1c4', 'f8c5'],
        casts: [
            { from: 'e1', to: 'g1', san: 'O-O', color: 'white', king: 'g1', rook: 'f1', rookFrom: 'h1', kingFrom: 'e1' },
            { from: 'e8', to: 'g8', san: 'O-O', color: 'black', king: 'g8', rook: 'f8', rookFrom: 'h8', kingFrom: 'e8' }
        ]
    },
    {
        name: 'legal queenside castling for both sides',
        moves: ['d2d4', 'd7d5', 'b1c3', 'b8c6', 'c1f4', 'c8f5', 'd1d2', 'd8d7'],
        casts: [
            { from: 'e1', to: 'c1', san: 'O-O-O', color: 'white', king: 'c1', rook: 'd1', rookFrom: 'a1', kingFrom: 'e1' },
            { from: 'e8', to: 'c8', san: 'O-O-O', color: 'black', king: 'c8', rook: 'd8', rookFrom: 'a8', kingFrom: 'e8' }
        ]
    },
    {
        name: 'white kingside king may not pass through attacked f1',
        moves: ['e2e4', 'g8f6', 'g1f3', 'f6g4', 'f1c4', 'g4h2'],
        select: 'e1', target: 'g1', king: 'e1', rook: 'h1'
    },
    {
        name: 'white kingside king may not land on attacked g1',
        moves: ['e2e4', 'g8f6', 'g1f3', 'f6g4', 'f1c4', 'g4f2', 'd2d3', 'f2h3'],
        select: 'e1', target: 'g1', king: 'e1', rook: 'h1'
    },
    {
        name: 'white queenside king may not pass through attacked d1',
        moves: ['d2d4', 'g8f6', 'b1c3', 'f6g4', 'c1f4', 'g4e3', 'd1d2', 'a7a6'],
        select: 'e1', target: 'c1', king: 'e1', rook: 'a1'
    },
    {
        name: 'white queenside king may not land on attacked c1',
        moves: ['d2d4', 'b8c6', 'b1c3', 'c6b4', 'c1f4', 'b4a2', 'd1d2', 'a7a6'],
        select: 'e1', target: 'c1', king: 'e1', rook: 'a1'
    },
    {
        name: 'white may not castle out of check',
        moves: ['e2e4', 'e7e6', 'g1f3', 'a7a6', 'd2d4', 'h7h6', 'f1c4', 'f8b4'],
        select: 'e1', target: 'g1', king: 'e1', rook: 'h1'
    }
];

function chessSave(moves, id = 'castling-fixture') {
    return {
        version: 1,
        id,
        mode: 'local',
        side: 'w',
        level: 'casual',
        start: START,
        moves,
        flipped: false,
        hints: 0,
        undos: 0,
        result: null,
        updated: 1767000000000
    };
}

module.exports = { CHESS_CASTLING_FIXTURES, chessSave };
