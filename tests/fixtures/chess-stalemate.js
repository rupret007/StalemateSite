// A near-stalemate local game reached from the standard start. The final move
// c8e6 leaves Black with no legal move and no check, so the game is a draw.
module.exports = {
    save: {
        version: 1,
        id: 'stalemate-fixture-1',
        mode: 'local',
        side: 'w',
        level: 'casual',
        start: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
        moves: ['e2e3', 'a7a5', 'd1h5', 'a8a6', 'h5a5', 'h7h5', 'a5c7', 'a6h6', 'h2h4',
            'f7f6', 'c7d7', 'e8f7', 'd7b7', 'd8d3', 'b7b8', 'd3h7', 'b8c8', 'f7g6'],
        flipped: false,
        hints: 0,
        undos: 0,
        result: null,
        updated: 1767225600000
    },
    finalMove: ['c8', 'e6']
};
