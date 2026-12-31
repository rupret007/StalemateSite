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

  function brickContact(ball, brick, previous) {
    if (!brickOverlap(ball, brick)) { return null; }
    if (!previous) {
      // Game Night uses overlap depths for its own collision response.
      const dx = ball.x - (brick.x + brick.w / 2), dy = ball.y - (brick.y + brick.h / 2);
      return { dx, dy, px: brick.w / 2 + ball.r - Math.abs(dx), py: brick.h / 2 + ball.r - Math.abs(dy) };
    }

    const dx = ball.x - previous.x, dy = ball.y - previous.y;
    const edgeX = dx > 0 ? brick.x - ball.r : brick.x + brick.w + ball.r;
    const edgeY = dy > 0 ? brick.y - ball.r : brick.y + brick.h + ball.r;
    // The later crossing is where the center entered the radius-expanded brick.
    // Two negative times mean the ball already overlapped it before this step.
    const enterX = dx ? (edgeX - previous.x) / dx : -Infinity;
    const enterY = dy ? (edgeY - previous.y) / dy : -Infinity;
    const time = Math.max(enterX, enterY);
    if (time < 0) { return null; }
    return enterX > enterY ? { axis: 'x', edge: edgeX, time } : { axis: 'y', edge: edgeY, time };
  }

  function bounceOffBrick(ball, contact) {
    ball[contact.axis] = contact.edge;
    if (contact.axis === 'x') { ball.vx = -ball.vx; }
    else { ball.vy = -ball.vy; }
  }

  root.TurdanoidPhysics = { paddleVelocity, brickOverlap, brickContact, bounceOffBrick };
})(typeof globalThis !== 'undefined' ? globalThis : this);
