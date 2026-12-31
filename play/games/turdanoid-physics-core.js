/* Shared ball contact geometry for the campaign and Game Night. */
(function attachTurdanoidPhysics(root) {
  'use strict';

  function paddleVelocity(ball, paddle, english = 1.12) {
    const relative = (ball.x - paddle.x) / (paddle.w / 2);
    const angle = -Math.PI / 2 + Math.max(-1, Math.min(1, relative)) * english;
    const speed = Math.hypot(ball.vx, ball.vy);
    return { vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed };
  }

  function brickOverlap(ball, brick) {
    return !(ball.x + ball.r <= brick.x || ball.x - ball.r >= brick.x + brick.w ||
             ball.y + ball.r <= brick.y || ball.y - ball.r >= brick.y + brick.h);
  }

  /**
   * Reports the face of a brick the ball is driving into.
   * `velocity` is the travel the ball had before this frame's bounces, so a
   * brick the ball brushes on the way out cannot turn a bounce back around.
   * A face only counts while the ball is still heading towards it: the ball
   * striking the left face reverses its horizontal travel, the top face
   * reverses its vertical travel.
   */
  function brickContact(ball, brick, velocity) {
    if (!brickOverlap(ball, brick)) { return null; }
    const vx = velocity ? velocity.vx : (ball.vx || 0);
    const vy = velocity ? velocity.vy : (ball.vy || 0);
    const dx = ball.x - (brick.x + brick.w / 2), dy = ball.y - (brick.y + brick.h / 2);
    const reachX = brick.w / 2 + ball.r, reachY = brick.h / 2 + ball.r;
    const px = reachX - Math.abs(dx), py = reachY - Math.abs(dy);
    const faces = [];
    if (vx > 0 && ball.x < brick.x + brick.w) { faces.push({ face: 'left', side: true, depth: px }); }
    if (vx < 0 && ball.x > brick.x) { faces.push({ face: 'right', side: true, depth: px }); }
    if (vy > 0 && ball.y < brick.y + brick.h) { faces.push({ face: 'top', side: false, depth: py }); }
    if (vy < 0 && ball.y > brick.y) { faces.push({ face: 'bottom', side: false, depth: py }); }
    let strike = null;
    for (const face of faces) { if (!strike || face.depth < strike.depth) { strike = face; } }
    return {
      dx, dy, px, py,
      face: strike ? strike.face : null,
      side: strike ? strike.side : null
    };
  }

  /**
   * Slides the ball clear of every brick it still touches along one axis, so a
   * side strike cannot be undone by the neighbouring brick the ball leaned on.
   * `sign` is the way the ball leaves: -1 for left/up, 1 for right/down.
   */
  function separateAlongAxis(ball, bricks, axis, sign) {
    let edge = null;
    for (const brick of bricks || []) {
      if (!brickOverlap(ball, brick)) { continue; }
      const candidate = axis === 'x'
        ? (sign < 0 ? brick.x : brick.x + brick.w)
        : (sign < 0 ? brick.y : brick.y + brick.h);
      if (edge === null) { edge = candidate; continue; }
      edge = sign < 0 ? Math.min(edge, candidate) : Math.max(edge, candidate);
    }
    if (edge === null) { return false; }
    if (axis === 'x') { ball.x = sign < 0 ? edge - ball.r : edge + ball.r; }
    else { ball.y = sign < 0 ? edge - ball.r : edge + ball.r; }
    return true;
  }

  root.TurdanoidPhysics = { paddleVelocity, brickOverlap, brickContact, separateAlongAxis };
})(typeof globalThis !== 'undefined' ? globalThis : this);
