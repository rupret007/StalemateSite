// SPDX-License-Identifier: GPL-3.0-or-later
import { Chess, createGame, playMove, claimDraw, claimReason, intendedClaims, undoTurn, resign,
  loadGame, saveGame, recordResult, readResults, exportPgn, LEVELS, colorName, pieceName } from './chess-core.js?v=99a08f6ff639de1d';
import { ChessEngine } from './chess-engine.js?v=278c2488721a0324';
import { pieceSvg, PIECE_GUIDE, loadPieceArtwork, moveHeading, preferChessArtwork } from './chess-pieces.js?v=6f68830f23c501c2';
import { ChessBoard, MOVE_ANIMATION_MS } from './chess-board.js?v=9ede3ecb6bb4b1d2';

// The game is not ready with missing pieces or board styling. Keep the existing
// deliberate loading/retry UI and saved position until every visual asset loads.
preferChessArtwork(document.body);
const hasBoardStyle = link => !!link.sheet?.cssRules?.length;
await Promise.all([loadPieceArtwork(), ...[...document.querySelectorAll('link[data-game-required]')].map(link => hasBoardStyle(link) ? Promise.resolve() : new Promise((resolve, reject) => {
  if (globalThis.SuiteLoading?.state === 'failed') { reject(new Error('The chessboard style could not load.')); return; }
  link.addEventListener('load', () => hasBoardStyle(link) ? resolve() : reject(new Error('The chessboard style could not load.')), { once: true });
  link.addEventListener('error', () => reject(new Error('The chessboard style could not load.')), { once: true });
}))]);

const $ = id => document.getElementById(id);
const suite = globalThis.Suite;
const engine = new ChessEngine();
let storage;
try { storage = globalThis.localStorage; } catch { storage = null; }
let game = loadGame(storage);
let selected = null;
let focused = 'e2';
let hintMove = null;
let reviewing = null;
let busy = false;
let failure = false;
let suspended = false;
let generation = 0;
let feedback = '';
let promotionMove = null;
let saveOk = true;
let confirmAction = null;
let claimChoices = [];
let statsSaved = true;
let opened = false;
let progressReceipt = null;
let progressReceiptId = null;
const resultShare = globalThis.SuiteShare?.create({ host: $('chess-result-share'), game: 'chess' });
const squares = new Map();
let boardView;
let boardFitFrame = 0;
function scheduleBoardFit() {
  if (boardFitFrame) { return; }
  boardFitFrame = globalThis.requestAnimationFrame(() => {
    boardFitFrame = 0;
    const section = $('game'), host = $('board');
    if (section.hidden) { return; }
    const previous = section.style.getPropertyValue('--chess-table-limit');
    let next = '';
    if (globalThis.innerHeight > 520) {
      const style = globalThis.getComputedStyle(host.parentElement);
      const padding = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
      const bottomPadding = parseFloat(globalThis.getComputedStyle(document.body).paddingBottom) || 0;
      const top = host.getBoundingClientRect().top + globalThis.scrollY;
      const player = $('bottom-player').parentElement.getBoundingClientRect().height;
      const footer = [...document.querySelectorAll('.stalemate-strip, #suite-music-status')]
        .filter(node => globalThis.getComputedStyle(node).position === 'fixed')
        .reduce((height, node) => height + node.getBoundingClientRect().height, 0);
      const available = Math.max(216, Math.floor(globalThis.innerHeight - top - player - bottomPadding - footer - 6));
      next = `${Math.min(620, available + padding)}px`;
    }
    if (next === previous) { return; }
    if (next) { section.style.setProperty('--chess-table-limit', next); }
    else { section.style.removeProperty('--chess-table-limit'); }
    // Chessground observes its wrapper and updates bounds after a resize.
    // Rebuilding it here would replace the keyboard grid and active gestures.
  });
}
globalThis.addEventListener('resize', scheduleBoardFit);
globalThis.visualViewport?.addEventListener('resize', scheduleBoardFit);
if (globalThis.ResizeObserver) {
  const sizeObserver = new globalThis.ResizeObserver(scheduleBoardFit);
  for (const node of [document.querySelector('.chess-header'), $('top-player').parentElement, $('bottom-player').parentElement]) { sizeObserver.observe(node); }
}
document.fonts?.ready.then(scheduleBoardFit);

function cancelSearch(keepWarm = false) {
  if (!keepWarm) { boardView?.cancel(); }
  generation++;
  if (!keepWarm || busy) { engine.cancel(); }
  busy = false;
}
function announce(message) { feedback = message; $('status').textContent = message; }
function progressEvent() {
  if (!game?.result || !game.chess.history().length) {return null;}
  const local = game.mode === 'local';
  return { id: game.progressId, game: 'chess', mode: game.mode, difficulty: local ? 'unknown' : game.level,
    kind: 'match', completed: true, outcome: !game.result.winner ? 'draw' : local ? 'complete' : game.result.winner === game.side ? 'win' : 'loss',
    moves: game.chess.history().length, local, assisted: game.hints > 0 || game.undos > 0,
    hints: game.hints, undos: game.undos, winner: game.result.winner, reason: game.result.reason };
}
function persist() {
  if (!game) { return; }
  // Old unfinished games adopt an identity before the next move. Old completed
  // games remain reviewable/shareable without fabricated historical results.
  if (!game.result && !game.progressId) {game.progressId = globalThis.SuiteProgress?.newRunId('chess');}
  saveOk = saveGame(storage, game);
  if (game.result) {
    statsSaved = recordResult(storage, game);
    const event = progressEvent();
    if (event?.id && globalThis.SuiteProgress) {
      const receipt = globalThis.SuiteProgress.record(event);
      if (progressReceiptId !== event.id || receipt.newlyEarned?.length || receipt.improvement) {
        progressReceiptId = event.id; progressReceipt = receipt;
      }
    }
  }
}
function syncMute() {
  const muted = suite?.isMuted?.() || false;
  $('mute').textContent = muted ? 'Sound off' : 'Sound on';
  $('mute').setAttribute('aria-pressed', String(muted));
  $('mute').setAttribute('aria-label', muted ? 'Sound off. Unmute game sounds' : 'Sound on. Mute game sounds');
}
globalThis.addEventListener('suite:audiochange', syncMute);
function musicBlocked() { return !opened || !!game?.result || suspended || !!document.querySelector('dialog[open]'); }
function syncMusicGate() { suite?.setMusicGameBlocked?.(musicBlocked); }
function humanTurn() { return game && (game.mode === 'local' || game.chess.turn() === game.side); }
function livePosition() { return reviewing === null; }
function playablePosition() { return opened && game && !game.result && humanTurn() && livePosition() && !suspended; }
function canMove() { return playablePosition() && !document.querySelector('dialog[open]'); }
function shownChess() {
  if (reviewing === null) { return game.chess; }
  const moves = game.chess.history({ verbose: true });
  return new Chess(reviewing === 0 ? game.start : moves[reviewing - 1].after);
}
function currentFocus(square) {
  focused = square;
  for (const [name, button] of squares) { button.tabIndex = name === focused ? 0 : -1; }
}
function focusBoard(square = focused) { currentFocus(square); squares.get(square)?.focus(); }
function chosenMode() { return document.querySelector('input[name="mode"]:checked').value; }

function renderBoard() {
  if (!game) { return; }
  const chess = shownChess();
  if (!boardView) {
    boardView = new ChessBoard($('board'), {
      select: activate,
      move: (from, to) => { if (canMove()) { selected = from; activate(to); } },
      cancel: () => { selected = null; feedback = 'Move cancelled. Select a piece to try again.'; render(); }
    });
  }
  const history = game.chess.history({ verbose: true });
  const last = history[(reviewing ?? history.length) - 1];
  const heading = last ? moveHeading(last.from, last.to, game.flipped) : 0;
  const legal = selected && canMove() ? chess.moves({ square: selected, verbose: true }) : [];
  const active = document.activeElement?.dataset?.square;
  const files = [...'abcdefgh'];
  const ranks = [8, 7, 6, 5, 4, 3, 2, 1];
  if (game.flipped) { files.reverse(); ranks.reverse(); }
  const grid = boardView.grid;
  const orientation = game.flipped ? 'black' : 'white';
  const reorder = grid.dataset.orientation !== orientation || grid.childElementCount !== 64;
  const frag = reorder ? document.createDocumentFragment() : null;
  for (const rank of ranks) {
    for (const file of files) {
      const square = `${file}${rank}`;
      let button = squares.get(square);
      if (!button) {
        button = document.createElement('button'); button.type = 'button';
        button.dataset.square = square;
        squares.set(square, button);
      }
      const piece = chess.get(square);
      const target = legal.find(move => move.to === square);
      const checked = piece?.type === 'k' && piece.color === chess.turn() && chess.isCheck();
      const lastSquare = last && [last.from, last.to].includes(square);
      if (square === last?.from) {
        button.dataset.moveOrigin = '';
        button.style.setProperty('--move-heading', `${heading}deg`);
      } else if (button.hasAttribute('data-move-origin')) {
        button.removeAttribute('data-move-origin');
        button.style.removeProperty('--move-heading');
      }
      button.className = ['square', (file.charCodeAt(0) + rank) % 2 ? '' : 'dark',
        square === selected ? 'selected' : '', target ? 'legal' : '', target?.captured ? 'capture' : '',
        lastSquare ? 'last' : '', checked ? 'checked' : '', hintMove && [hintMove.slice(0, 2), hintMove.slice(2, 4)].includes(square) ? 'hinted' : ''].filter(Boolean).join(' ');
      const decoration = `${file === files[0] ? `<span class="coord rank" aria-hidden="true">${rank}</span>` : ''}${rank === ranks[7] ? `<span class="coord file" aria-hidden="true">${file}</span>` : ''}${checked ? '<span class="check-label" aria-hidden="true">CHECK</span>' : ''}`;
      if (button.innerHTML !== decoration) button.innerHTML = decoration;
      button.setAttribute('aria-label', `${square}, ${piece ? `${colorName(piece.color)} ${pieceName(piece.type)}` : 'empty'}${checked ? ', in check' : ''}${target ? target.captured ? ', legal capture' : ', legal move' : ''}${lastSquare ? ', last move' : ''}${hintMove && [hintMove.slice(0, 2), hintMove.slice(2, 4)].includes(square) ? ', hint' : ''}`);
      button.setAttribute('aria-pressed', String(selected === square));
      button.tabIndex = square === focused ? 0 : -1;
      frag?.append(button);
    }
  }
  boardView.update({ chess, id: game.id, view: reviewing ?? 'live', flipped: game.flipped,
    selected, hint: hintMove, last, allowed: canMove(), local: game.mode === 'local' });
  if (frag) {
    // Only a new grid or a board flip needs to move the controls and restore focus.
    grid.replaceChildren(frag);
    grid.dataset.orientation = orientation;
    if (active) focusBoard(active);
  }
  const topColor = game.flipped ? 'w' : 'b';
  const label = color => game.mode === 'local' ? `${colorName(color)} pieces` : color === game.side ? `You · ${colorName(color)}` : `Computer<span class="player-level"> · ${LEVELS[game.level].label}</span> · ${colorName(color)}`;
  const bottomColor = topColor === 'w' ? 'b' : 'w';
  $('top-player').innerHTML = label(topColor);
  $('bottom-player').innerHTML = label(bottomColor);
  $('top-player').dataset.color = topColor;
  $('bottom-player').dataset.color = bottomColor;
  const turn = !game.result && livePosition() ? game.chess.turn() : null;
  $('top-player').parentElement.toggleAttribute('data-turn', turn === topColor);
  $('bottom-player').parentElement.toggleAttribute('data-turn', turn === bottomColor);
  const until = reviewing ?? history.length;
  for (const [id, color] of [['top-captured', topColor], ['bottom-captured', bottomColor]]) {
    const captured = history.slice(0, until).filter(move => move.color === color && move.captured);
    const counts = ['q', 'r', 'b', 'n', 'p'].map(type => ({
      type, count: captured.filter(move => move.captured === type).length
    })).filter(group => group.count);
    const detail = counts.length ? 'Captured: ' + counts.map(({ type, count }) =>
      `${count} ${pieceName(type)}${count > 1 ? 's' : ''}`).join(', ') : 'No captures yet';
    const capturedColor = color === 'w' ? 'b' : 'w';
    const tray = counts.map(({ type, count }) =>
      `<span>${pieceSvg(type, capturedColor)}${count > 1 ? `<b>×${count}</b>` : ''}</span>`).join('');
    const shelf = $(id);
    shelf.classList.toggle('has-captures', counts.length > 0);
    shelf.innerHTML = `<span class="capture-detail">${detail}</span><span class="capture-tray" aria-hidden="true">${tray}</span>`;
    $(id).title = detail;
    $(`${colorName(color).toLowerCase()}-captured-review`).textContent = `${colorName(color)} · ${detail}`;
  }
  const boardState = reviewing !== null ? `Reviewing after ${reviewing} half-moves.` : game.result
    ? `${game.result.winner ? `${colorName(game.result.winner)} wins` : 'Draw'}. ${game.result.reason}. Game finished.`
    : `${colorName(chess.turn())} to move.`;
  $('board').setAttribute('aria-label', `Chessboard. ${game.flipped ? 'Black' : 'White'} at bottom. ${boardState} Arrow keys move focus. Enter selects or moves. Escape clears selection.`);
}
function renderHistory() {
  const activePly = document.activeElement?.dataset?.ply;
  const history = game.chess.history();
  const list = $('moves');
  list.replaceChildren();
  for (let i = 0; i < history.length; i += 2) {
    const row = document.createElement('li');
    const number = document.createElement('span'); number.textContent = `${i / 2 + 1}.`; row.append(number);
    for (let j = i; j < Math.min(i + 2, history.length); j++) {
      const move = document.createElement('button'); move.type = 'button'; move.textContent = history[j];
      move.dataset.ply = String(j + 1);
      move.setAttribute('aria-label', `Review move ${Math.floor(j / 2) + 1}, ${j % 2 ? 'Black' : 'White'}: ${history[j]}`);
      move.setAttribute('aria-current', String((reviewing ?? history.length) === j + 1));
      row.append(move);
    }
    list.append(row);
  }
  if (activePly) { list.querySelector(`[data-ply="${activePly}"]`)?.focus(); }
  $('move-count').textContent = history.length ? `· ${Math.ceil(history.length / 2)}` : '';
  $('no-moves').hidden = !!history.length;
  $('previous').disabled = (reviewing ?? history.length) <= 0;
  $('next').disabled = reviewing === null || reviewing >= history.length;
  $('live').disabled = reviewing === null;
  $('live').textContent = game.result ? 'Final board' : 'Live board';
  if (reviewing === null) { list.scrollTop = list.scrollHeight; }
}
function render() {
  syncMusicGate();
  if (!game || !opened) { return; }
  renderBoard(); renderHistory(); syncMute();
  scheduleBoardFit();
  const ended = game.result;
  const local = game.mode === 'local';
  $('game-label').textContent = local ? 'PASS & PLAY · UNTIMED' : `${LEVELS[game.level].label} · COMPUTER PRACTICE`;
  $('turn').textContent = reviewing !== null ? 'Reviewing moves' : ended ? ended.winner ? `${colorName(ended.winner)} wins!` : 'A well-fought draw' : `${colorName(game.chess.turn())} to move${game.chess.isCheck() ? ' · CHECK' : ''}`;
  let status = feedback;
  if (reviewing !== null) { status = `After ${reviewing} half-moves. ${ended ? 'Return to Final board to see the result.' : 'Return to Live board to play.'}`; }
  else if (ended) { status = ended.reason + (ended.intended ? ` · intended move ${ended.intended}` : ''); }
  else if (suspended) { status = 'Game paused. Press Continue playing when you’re ready.'; }
  else if (busy) { status = humanTurn() ? 'Looking for a hint… You can still make your move.' : 'Computer thinking…'; }
  else if (!status) { status = game.chess.isCheck() ? 'Your king is under attack. Move out of check.' : local ? 'Drag or tap to move. Pass the device after your move.' : humanTurn() ? 'Your move. Drag a piece, or tap it and a marked square.' : 'Preparing the computer…'; }
  $('status').textContent = status;
  $('save-status').classList.toggle('storage-problem', !saveOk || !statsSaved);
  $('save-status').textContent = saveOk && statsSaved ? 'Saved on this device only.' : 'Storage is unavailable. Keep this page open; download PGN to keep your moves.';
  $('hint').hidden = local;
  $('hint').disabled = !!ended || !humanTurn() || busy || !livePosition() || suspended;
  $('undo').textContent = local ? 'Undo move' : 'Undo turn';
  $('undo').disabled = !!ended || !game.chess.history().length || !livePosition() || suspended ||
    (!local && !game.chess.history({ verbose: true }).some(move => move.color === game.side));
  $('claim').disabled = !!ended || !humanTurn() || !livePosition() || busy || suspended;
  $('resign').disabled = !!ended;
  $('engine-recovery').hidden = !failure || !!ended || suspended;
  $('resume-playing').hidden = !suspended || !!ended;
  $('result').hidden = !ended;
  const resultEvent = progressEvent();
  resultShare?.setResult(resultEvent);
  $('progress-result').textContent = !ended ? '' : progressReceipt?.storageAvailable === false
    ? 'Progress cannot be saved in this browser. Your game is still playable.'
    : progressReceipt?.newlyEarned?.length ? `Goal earned: ${progressReceipt.newlyEarned.map(goal => goal.title).join(' · ')}.` : '';
  $('result-details').textContent = ended ? `${game.mode === 'local' ? 'Local two-player game' : `Computer practice · ${LEVELS[game.level].label}`}. ${game.chess.history().length} half-move${game.chess.history().length === 1 ? '' : 's'}. ${game.hints} hints, ${game.undos} takebacks. ${ended.winner ? ended.winner === game.side && !local ? 'Nice work! Ready for another?' : 'Every game teaches you something.' : 'Want a rematch?'}` : '';
  $('mode-help').textContent = local ? 'Two players, one device. Undo takes back one move; both players should agree. Use Flip board when passing the device. Resign concedes for the side whose turn it is. Takebacks are available until the game ends.' : 'Untimed practice. Undo takes back your last turn (your move and the computer reply, if played). Hints suggest a move without playing it. Hints and takebacks are counted in your result. Resign concedes your game, even during the computer’s turn. Takebacks are available until the game ends.';
  const stats = readResults(storage);
  $('records').textContent = `On this device: computer ${stats.wins} wins · ${stats.losses} losses · ${stats.draws} draws. Local games: ${stats.local}. Completed games with hints/takebacks: ${stats.assisted}.`;
}
function afterMove(move) {
  selected = null; hintMove = null; feedback = '';
  focused = move.to;
  persist();
  if (game.result) { engine.cancel(); }
  if (suite?.isStudioAudio?.()) {
    const cue = game.result ? !game.result.winner ? 'draw'
      : game.mode === 'local' || game.result.winner === game.side ? 'win' : 'lose'
      : game.chess.isCheck() ? 'check' : move.captured ? 'capture' : 'move';
    suite.playSound('chess.' + cue);
  } else if (game.result?.winner) {
    if (game.mode === 'local' || game.result.winner === game.side) { suite?.win?.(); } else { suite?.buzz?.(); }
  } else if (game.result) { suite?.ding?.(); }
  else { suite?.beep?.(move.captured ? 330 : 520, 0.045, 'triangle', 0.035); }
  render();
  void queueComputer();
}
async function queueComputer(hint = false) {
  if (!opened || !game || game.result || busy || !livePosition() || suspended || document.hidden || document.querySelector('dialog[open]') || (hint ? !humanTurn() : humanTurn())) { return; }
  if (!hint && claimReason(game.chess)) { cancelSearch(); claimDraw(game); persist(); render(); return; }
  const turnGame = game;
  const fen = game.chess.fen();
  const ticket = ++generation;
  const startedAt = globalThis.performance.now();
  const settle = !hint && game.chess.history().length && !boardView.motion.matches ? MOVE_ANIMATION_MS : 0;
  busy = true; failure = false; feedback = '';
  render();
  try {
    const move = await engine.search(game.chess.history({ verbose: true }).map(item => item.lan), game.level, { hint });
    // A warm low-depth search can finish in 10–20ms. Let the human's existing
    // piece animation settle so the reply does not visually swallow that move.
    // Search time counts toward this bound; reduced motion adds no wait.
    const remaining = settle - (globalThis.performance.now() - startedAt);
    if (move && remaining > 0) { await new Promise(resolve => setTimeout(resolve, remaining)); }
    if (!move || generation !== ticket || turnGame !== game || game.chess.fen() !== fen || game.result || suspended) { return; }
    busy = false;
    if (!game.chess.moves({ verbose: true }).some(item => item.lan === move)) { throw new Error('The computer returned an illegal move.'); }
    if (hint) {
      hintMove = move; selected = null; game.hints++;
      const choice = game.chess.moves({ verbose: true }).find(item => item.lan === move);
      feedback = `Try ${pieceName(choice.piece)} ${choice.from} → ${choice.to}${choice.promotion ? `, promote to ${pieceName(choice.promotion)}` : ''}. ${choice.san.includes('#') ? 'This is checkmate.' : choice.san.includes('+') ? 'This gives check.' : choice.flags.includes('k') || choice.flags.includes('q') ? 'Castling moves your king and rook together.' : choice.flags.includes('e') ? `This captures the pawn on ${choice.to[0]}${choice.from[1]} en passant.` : choice.captured ? `This captures a ${pieceName(choice.captured)}.` : `${PIECE_GUIDE[choice.piece].reminder} A bounded suggestion; compare it with your plan.`}`;
      persist(); render();
    } else { afterMove(playMove(game, move)); }
  } catch (error) {
    if (generation !== ticket || turnGame !== game) { return; }
    busy = false; failure = true; feedback = `${error.message} Retry, or continue with a friend.`; render();
  }
}
function enterGame() {
  suite?.stopSounds?.(); suite?.setSoundPaused?.(false);
  opened = true; suspended = false; failure = false; selected = null; hintMove = null; reviewing = null; feedback = '';
  $('setup').hidden = true; $('game').hidden = false;
  focused = game.flipped ? 'e7' : 'e2';
  persist(); render(); globalThis.scrollTo(0, 0); focusBoard();
  void queueComputer();
}
function openSetup() {
  suite?.stopSounds?.(); suite?.setSoundPaused?.(true);
  cancelSearch(); opened = false;
  syncMusicGate();
  $('setup').hidden = false; $('game').hidden = true;
  $('continue').hidden = !game;
  $('continue').textContent = game?.result ? 'Review last game' : 'Continue game';
  $('saved-description').textContent = game && !game.result ? `${game.mode === 'local' ? 'Two players' : LEVELS[game.level].label + ' computer'} · ${game.chess.history().length} half-moves saved on this device.` : game?.result ? `Last game: ${game.result.reason}. Your completed result is saved.` : 'Choose an opponent and you’re ready.';
  document.querySelector('input[name="mode"]:checked').focus();
}
function activate(square) {
  currentFocus(square);
  if (!canMove()) { if (reviewing !== null) { announce('You are reviewing. Return to Live board to play.'); } return; }
  const piece = game.chess.get(square);
  if (selected === square) { selected = null; render(); return; }
  const options = selected ? game.chess.moves({ square: selected, verbose: true }).filter(move => move.to === square) : [];
  if (options.length) {
    if (options.some(move => move.promotion)) {
      promotionMove = { from: selected, to: square };
      $('promotion-title').textContent = `${colorName(game.chess.turn())} pawn promotion`;
      $('promotion').querySelector('p').textContent = `Choose a piece for ${square}. You can have more than one queen.`;
      for (const button of $('promotion').querySelectorAll('[data-promote]')) {
        button.innerHTML = `${pieceSvg(button.dataset.promote, game.chess.turn())}<span>${PIECE_GUIDE[button.dataset.promote].name}</span>`;
      }
      $('promotion').showModal(); render(); return;
    }
    cancelSearch(true); failure = false;
    afterMove(playMove(game, { from: selected, to: square })); return;
  }
  // A king may never step onto a square an enemy piece attacks. Name the
  // attacking piece instead of leaving the player with a generic refusal.
  const mover = selected ? game.chess.get(selected) : null;
  const enemy = game.chess.turn() === 'w' ? 'b' : 'w';
  const attacker = mover?.type === 'k' && !piece && game.chess.isAttacked(square, enemy) ? game.chess.attackers(square, enemy)[0] : null;
  if (attacker) {
    feedback = `${colorName(mover.color)} king cannot move to ${square}. The ${colorName(enemy).toLowerCase()} ${pieceName(game.chess.get(attacker).type)} on ${attacker} attacks that square.`;
    render(); return;
  }
  if (piece?.color === game.chess.turn()) {
    selected = square; hintMove = null;
    const count = new Set(game.chess.moves({ square, verbose: true }).map(move => move.to)).size;
    feedback = `${colorName(piece.color)} ${pieceName(piece.type)} at ${square}. ${count ? `${count} legal ${count === 1 ? 'destination' : 'destinations'} marked.` : 'No legal moves for this piece.'}`;
  } else {
    feedback = selected ? `That move is not legal. ${game.chess.isCheck() ? 'Your king is in check; choose a marked move that gets it safe.' : PIECE_GUIDE[game.chess.get(selected).type].reminder + ' Choose a marked square.'}` : `Select a ${colorName(game.chess.turn())} piece. It is ${colorName(game.chess.turn())}’s turn.`;
  }
  render();
}
function review(ply) {
  suite?.stopSounds?.();
  cancelSearch(); selected = null; hintMove = null;
  reviewing = ply >= game.chess.history().length ? null : Math.max(0, ply);
  render();
  if (reviewing === null) { void queueComputer(); }
}
function ask(title, text, action) {
  cancelSearch(); confirmAction = action;
  $('confirm-title').textContent = title; $('confirm-text').textContent = text;
  $('confirm').showModal(); render();
}
function settings() {
  const local = chosenMode() === 'local';
  $('computer-options').hidden = local; $('local-description').hidden = !local;
  $('level-description').textContent = LEVELS[$('level').value].description;
  $('new-game').querySelector('button[type=submit]').textContent = local ? 'Play 2-player chess →' : 'Play computer →';
}
$('board').addEventListener('click', event => {
  const square = event.target.closest('[data-square]')?.dataset.square;
  // Pointer input belongs to Chessground. Keyboard and assistive clicks use
  // these real buttons and the same rules adapter without a second move path.
  if (square && event.detail === 0) { activate(square); }
});
$('board').addEventListener('focusin', event => { if (event.target.dataset.square) { currentFocus(event.target.dataset.square); } });
$('board').addEventListener('keydown', event => {
  if (event.key === 'Escape') { boardView?.cancel(); selected = null; hintMove = null; feedback = 'Selection cleared.'; render(); event.preventDefault(); return; }
  const directions = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };
  if (!directions[event.key]) { return; }
  event.preventDefault();
  const [x, y] = directions[event.key];
  const sign = game.flipped ? -1 : 1;
  const file = Math.max(0, Math.min(7, focused.charCodeAt(0) - 97 + x * sign));
  const rank = Math.max(1, Math.min(8, Number(focused[1]) + y * sign));
  focusBoard(`${String.fromCharCode(97 + file)}${rank}`);
});
$('new-game').addEventListener('submit', event => {
  event.preventDefault();
  const start = () => {
    cancelSearch();
    const side = chosenMode() === 'local' ? 'w' : $('side').value === 'random' ? Math.random() < 0.5 ? 'w' : 'b' : $('side').value;
    game = createGame({ mode: chosenMode(), side, level: $('level').value });
    enterGame();
  };
  if (game && !game.result && game.chess.history().length) { ask('Start a new game?', 'This replaces the unfinished chess game saved on this device.', start); }
  else { start(); }
});
$('mode').addEventListener('change', settings); $('level').addEventListener('change', settings);
$('continue').addEventListener('click', enterGame);
$('mute').addEventListener('click', () => { suite?.setMuted?.(!suite.isMuted()); syncMute(); });
$('hint').addEventListener('click', () => { void queueComputer(true); });
$('undo').addEventListener('click', () => {
  cancelSearch(); failure = false;
  const count = undoTurn(game); selected = null; hintMove = null;
  feedback = `Took back ${count} ${count === 1 ? 'move' : 'moves'}. Your turn to try another plan.`;
  persist(); render(); void queueComputer();
});
$('flip').addEventListener('click', () => { game.flipped = !game.flipped; persist(); render(); globalThis.scrollTo(0, 0); focusBoard(); });
$('previous').addEventListener('click', () => review((reviewing ?? game.chess.history().length) - 1));
$('next').addEventListener('click', () => review((reviewing ?? game.chess.history().length) + 1));
$('live').addEventListener('click', () => review(game.chess.history().length));
$('moves').addEventListener('click', event => { const ply = event.target.closest('[data-ply]')?.dataset.ply; if (ply) { review(Number(ply)); } });
$('new').addEventListener('click', openSetup);
$('resign').addEventListener('click', () => ask('Resign this game?', `${colorName(game.mode === 'computer' ? game.side : game.chess.turn())} concedes. The result will be recorded.`, () => { resign(game); persist(); render(); }));
$('rematch').addEventListener('click', () => {
  cancelSearch(); game = createGame({ mode: game.mode, side: game.mode === 'local' ? 'w' : game.side === 'w' ? 'b' : 'w', level: game.level }); enterGame();
});
$('retry').addEventListener('click', () => { failure = false; feedback = ''; render(); void queueComputer(humanTurn()); });
$('switch-local').addEventListener('click', () => ask('Continue with a friend?', 'This becomes a local two-player game. Its result will be recorded as local play.', () => {
  game.mode = 'local'; failure = false; feedback = 'Pass-and-play. Both players now use this device.'; persist(); render();
}));
function resolveConfirmation(accepted) {
  const action = confirmAction; confirmAction = null;
  $('confirm').close();
  if (accepted) { action?.(); } else if (!opened && game) { enterGame(); } else { render(); }
  void queueComputer();
}
$('confirm-no').addEventListener('click', () => resolveConfirmation(false));
$('confirm-yes').addEventListener('click', () => resolveConfirmation(true));
$('confirm').addEventListener('cancel', event => { event.preventDefault(); resolveConfirmation(false); });
$('promotion').querySelectorAll('[data-promote]').forEach(button => {
  button.addEventListener('click', () => {
    if (!promotionMove || !playablePosition() || !$('promotion').open || document.hidden) { return; }
    const move = { ...promotionMove, promotion: button.dataset.promote };
    promotionMove = null; $('promotion').close(); cancelSearch(true); afterMove(playMove(game, move)); focusBoard(move.to);
  });
});
function closePromotion() { promotionMove = null; $('promotion').close(); render(); if (canMove()) { focusBoard(); } }
$('cancel-promotion').addEventListener('click', closePromotion);
$('promotion').addEventListener('cancel', event => { event.preventDefault(); closePromotion(); });
$('promotion').addEventListener('close', () => { promotionMove = null; render(); if (canMove()) { focusBoard(); } });
function help() {
  cancelSearch(); $('guide').showModal(); $('guide-title').focus({ preventScroll: true }); $('guide').scrollTop = 0; render();
}
$('help').addEventListener('click', help); $('how-to').addEventListener('click', help);
function closeGuide() { $('guide').close(); render(); void queueComputer(); }
$('close-guide').addEventListener('click', closeGuide);
$('dismiss-guide').addEventListener('click', closeGuide);
$('guide').addEventListener('cancel', event => { event.preventDefault(); closeGuide(); });
$('guide').addEventListener('close', () => { render(); void queueComputer(); });
$('claim').addEventListener('click', () => {
  if (claimReason(game.chess)) { claimDraw(game); cancelSearch(); persist(); render(); return; }
  claimChoices = intendedClaims(game.chess);
  $('draw-text').textContent = claimChoices.length ? 'Declare one of these moves to claim threefold repetition or the 50-move rule before playing it. The declared move will not be played.' : 'No draw is claimable in this position or with your next legal move. A claim needs three identical positions or 50 moves per side without a pawn move or capture.';
  $('draw-move').replaceChildren();
  for (const choice of claimChoices) { const option = document.createElement('option'); option.value = choice.move; option.textContent = `${choice.san} · ${choice.reason}`; $('draw-move').append(option); }
  $('draw-move').hidden = !claimChoices.length; document.querySelector('label[for="draw-move"]').hidden = !claimChoices.length;
  $('draw-confirm').hidden = !claimChoices.length;
  $('draw-dialog').showModal();
});
$('draw-cancel').addEventListener('click', () => $('draw-dialog').close());
$('draw-confirm').addEventListener('click', () => {
  if (claimDraw(game, $('draw-move').value)) { cancelSearch(); persist(); render(); }
  $('draw-dialog').close();
});
$('export').addEventListener('click', () => {
  const blob = new globalThis.Blob([exportPgn(game)], { type: 'application/x-chess-pgn;charset=utf-8' });
  const url = globalThis.URL.createObjectURL(blob);
  const link = document.createElement('a'); link.href = url; link.download = 'royal-flush-chess.pgn'; document.body.append(link); link.click(); link.remove();
  setTimeout(() => globalThis.URL.revokeObjectURL(url), 10000);
});
const resume = document.createElement('button'); resume.id = 'resume-playing'; resume.type = 'button'; resume.textContent = 'Continue playing'; resume.hidden = true;
$('status').after(resume);
resume.addEventListener('click', () => { suspended = false; suite?.setSoundPaused?.(false); feedback = ''; render(); void queueComputer(); });
function suspendGame() {
  suite?.stopSounds?.(); suite?.setSoundPaused?.(true);
  cancelSearch(); suspended = true; selected = null; hintMove = null; promotionMove = null; confirmAction = null;
  for (const dialog of document.querySelectorAll('dialog[open]')) { dialog.close(); }
  persist();
  syncMusicGate();
}
suite?.setSoundSettingsPause?.(() => {
  if (opened && game && !game.result) { suspendGame(); render(); return resume; }
  return null;
});
document.addEventListener('visibilitychange', () => {
  if (!opened) { return; }
  if (document.hidden) { suspendGame(); }
  render();
  if (!document.hidden && suspended && !game.result) { resume.focus({ preventScroll: true }); }
});
globalThis.addEventListener('pagehide', suspendGame);
globalThis.addEventListener('pageshow', event => { if (event.persisted) { render(); } });
$('piece-reference').innerHTML = Object.entries(PIECE_GUIDE).map(([type, info]) => `<div><dt><span class="piece-pair">${pieceSvg(type, 'w')}${pieceSvg(type, 'b')}</span>${info.name}</dt><dd>${info.detail}</dd></div>`).join('');
$('setup-art').innerHTML = `<div class="setup-mini-board">${Array.from({ length: 16 }, (_, index) => `<span>${index === 5 ? pieceSvg('n', 'w') : index === 10 ? pieceSvg('k', 'b') : ''}</span>`).join('')}</div>`;
document.querySelector('[data-mode-art="computer"]').innerHTML = pieceSvg('n', 'w');
document.querySelector('[data-mode-art="local"]').innerHTML = pieceSvg('k', 'w') + pieceSvg('k', 'b');
// Shared results link to fresh setup choices only, never a FEN or saved game.
const incomingSetup = new globalThis.URLSearchParams(globalThis.location.search);
const incomingMode = incomingSetup.get('mode');
if (['local', 'computer'].includes(incomingMode)) {document.querySelector(`input[name="mode"][value="${incomingMode}"]`).checked = true;}
if (Object.hasOwn(LEVELS, incomingSetup.get('level'))) {$('level').value = incomingSetup.get('level');}
settings(); syncMute(); openSetup();
const playButton = $('new-game').querySelector('button[type=submit]');
playButton.disabled = false;
$('how-to').disabled = false;
// Native dialog close/cancel paths can change the gate without redrawing the
// board. Resync the existing player; never create a second player or preference.
const musicDialogs = new globalThis.MutationObserver(syncMusicGate);
for (const dialog of document.querySelectorAll('dialog')) {
  musicDialogs.observe(dialog, { attributes: true, attributeFilter: ['open'] });
}
globalThis.SuiteLoading?.ready();
