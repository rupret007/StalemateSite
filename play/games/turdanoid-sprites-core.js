/* Polished play-object painters for TurdAnoid (render only). */
(function attachTurdanoidSprites(root) {
  'use strict';

  function tokens() {
    return (root.TurdanoidTheme && root.TurdanoidTheme.TOKENS) || {
      slime: '#3ecf9a',
      slimeDeep: '#1a7a58',
      brass: '#e8c56a',
      brassDeep: '#a8781c',
      coral: '#ff6d5a',
      porcelain: '#e8f4ef',
      inkDeep: '#061018',
      inkText: '#eaf6f0',
      gold: '#f0d478',
      aqua: '#5ec8e0',
      rose: '#d878a8',
      metal: '#c4d0dc'
    };
  }

  function roundRect(c, x, y, w, h, r) {
    const rad = Math.max(0, Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2));
    c.beginPath();
    c.moveTo(x + rad, y);
    c.arcTo(x + w, y, x + w, y + h, rad);
    c.arcTo(x + w, y + h, x, y + h, rad);
    c.arcTo(x, y + h, x, y, rad);
    c.arcTo(x, y, x + w, y, rad);
    c.closePath();
  }

  function paintBrickBevel(ctx, w, h, opts) {
    const t = tokens();
    const c1 = (opts && opts.c1) || t.slime;
    const c2 = (opts && opts.c2) || t.slimeDeep;
    const depth = Math.max(3.2, Math.min(5.6, h * 0.34));
    const fx = 0.7;
    const fy = 0.5;
    const fw = Math.max(4, w - depth - 1.1);
    const fh = Math.max(4, h - depth - 0.9);
    ctx.save();
    ctx.fillStyle = 'rgba(4,8,12,.96)';
    roundRect(ctx, 0, 0, w, h, 3.6);
    ctx.fill();
    ctx.fillStyle = c2;
    ctx.beginPath();
    ctx.moveTo(fx + fw - 0.2, fy + 1);
    ctx.lineTo(w - 0.45, fy + depth * 0.7);
    ctx.lineTo(w - 0.45, h - 0.45);
    ctx.lineTo(fx + fw - 0.2, fy + fh);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = 'rgba(0,0,0,.52)';
    ctx.beginPath();
    ctx.moveTo(fx + fw - 0.2, fy + 1);
    ctx.lineTo(w - 0.45, fy + depth * 0.7);
    ctx.lineTo(w - 0.45, h - 0.45);
    ctx.lineTo(fx + fw - 0.2, fy + fh);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = 'rgba(4,4,8,.72)';
    ctx.beginPath();
    ctx.moveTo(fx + 0.4, fy + fh);
    ctx.lineTo(fx + fw, fy + fh);
    ctx.lineTo(w - 0.5, h - 0.4);
    ctx.lineTo(1.1, h - 0.4);
    ctx.closePath();
    ctx.fill();
    const face = ctx.createLinearGradient(fx, fy, fx + fw * 0.9, fy + fh);
    face.addColorStop(0, c1);
    face.addColorStop(0.42, c1);
    face.addColorStop(1, c2);
    ctx.fillStyle = face;
    roundRect(ctx, fx, fy, fw, fh, 3.1);
    ctx.fill();
    const key = ctx.createRadialGradient(fx + fw * 0.28, fy + fh * 0.26, 0.4, fx + fw * 0.34, fy + fh * 0.4, fw * 0.72);
    key.addColorStop(0, 'rgba(255,255,255,.46)');
    key.addColorStop(0.4, 'rgba(255,255,255,.08)');
    key.addColorStop(1, 'rgba(0,0,0,.2)');
    ctx.fillStyle = key;
    roundRect(ctx, fx, fy, fw, fh, 3.1);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,.62)';
    ctx.beginPath();
    ctx.ellipse(fx + fw * 0.26, fy + fh * 0.26, fw * 0.14, fh * 0.1, -0.45, 0, 6.283);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,.4)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(fx + 2.2, fy + 1.3);
    ctx.lineTo(fx + fw - 3, fy + 1.3);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(0,0,0,.55)';
    ctx.lineWidth = 1;
    roundRect(ctx, fx + 0.35, fy + 0.35, fw - 0.7, fh - 0.7, 2.7);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,.22)';
    ctx.lineWidth = 0.85;
    roundRect(ctx, fx + 1.15, fy + 1.15, fw - 2.3, fh - 2.3, 2.2);
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,.2)';
    ctx.beginPath();
    ctx.moveTo(fx + fw - 6.4, fy + 1.6);
    ctx.lineTo(fx + fw - 1.8, fy + 1.6);
    ctx.lineTo(fx + fw - 1.8, fy + 5.6);
    ctx.closePath();
    ctx.fill();
    // Phone-scale depth (painted once into each cached brick): a hard lit lip
    // across the top, a glaze pool along the lower face, a reflected rim just
    // above it, and a bright catch where the face meets the extruded side.
    ctx.fillStyle = 'rgba(255,255,255,.5)';
    ctx.fillRect(fx + 3, fy + 0.6, Math.max(1, fw - 7), 1.3);
    ctx.fillStyle = 'rgba(0,10,18,.2)';
    ctx.fillRect(fx + 1.4, fy + fh * 0.64, fw - 2.8, fh * 0.3);
    ctx.fillStyle = 'rgba(255,255,255,.2)';
    ctx.fillRect(fx + 3.4, fy + fh - 2.4, Math.max(1, fw - 8), 0.9);
    ctx.strokeStyle = 'rgba(255,255,255,.34)';
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.moveTo(fx + fw - 0.2, fy + 1.4);
    ctx.lineTo(w - 0.6, fy + depth * 0.7 + 0.4);
    ctx.stroke();
    ctx.fillStyle = 'rgba(0,0,0,.55)';
    ctx.fillRect(1.6, h - 1.2, w - 2.6, 0.9);
    ctx.fillStyle = 'rgba(255,244,220,.4)';
    ctx.fillRect(fx + 2.4, fy + fh - 3.1, Math.min(12, fw * 0.28), 1.1);
    ctx.restore();
    return { extruded: true, depth: depth, inset: true, glaze: true, fx: fx, fy: fy, fw: fw, fh: fh };
  }

  function titleWallSpec(view) {
    const W = (view && view.W) || 390;
    const H = (view && view.H) || 844;
    const palettes = (view && view.palettes) || [
      ['#5ec8e0', '#1a6a88'], ['#e8c56a', '#a8781c'],
      ['#3ecf9a', '#1a7a58'], ['#d878a8', '#7a2858']
    ];
    const colors = Array.from({ length: 4 }, (_, row) => {
      const palette = palettes[row % palettes.length];
      return [palette[0], palette[1] || palette[0]];
    });
    const brickWidth = (W * 0.86 - 6 * 7) / 8;
    const brickHeight = Math.max(15, brickWidth * 0.44);
    return { W, H, colors, brickWidth, brickHeight, bottom: H * 0.065 + 12 + 4 * (brickHeight + 6) };
  }

  function paintTitleWall(ctx, view) {
    const wall = titleWallSpec(view);
    for (let row = 0; row < 4; row++) {
      for (let column = 0; column < 8; column++) {
        ctx.save();
        ctx.translate(wall.W * 0.07 + column * (wall.brickWidth + 6), wall.H * 0.065 + 12 + row * (wall.brickHeight + 6));
        paintBrickBevel(ctx, wall.brickWidth, wall.brickHeight, {
          c1: wall.colors[row][0], c2: wall.colors[row][1]
        });
        ctx.restore();
      }
    }
    return wall.bottom;
  }

  // The title ball and capsules move, but these 32 glazed bricks never change.
  // Keep their native-resolution paint once instead of rebuilding 64 gradients each frame.
  const titleWallCache = { key: '', canvas: null };
  function paintTitleWallCached(ctx, view) {
    const doc = root && root.document;
    if (!doc || !ctx || typeof ctx.drawImage !== 'function' || typeof ctx.getTransform !== 'function') {
      return paintTitleWall(ctx, view);
    }
    const wall = titleWallSpec(view);
    const scale = Math.max(1, Math.abs(ctx.getTransform().a) || 1);
    const key = JSON.stringify([wall.W, wall.H, scale, wall.colors]);
    if (titleWallCache.key !== key) {
      const off = titleWallCache.canvas || doc.createElement('canvas');
      off.width = Math.ceil(wall.W * scale);
      off.height = Math.ceil(wall.bottom * scale);
      const octx = off.getContext('2d');
      if (!octx) {return paintTitleWall(ctx, view);}
      octx.setTransform(scale, 0, 0, scale, 0, 0);
      paintTitleWall(octx, view);
      titleWallCache.canvas = off;
      titleWallCache.key = key;
    }
    // Use the physical dimensions so fractional CSS sizes never rescale the cached pixels.
    ctx.drawImage(titleWallCache.canvas, 0, 0, titleWallCache.canvas.width / scale, titleWallCache.canvas.height / scale);
    return wall.bottom;
  }

  function paintHpPips(ctx, brick) {
    if (!brick || brick.maxHp <= 1) {
      return 0;
    }
    const pips = Math.max(1, Math.min(5, Math.ceil(brick.hp)));
    // Lost hits stay visible as hollow slots, so damage reads by shape
    // (filled vs. ring) on a dark tray rather than by colour or size alone.
    const slots = Math.max(pips, Math.min(5, Math.ceil(brick.maxHp) || pips));
    const right = brick.x + brick.w - 6;
    const cy = brick.y + brick.h - 5;
    const porcelain = tokens().porcelain || '#e8f4ef';
    ctx.fillStyle = 'rgba(4,10,14,.66)';
    roundRect(ctx, right - (slots - 1) * 5 - 3.2, cy - 2.9, (slots - 1) * 5 + 6.4, 5.8, 2.9);
    ctx.fill();
    for (let i = 0; i < slots; i += 1) {
      const cx = right - i * 5;
      ctx.beginPath();
      if (i < pips) {
        ctx.fillStyle = 'rgba(0,0,0,.45)';
        ctx.arc(cx, cy + 0.5, 1.7, 0, 6.283);
        ctx.fill();
        ctx.beginPath();
        ctx.fillStyle = porcelain;
        ctx.arc(cx, cy, 1.6, 0, 6.283);
        ctx.fill();
        ctx.strokeStyle = 'rgba(8,12,16,.8)';
        ctx.lineWidth = 0.7;
        ctx.stroke();
      } else {
        ctx.strokeStyle = 'rgba(232,244,239,.55)';
        ctx.lineWidth = 0.8;
        ctx.arc(cx, cy, 1.25, 0, 6.283);
        ctx.stroke();
      }
    }
    return pips;
  }

  function paintPaddle(ctx, paddle, powers, nowMs, view) {
    const t = tokens();
    const p = powers || {};
    const W = (view && view.W) || 390;
    const H = (view && view.H) || 844;
    const reduced = !!(view && view.reducedMotion);
    const sq = Math.min(1, paddle.squash || 0);
    const x = paddle.x - paddle.w / 2;
    const y = paddle.y + (paddle.recoil || 0);
    const w = paddle.w;
    const h = paddle.h;
    ctx.save();
    if (sq > 0 && !reduced) {
      ctx.translate(paddle.x, y + h / 2);
      ctx.scale(1 + sq * 0.1, 1 - sq * 0.08);
      ctx.translate(-paddle.x, -(y + h / 2));
    }
    if (p.shield) {
      const sg = ctx.createLinearGradient(0, paddle.y + paddle.h, 0, H);
      sg.addColorStop(0, 'rgba(94,200,224,.48)');
      sg.addColorStop(1, 'rgba(94,200,224,0)');
      ctx.fillStyle = sg;
      ctx.fillRect(0, paddle.y + paddle.h + 2, W, H - paddle.y - paddle.h - 2);
    }
    ctx.fillStyle = 'rgba(0,0,0,.5)';
    ctx.beginPath();
    ctx.ellipse(paddle.x, y + h + 8, w * 0.5, 6.2, 0, 0, 6.283);
    ctx.fill();
    ctx.fillStyle = 'rgba(232,197,106,.1)';
    ctx.beginPath();
    ctx.ellipse(paddle.x, y + h + 10, w * 0.38, 3.2, 0, 0, 6.283);
    ctx.fill();
    const cupY = y - 3;
    const cupH = h + 7;
    ctx.fillStyle = '#08171e';
    roundRect(ctx, x - 1.6, cupY - 1.4, w + 3.2, cupH + 2.8, cupH / 2 + 1);
    ctx.fill();
    const body = ctx.createLinearGradient(0, cupY, 0, cupY + cupH);
    body.addColorStop(0, '#e3f9f3');
    body.addColorStop(.16, '#72a9a4');
    body.addColorStop(.36, '#325f66');
    body.addColorStop(.68, '#173943');
    body.addColorStop(1, '#0b212d');
    ctx.fillStyle = body;
    roundRect(ctx, x, cupY, w, cupH, cupH / 2);
    ctx.fill();
    ctx.strokeStyle = '#add9d1';
    ctx.lineWidth = 1.5;
    roundRect(ctx, x + 1.4, cupY + 1.2, w - 2.8, cupH - 2.4, cupH / 2 - 1);
    ctx.stroke();
    // Exact width and midpoint come from the game paddle. These marks help
    // judge steep centre returns and shallow edge returns without extra UI.
    const stateRim = p.fire ? (t.coral || '#ff6d5a') : p.gold ? (t.brass || '#e8c56a')
      : p.laser ? (t.rose || '#d878a8') : p.shield ? (t.aqua || '#5ec8e0') : '#d7f5eb';
    const strikeY = cupY + cupH * .37;
    ctx.fillStyle = '#0d272e';
    roundRect(ctx, x + 5, strikeY, w - 10, cupH * .5, 3.6);
    ctx.fill();
    ctx.lineWidth = 1.8;
    ctx.strokeStyle = stateRim;
    ctx.beginPath();
    ctx.moveTo(x + 5, strikeY);
    ctx.lineTo(x + w - 5, strikeY);
    ctx.stroke();
    ctx.fillStyle = '#94b8b5';
    for (const fraction of [.16, .32, .68, .84]) {
      ctx.fillRect(x + w * fraction - .7, strikeY + 2, 1.4, cupH * .14);
    }
    ctx.fillStyle = '#ffdc8e';
    ctx.fillRect(paddle.x - 1.2, strikeY + 1.5, 2.4, cupH * .27);
    ctx.fillRect(x + 5, strikeY + 2.5, 3.2, cupH * .29);
    ctx.fillRect(x + w - 8.2, strikeY + 2.5, 3.2, cupH * .29);
    ctx.fillStyle = t.brassDeep;
    roundRect(ctx, paddle.x - 7, cupY - 7, 14, 9, 3);
    ctx.fill();
    ctx.fillStyle = t.brass;
    roundRect(ctx, paddle.x - 5.5, cupY - 22, 11, 18, 3.2);
    ctx.fill();
    const handle = ctx.createLinearGradient(paddle.x - 5.5, cupY - 22, paddle.x + 5.5, cupY - 4);
    handle.addColorStop(0, '#f3e0b8');
    handle.addColorStop(0.4, '#a87838');
    handle.addColorStop(1, '#5a3818');
    ctx.fillStyle = handle;
    roundRect(ctx, paddle.x - 5.5, cupY - 22, 11, 18, 3.2);
    ctx.fill();
    ctx.fillStyle = 'rgba(80,48,12,.42)';
    ctx.fillRect(paddle.x - 4.2, cupY - 17, 8.4, 1.3);
    ctx.fillRect(paddle.x - 4.2, cupY - 12.4, 8.4, 1.3);
    ctx.fillRect(paddle.x - 4.2, cupY - 8, 8.4, 1.3);
    ctx.fillStyle = 'rgba(255,255,255,.35)';
    ctx.fillRect(paddle.x - 3.4, cupY - 20.4, 3.2, 12);
    ctx.fillStyle = '#fff9';
    ctx.fillRect(x + w * .15, cupY + 2, w * .23, 1.6);
    ctx.fillRect(x + w * .63, cupY + 2, w * .17, 1.6);
    if (p.laser) {
      ctx.fillStyle = t.rose;
      roundRect(ctx, x + 8, y - 7, 6, 8, 2);
      ctx.fill();
      roundRect(ctx, x + w - 14, y - 7, 6, 8, 2);
      ctx.fill();
    }
    if (p.hotdog) {
      ctx.fillStyle = '#7a3a14';
      roundRect(ctx, x + 3, y - 8, 6, 8, 2);
      ctx.fill();
      roundRect(ctx, x + w - 9, y - 8, 6, 8, 2);
      ctx.fill();
    }
    ctx.restore();
    return { x: x, y: y, w: w, h: h, plunger: true, enamel: true };
  }

  // The porcelain body is rasterized once. Eyes, rim and the trail stay live.
  const ballDiscCache = { plain: null, fire: null };
  function ballDisc(fire) {
    const key = fire ? 'fire' : 'plain';
    if (ballDiscCache[key]) {return ballDiscCache[key];}
    const doc = root && root.document;
    if (!doc || typeof doc.createElement !== 'function') {return null;}
    const canvas = doc.createElement('canvas');
    canvas.width = canvas.height = 96;
    const g = canvas.getContext('2d');
    if (!g) {return null;}
    const body = g.createRadialGradient(30, 28, 4, 48, 48, 46);
    if (fire) {
      body.addColorStop(0, '#fff6d4');
      body.addColorStop(0.32, '#ffb15a');
      body.addColorStop(0.7, '#c44820');
      body.addColorStop(1, '#4a140c');
    } else {
      body.addColorStop(0, '#fff8e8');
      body.addColorStop(.38, '#efc76e');
      body.addColorStop(.72, '#a86727');
      body.addColorStop(1, '#452923');
    }
    g.fillStyle = body;
    g.beginPath();
    g.arc(48, 48, 44, 0, 6.283);
    g.fill();
    g.fillStyle = fire ? 'rgba(90,24,8,.3)' : 'rgba(40,16,8,.32)';
    g.beginPath();
    g.ellipse(48, 62, 24, 14, 0, 0, 6.283);
    g.fill();
    g.strokeStyle = '#5c3219';
    g.lineWidth = 5;
    g.beginPath();
    g.arc(48, 48, 40, 0, 6.283);
    g.stroke();
    g.fillStyle = 'rgba(255,255,255,.82)';
    g.beginPath();
    g.ellipse(34, 30, 11, 7, -0.6, 0, 6.283);
    g.fill();
    ballDiscCache[key] = canvas;
    return canvas;
  }

  // A high-contrast court marker follows the actual X position of an
  // approaching ball. It stays below the action and predicts no bounces.
  function paintReturnRail(ctx, W, H, paddleY, ball) {
    const rail = Math.min(H - 5, paddleY + 18);
    ctx.save();
    ctx.fillStyle = '#0a1922e8';
    ctx.fillRect(0, rail - 4, W, 12);
    ctx.fillStyle = '#47767a';
    ctx.fillRect(0, rail, W, 1);
    ctx.beginPath();
    for (let division = 1; division < 8; division++) {
      const x = W * division / 8;
      ctx.moveTo(x, rail + 1);
      ctx.lineTo(x, rail + (division === 4 ? 7 : 4));
    }
    ctx.strokeStyle = '#66888b';
    ctx.lineWidth = 1;
    ctx.stroke();
    if (ball && !ball.stuck && ball.vy > 0 && ball.y > H * .55 && ball.y < paddleY) {
      const x = Math.max(10, Math.min(W - 10, ball.x));
      const urgent = paddleY - ball.y < H * .09;
      const tip = rail - (urgent ? 17 : 13), floor = rail + 5;
      // The notch follows live ball X. An open marker grows one tooth when
      // the return is close, with no path prediction, flicker or animation.
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(x - 9, floor);
      ctx.lineTo(x - 9, tip + 8);
      ctx.lineTo(x, tip);
      ctx.lineTo(x + 9, tip + 8);
      ctx.lineTo(x + 9, floor);
      if (urgent) {
        ctx.moveTo(x - 4, floor);
        ctx.lineTo(x, floor - 5);
        ctx.lineTo(x + 4, floor);
      }
      ctx.lineWidth = 5.5;
      ctx.strokeStyle = '#07141e';
      ctx.stroke();
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = urgent ? '#ffda8b' : '#aaf5ec';
      ctx.stroke();
    }
    ctx.restore();
  }

  // Fixed-size cosmetic state. Real contact and break events light the court;
  // a quiet frame does no drawing and allocates nothing.
  function createCourtCues() {
    let contactX, contactY, contactAt = -Infinity;
    let brickX, brickY, brickW, brickH, brickAt = -Infinity, comboLabel = '';
    function reset() {
      contactAt = brickAt = -Infinity;
      comboLabel = '';
    }
    function contact(x, y, now) {
      contactX = x; contactY = y; contactAt = now;
    }
    function brick(x, y, w, h, combo, now) {
      brickX = x + w / 2; brickY = y + h / 2;
      brickW = w; brickH = h; brickAt = now;
      comboLabel = combo >= 4 ? combo + '×' : '';
    }
    function paint(ctx, now, reducedMotion) {
      const contactAge = now - contactAt, brickAge = now - brickAt;
      const contactLife = reducedMotion ? 115 : 235, brickLife = reducedMotion ? 165 : 345;
      if (contactAge >= contactLife && brickAge >= brickLife) return false;
      ctx.save();
      ctx.lineJoin = ctx.lineCap = 'round';
      if (contactAge < contactLife) {
        // Two open notches mark the bounce above the paddle, behind the ball.
        const reach = reducedMotion ? 13 : 13 + contactAge * .028;
        ctx.globalAlpha = reducedMotion ? 1 : Math.min(1, (1 - contactAge / contactLife) * 1.8);
        ctx.beginPath();
        ctx.moveTo(contactX - reach, contactY - 1);
        ctx.lineTo(contactX - reach + 4, contactY - 6);
        ctx.lineTo(contactX - 4, contactY - 6);
        ctx.moveTo(contactX + reach, contactY - 1);
        ctx.lineTo(contactX + reach - 4, contactY - 6);
        ctx.lineTo(contactX + 4, contactY - 6);
        ctx.strokeStyle = '#091822'; ctx.lineWidth = 5; ctx.stroke();
        ctx.strokeStyle = '#bcfff0'; ctx.lineWidth = 2.4; ctx.stroke();
      }
      if (brickAge < brickLife) {
        // The split outline and combo count occupy the space the brick left.
        const split = reducedMotion ? 3 : 3 + brickAge * .016;
        const halfW = Math.max(8, brickW / 2 - 2), halfH = Math.max(5, brickH / 2 - 2);
        ctx.globalAlpha = reducedMotion ? 1 : Math.min(1, (1 - brickAge / brickLife) * 1.5);
        ctx.beginPath();
        ctx.moveTo(brickX - split, brickY - halfH);
        ctx.lineTo(brickX - halfW, brickY - halfH);
        ctx.lineTo(brickX - halfW, brickY + halfH);
        ctx.lineTo(brickX - split - 1, brickY + halfH);
        ctx.moveTo(brickX + split, brickY - halfH);
        ctx.lineTo(brickX + halfW, brickY - halfH);
        ctx.lineTo(brickX + halfW, brickY + halfH);
        ctx.lineTo(brickX + split + 1, brickY + halfH);
        ctx.strokeStyle = '#101720'; ctx.lineWidth = 5.3; ctx.stroke();
        ctx.strokeStyle = '#ffdd9e'; ctx.lineWidth = 2; ctx.stroke();
        if (comboLabel) {
          ctx.fillStyle = '#101720';
          ctx.fillRect(brickX - 16, brickY - 8, 32, 17);
          ctx.font = '900 14px system-ui, sans-serif';
          ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          ctx.fillStyle = '#ffedbd';
          ctx.fillText(comboLabel, brickX, brickY + 1);
        }
      }
      ctx.restore();
      return true;
    }
    return { reset, contact, brick, paint };
  }

  function paintBall(ctx, ball, opts) {
    const t = tokens();
    const reduced = !!(opts && opts.reducedMotion);
    const r = ball.r;
    const drawR = r * ((opts && opts.visualScale) || 1.38);
    const x = ball.x;
    const y = ball.y;
    const ghostly = ball.ghost > 0;
    const speed = Math.hypot(ball.vx || 0, ball.vy || 0) || 1;
    const ang = Math.atan2(ball.vy || 0, ball.vx || 0);
    const trail = ball.trail || [];
    if (!reduced) {
      for (let i = 0; i < trail.length; i += 1) {
        const step = trail[i];
        const a = (i + 1) / Math.max(1, trail.length);
        ctx.globalAlpha = (0.28 + a * 0.45) * (ghostly ? 0.5 : 1);
        ctx.save();
        ctx.translate(step.x, step.y);
        ctx.rotate(ang);
        const stretch = 1 + Math.min(speed / 3.5, 1.8);
        // Layered strokes retain a visible direction at phone size without
        // allocating and sampling a gradient for each trail point.
        ctx.fillStyle = ball.fire > 0 ? '#ff87483b' : '#db985335';
        ctx.beginPath();
        ctx.ellipse(0, 0, drawR * a * stretch, drawR * a * .76, 0, 0, 6.283);
        ctx.fill();
        ctx.fillStyle = ball.fire > 0 ? '#ffe2a273' : '#f9dba773';
        ctx.beginPath();
        ctx.ellipse(0, 0, drawR * a * stretch * .74, drawR * a * .31, 0, 0, 6.283);
        ctx.fill();
        ctx.restore();
      }
    }
    ctx.globalAlpha = ghostly ? 0.55 : 1;
    ctx.save();
    const sq = reduced ? 0 : Math.min(1, ball.squash || 0);
    if (sq > 0) {
      const k = 0.32 * sq;
      ctx.translate(x, y);
      ctx.rotate(ball.squashAng || 0);
      ctx.scale(1 - k, 1 + k);
      ctx.rotate(-(ball.squashAng || 0));
      ctx.translate(-x, -y);
    }
    if (opts?.trackReturn) {
      // Two side brackets follow the descending ball and remain readable
      // against the court when users disable motion trails.
      const outer = drawR + 5.4, inner = drawR + 2.8, notch = drawR * .51;
      ctx.beginPath();
      ctx.moveTo(x - inner, y - notch); ctx.lineTo(x - outer, y); ctx.lineTo(x - inner, y + notch);
      ctx.moveTo(x + inner, y - notch); ctx.lineTo(x + outer, y); ctx.lineTo(x + inner, y + notch);
      ctx.lineJoin = ctx.lineCap = 'round';
      ctx.strokeStyle = '#071624'; ctx.lineWidth = 4.3; ctx.stroke();
      ctx.strokeStyle = '#c7fff3'; ctx.lineWidth = 2; ctx.stroke();
    }
    ctx.fillStyle = 'rgba(8,8,10,.55)';
    ctx.beginPath();
    ctx.arc(x, y + 0.6, drawR + 0.7, 0, 6.283);
    ctx.fill();
    const atlas = opts?.capsuleArt;
    const bakedBall = courtArtReady(atlas) && atlas.naturalHeight === 128;
    const disc = bakedBall ? null : ballDisc(ball.fire > 0);
    if (bakedBall) {
      ctx.drawImage(atlas, ball.fire > 0 ? 64 : 0, 64, 64, 64,
        x - drawR, y - drawR, drawR * 2, drawR * 2);
    } else if (disc) {
      ctx.drawImage(disc, x - drawR, y - drawR, drawR * 2, drawR * 2);
    } else {
      const body = ctx.createRadialGradient(x - drawR * 0.38, y - drawR * 0.4, drawR * 0.08, x, y, drawR * 1.08);
      if (ball.fire > 0) {
        body.addColorStop(0, '#fffde0');
        body.addColorStop(0.35, '#ffd28a');
        body.addColorStop(1, '#7a2810');
      } else {
        body.addColorStop(0, '#fff1dc');
        body.addColorStop(0.42, '#e2b07a');
        body.addColorStop(1, '#2c140c');
      }
      ctx.fillStyle = body;
      ctx.beginPath();
      ctx.arc(x, y, drawR, 0, 6.283);
      ctx.fill();
    }
    // A dark outer edge and a light inner edge keep the ball readable on
    // bright bricks and on every dark court, including with the trail off.
    ctx.strokeStyle = '#071624';
    ctx.lineWidth = 2.8;
    ctx.beginPath();
    ctx.arc(x, y, drawR + .55, 0, 6.283);
    ctx.stroke();
    ctx.strokeStyle = ball.fire > 0 ? '#ffe1a4' : '#fff3d9';
    ctx.lineWidth = 1.75;
    ctx.beginPath();
    ctx.arc(x, y, drawR - .65, 0, 6.283);
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,.78)';
    ctx.beginPath();
    ctx.arc(x - drawR * 0.22, y - drawR * 0.42, drawR * 0.18, 0, 6.283);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.arc(x - drawR * 0.28, y - drawR * 0.06, drawR * 0.18, 0, 6.283);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x + drawR * 0.28, y - drawR * 0.06, drawR * 0.18, 0, 6.283);
    ctx.fill();
    const eyeOffX = Math.cos(ang) * drawR * 0.05;
    const eyeOffY = Math.sin(ang) * drawR * 0.05;
    ctx.fillStyle = t.inkDeep;
    ctx.beginPath();
    ctx.arc(x - drawR * 0.28 + eyeOffX, y - drawR * 0.06 + eyeOffY, drawR * 0.08, 0, 6.283);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x + drawR * 0.28 + eyeOffX, y - drawR * 0.06 + eyeOffY, drawR * 0.08, 0, 6.283);
    ctx.fill();
    ctx.restore();
    ctx.globalAlpha = 1;
    return { r: drawR, glaze: true };
  }

  const capsuleOffsets = Object.freeze({ WL: 0, PC: 64, AF: 128 });
  const decodedCourtArt = new WeakSet();

  function loadCapsuleArt(src) {
    if (typeof root.Image !== 'function') return null;
    const atlas = new root.Image();
    atlas.decoding = 'async';
    atlas.src = src;
    // Until the texture can be drawn, the live ball and power-up symbols
    // use their cached canvas and vector artwork.
    if (typeof atlas.decode === 'function') {
      atlas.decode().then(() => decodedCourtArt.add(atlas), () => {});
    }
    return atlas;
  }

  function courtArtReady(atlas) {
    return !!atlas?.complete && atlas.naturalWidth === 256
      && (atlas.naturalHeight === 128 || atlas.naturalHeight === 64)
      && (typeof atlas.decode !== 'function' || decodedCourtArt.has(atlas));
  }

  function paintCapsuleArt(ctx, atlas, cell, x, y, w, h) {
    if (!courtArtReady(atlas)) return false;
    ctx.drawImage(atlas, cell, 0, 64, 64, x, y, w, h);
    return true;
  }

  function paintCapsule(ctx, powerup, nowMs, opts) {
    const t = tokens();
    const reduced = !!(opts && opts.reducedMotion);
    const y = powerup.y + (reduced ? 0 : Math.sin(powerup.wob || 0) * 2);
    const x = powerup.x;
    const pulse = reduced ? 1 : 1 + Math.sin((nowMs || 0) * 0.008 + (powerup.wob || 0)) * 0.08;
    const haloR = (reduced ? 22 : 26) * pulse;
    const halo = ctx.createRadialGradient(x, y, 2, x, y, haloR);
    halo.addColorStop(0, powerup.col || t.slime);
    halo.addColorStop(0.45, 'rgba(0,0,0,0.0)');
    halo.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.globalAlpha = 0.55;
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(x, y, haloR, 0, 6.283);
    ctx.fill();
    ctx.globalAlpha = 1;
    if (!reduced) {
      for (let i = 0; i < 6; i += 1) {
        const ang = (nowMs || 0) * 0.0024 + i * 1.047;
        const sr = haloR * 0.72;
        ctx.fillStyle = 'rgba(255,255,255,.55)';
        ctx.fillRect(x + Math.cos(ang) * sr - 0.7, y + Math.sin(ang) * sr - 0.7, 1.4, 1.4);
      }
    }
    ctx.fillStyle = 'rgba(0,0,0,.38)';
    ctx.beginPath();
    ctx.ellipse(x, y + 17, 13, 3.4, 0, 0, 6.283);
    ctx.fill();
    const glass = ctx.createLinearGradient(x - 14, y - 16, x + 14, y + 16);
    glass.addColorStop(0, 'rgba(240,250,246,.34)');
    glass.addColorStop(0.32, powerup.bad ? 'rgba(90,22,28,.82)' : 'rgba(12,36,44,.5)');
    glass.addColorStop(1, powerup.bad ? 'rgba(36,8,12,.92)' : 'rgba(6,16,22,.9)');
    ctx.fillStyle = glass;
    roundRect(ctx, x - 13, y - 15, 26, 30, 11);
    ctx.fill();
    ctx.strokeStyle = 'rgba(230,244,240,.5)';
    ctx.lineWidth = 1.4;
    roundRect(ctx, x - 12.2, y - 14.2, 24.4, 28.4, 10);
    ctx.stroke();
    ctx.fillStyle = powerup.col || t.slime;
    ctx.globalAlpha = 0.82;
    roundRect(ctx, x - 11, y - 1, 22, 14, 8);
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.fillStyle = 'rgba(255,255,255,.38)';
    ctx.beginPath();
    ctx.ellipse(x, y - 1, 9, 2.2, 0, 0, 6.283);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,.7)';
    ctx.beginPath();
    ctx.arc(x - 5, y + 5, 1.5, 0, 6.283);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x + 3, y + 8, 1.1, 0, 6.283);
    ctx.fill();
    ctx.fillStyle = t.metal;
    roundRect(ctx, x - 8, y - 19, 16, 7, 2.4);
    ctx.fill();
    ctx.fillStyle = t.brass;
    ctx.fillRect(x - 7, y - 18, 14, 2);
    ctx.fillStyle = 'rgba(255,255,255,.45)';
    ctx.fillRect(x - 6, y - 17.6, 6, 1.2);
    ctx.save();
    ctx.translate(x, y + 4);
    if (!reduced) {
      ctx.rotate(Math.sin((nowMs || 0) * 0.003 + (powerup.wob || 0)) * 0.1);
    }
    const cell = capsuleOffsets[powerup.lab];
    if (cell === undefined || !paintCapsuleArt(ctx, opts?.capsuleArt, cell, -13, -13, 26, 26)) {
      ctx.font = 'bold 16px system-ui, "Apple Color Emoji", "Segoe UI Emoji"';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(powerup.e || '?', 0, 0);
    }
    ctx.restore();
    const label = (powerup.bad ? '! ' : '') + (powerup.lab || '');
    const labelWidth = Math.max(32, Math.min(76, label.length * 6.5 + 10));
    ctx.fillStyle = 'rgba(6,16,22,.94)';
    roundRect(ctx, x - labelWidth / 2, y + 16, labelWidth, 16, 5);
    ctx.fill();
    ctx.font = 'bold 10.5px "Segoe UI", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(6,16,22,.85)';
    ctx.strokeText(label, x, y + 25);
    ctx.fillStyle = t.inkText;
    ctx.fillText(label, x, y + 25);
    ctx.textBaseline = 'alphabetic';
    return { x: x, y: y, vial: true, sparkle: !reduced };
  }

  function worldAtmosphereColors(world) {
    const id = worldId(world);
    if (id === 'throne') {
      return { hi: '255,230,160', mid: '232,197,106', lo: '184,148,64', mote: '255,244,210', lamp: true };
    }
    if (id === 'candy') {
      return { hi: '255,214,232', mid: '216,120,168', lo: '120,40,90', mote: '255,220,240', lamp: true };
    }
    if (id === 'sewer' || id === 'toxic') {
      return { hi: '230,220,190', mid: '120,132,116', lo: '36,44,40', mote: '230,220,190', lamp: true };
    }
    return { hi: '220,244,255', mid: '94,200,224', lo: '184,212,200', mote: '232,244,239', lamp: true };
  }

  function paintAtmosphere(ctx, view) {
    const W = (view && view.W) || 390;
    const H = (view && view.H) || 844;
    const reduced = !!(view && view.reducedMotion);
    const t = tokens();
    const now = (view && view.nowMs) || 0;
    const air = worldAtmosphereColors(view && view.world);
    const flicker = reduced ? 1 : 0.9 + 0.1 * Math.sin(now * 0.003);
    ctx.save();
    const cone = ctx.createLinearGradient(W * 0.5, 0, W * 0.5, H * 0.78);
    cone.addColorStop(0, `rgba(${air.hi},${0.22 * flicker})`);
    cone.addColorStop(0.16, `rgba(${air.mid},${0.08 * flicker})`);
    cone.addColorStop(0.5, `rgba(${air.lo},${0.02 * flicker})`);
    cone.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = cone;
    ctx.beginPath();
    ctx.moveTo(W * 0.38, 0);
    ctx.lineTo(W * 0.62, 0);
    ctx.lineTo(W * 0.96, H * 0.82);
    ctx.lineTo(W * 0.04, H * 0.82);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = `rgba(${air.mid},.2)`;
    ctx.beginPath();
    ctx.ellipse(W * 0.5, 18, 34, 10, 0, 0, 6.283);
    ctx.fill();
    ctx.fillStyle = t.brass;
    ctx.globalAlpha = 0.92;
    ctx.beginPath();
    ctx.ellipse(W * 0.5, 12, 20, 5.5, 0, 0, 6.283);
    ctx.fill();
    ctx.fillStyle = t.brassDeep;
    ctx.fillRect(W * 0.5 - 1.2, 0, 2.4, 9);
    ctx.globalAlpha = 1;
    const moteCount = 14;
    for (let i = 0; i < moteCount; i += 1) {
      const drift = reduced ? 0 : (now * 0.012 + i * 17) % (H * 0.7);
      const mx = W * (0.18 + ((i * 37) % 64) / 100);
      const my = H * 0.08 + drift * 0.55;
      ctx.fillStyle = `rgba(${air.mote},${0.08 + (i % 4) * 0.04})`;
      ctx.beginPath();
      ctx.arc(mx, my, 0.8 + (i % 3) * 0.35, 0, 6.283);
      ctx.fill();
    }
    const haze = ctx.createRadialGradient(W * 0.5, H * 0.16, 8, W * 0.5, H * 0.38, Math.max(W, H) * 0.72);
    haze.addColorStop(0, `rgba(${air.lo},.08)`);
    haze.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = haze;
    ctx.fillRect(0, 0, W, H);
    const floor = ctx.createLinearGradient(0, H * 0.78, 0, H);
    floor.addColorStop(0, 'rgba(0,0,0,0)');
    floor.addColorStop(0.55, `rgba(${air.mid},.06)`);
    floor.addColorStop(1, `rgba(${air.lo},.12)`);
    ctx.fillStyle = floor;
    ctx.fillRect(0, H * 0.78, W, H * 0.22);
    ctx.restore();
    return { cone: true, flicker: flicker, motes: moteCount, tint: worldId(view && view.world), lamp: air.lamp };
  }

  function worldId(world) {
    return (world && world.id) || 'bathroom';
  }

  function worldStageSpec(world) {
    const id = worldId(world);
    const staged = world && world.stage;
    const tiles = {
      bathroom: 'square',
      sewer: 'bond',
      toxic: 'algae',
      candy: 'diamond',
      throne: 'slab'
    };
    return {
      id: id,
      tile: (staged && staged.tile) || tiles[id] || 'square',
      rail: (staged && staged.rail) || 'brass'
    };
  }

  function worldBasinColors(world) {
    const id = worldId(world);
    if (id === 'throne') {
      return {
        hi: 'rgba(232,197,106,.78)',
        mid: 'rgba(120,80,24,.9)',
        lo: 'rgba(40,28,10,.96)',
        crest: 'rgba(240,212,120,.55)'
      };
    }
    if (id === 'candy') {
      return {
        hi: 'rgba(216,120,168,.75)',
        mid: 'rgba(90,28,70,.9)',
        lo: 'rgba(28,8,22,.96)',
        crest: 'rgba(232,160,200,.5)'
      };
    }
    if (id === 'sewer' || id === 'toxic') {
      return {
        hi: 'rgba(78,96,84,.7)',
        mid: 'rgba(28,42,36,.9)',
        lo: 'rgba(10,14,12,.96)',
        crest: 'rgba(220,200,160,.34)'
      };
    }
    return {
      hi: 'rgba(184,212,200,.72)',
      mid: 'rgba(40,80,96,.88)',
      lo: 'rgba(10,28,36,.96)',
      crest: 'rgba(232,244,239,.42)'
    };
  }

  function worldBubbleColor(world) {
    const id = worldId(world);
    if (id === 'throne') {
      return 'rgba(232,197,106,.5)';
    }
    if (id === 'candy') {
      return 'rgba(216,120,168,.5)';
    }
    if (id === 'sewer' || id === 'toxic') {
      return 'rgba(134,216,106,.5)';
    }
    return 'rgba(94,200,224,.48)';
  }

  function worldDripColors(world) {
    const id = worldId(world);
    if (id === 'throne') {
      return ['rgba(232,197,106,.9)', 'rgba(168,120,28,.7)', 'rgba(90,64,16,.4)'];
    }
    if (id === 'candy') {
      return ['rgba(232,160,200,.9)', 'rgba(180,80,140,.7)', 'rgba(90,28,70,.4)'];
    }
    if (id === 'bathroom') {
      return ['rgba(184,212,200,.9)', 'rgba(94,200,224,.65)', 'rgba(40,90,110,.35)'];
    }
    return ['rgba(150,220,140,.95)', 'rgba(110,190,110,.7)', 'rgba(90,170,100,.35)'];
  }

  function tileFaceColors(tile) {
    if (tile === 'bond') {
      return {
        mortar: 'rgba(8,10,12,.74)',
        face: 'rgba(42,52,50,.42)',
        hi: 'rgba(150,158,148,.18)',
        edge: 'rgba(232,220,196,.24)'
      };
    }
    if (tile === 'algae') {
      return {
        mortar: 'rgba(8,12,10,.72)',
        face: 'rgba(36,58,32,.4)',
        hi: 'rgba(150,176,130,.18)',
        edge: 'rgba(214,220,190,.22)'
      };
    }
    if (tile === 'diamond') {
      return {
        mortar: 'rgba(18,8,14,.68)',
        face: 'rgba(78,32,58,.34)',
        hi: 'rgba(180,110,140,.18)',
        edge: 'rgba(240,200,214,.24)'
      };
    }
    if (tile === 'slab') {
      return {
        mortar: 'rgba(16,10,6,.7)',
        face: 'rgba(72,52,22,.38)',
        hi: 'rgba(196,160,90,.18)',
        edge: 'rgba(240,220,170,.26)'
      };
    }
    return {
      mortar: 'rgba(8,12,16,.7)',
      face: 'rgba(36,58,68,.36)',
      hi: 'rgba(160,176,176,.16)',
      edge: 'rgba(224,220,206,.24)'
    };
  }

  function paintTileGrid(ctx, spec, view) {
    const W = view.W;
    const startY = 46;
    const endY = view.endY || view.H * 0.56;
    const tile = spec.tile;
    const faces = tileFaceColors(tile);
    let tw = 40;
    let th = 40;
    if (tile === 'bond' || tile === 'algae') {
      tw = 62;
      th = 26;
    } else if (tile === 'diamond') {
      tw = 36;
      th = 36;
    } else if (tile === 'slab') {
      tw = 88;
      th = 64;
    }
    ctx.save();
    ctx.fillStyle = faces.mortar;
    ctx.fillRect(0, startY, W, Math.max(0, endY - startY));
    let drawn = 0;
    if (tile === 'diamond') {
      for (let y = startY; y < endY; y += th) {
        for (let x = -tw / 2; x < W + tw; x += tw) {
          const cx = x + tw / 2;
          const cy = y + th / 2;
          ctx.beginPath();
          ctx.moveTo(cx, y + 1.2);
          ctx.lineTo(x + tw - 1.2, cy);
          ctx.lineTo(cx, y + th - 1.2);
          ctx.lineTo(x + 1.2, cy);
          ctx.closePath();
          ctx.fillStyle = ((Math.floor(x / tw) + Math.floor(y / th)) % 3 === 0) ? faces.hi : faces.face;
          ctx.fill();
          ctx.strokeStyle = faces.edge;
          ctx.lineWidth = 0.9;
          ctx.stroke();
          drawn += 1;
        }
      }
    } else {
      const gap = 2.1;
      for (let row = 0, y = startY; y < endY; row += 1, y += th) {
        const ox = (tile === 'bond' || tile === 'algae') && row % 2 === 1 ? tw / 2 : 0;
        for (let x = -ox; x < W + tw; x += tw) {
          const fx = x + gap * 0.5;
          const fy = y + gap * 0.5;
          const fw = tw - gap;
          const fh = th - gap;
          ctx.fillStyle = ((row + Math.floor(x / tw)) % 3 === 0) ? faces.hi : faces.face;
          ctx.fillRect(fx, fy, fw, fh);
          ctx.fillStyle = faces.edge;
          ctx.fillRect(fx + 1.2, fy + 1, Math.max(2, fw - 2.4), 1.15);
          // Lower bevel shadow: each wall tile reads as a raised glazed slab.
          ctx.fillStyle = 'rgba(0,0,0,.24)';
          ctx.fillRect(fx + 1.2, fy + fh - 1.4, Math.max(2, fw - 2.4), 1.2);
          drawn += 1;
        }
      }
    }
    ctx.restore();
    return { tile: tile, count: drawn, tw: tw, th: th, filled: true };
  }

  function paintSewerPumpworks(ctx, W, y) {
    // Two recessed service cabinets stay outside the central rebound area.
    for (const side of [-1, 1]) {
      const x = side < 0 ? 27 : W - 27;
      ctx.save(); ctx.translate(x, y); ctx.scale(-side, 1);
      ctx.strokeStyle = '#0a1b20'; ctx.lineWidth = 10;
      ctx.beginPath(); ctx.moveTo(0, -29); ctx.lineTo(0, 61);
      ctx.quadraticCurveTo(0, 72, -12, 72); ctx.lineTo(-25, 72); ctx.stroke();
      ctx.strokeStyle = '#376769'; ctx.lineWidth = 3; ctx.stroke();
      ctx.strokeStyle = '#679899'; ctx.lineWidth = 1; ctx.stroke();
      const steel = ctx.createLinearGradient(-16, -16, 16, 41);
      steel.addColorStop(0, '#476c69'); steel.addColorStop(0.55, '#294749'); steel.addColorStop(1, '#183038');
      roundRect(ctx, -17, -17, 34, 55, 5); ctx.fillStyle = '#07141b'; ctx.fill();
      roundRect(ctx, -15, -15, 30, 51, 4); ctx.fillStyle = steel; ctx.fill();
      ctx.strokeStyle = '#627d76'; ctx.lineWidth = 1; ctx.stroke();
      ctx.fillStyle = '#122c30'; ctx.fillRect(-12, 18, 24, 11);
      ctx.fillStyle = '#6f9376'; ctx.fillRect(-8, 21, 7, 2);
      ctx.fillStyle = '#c49558'; ctx.fillRect(2, 21, 6, 2);
      ctx.fillStyle = '#172630'; ctx.beginPath(); ctx.arc(0, 1, 12, 0, 6.283); ctx.fill();
      ctx.strokeStyle = '#8c8065'; ctx.lineWidth = 2; ctx.stroke();
      ctx.strokeStyle = '#a6a17f'; ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.arc(0, 2, 7, Math.PI * 1.12, Math.PI * 1.9); ctx.stroke();
      ctx.strokeStyle = '#d09d66'; ctx.lineWidth = 1.8;
      ctx.beginPath(); ctx.moveTo(0, 2); ctx.lineTo(4, -4); ctx.stroke();
      ctx.fillStyle = '#0c1a1c';
      ctx.fillRect(-11, -14, 22, 4);
      ctx.fillStyle = '#e4d2b0';
      ctx.fillRect(-9, -13.2, 8, 1.6);
      ctx.restore();
    }
  }

  function paintStageFixtures(ctx, spec, view) {
    const t = tokens();
    const W = view.W;
    const H = view.H;
    const y = H * 0.4;
    ctx.save();
    if (spec.id === 'bathroom') {
      ctx.fillStyle = t.brass;
      roundRect(ctx, 14, y, 7, 78, 2);
      ctx.fill();
      roundRect(ctx, 52, y, 7, 78, 2);
      ctx.fill();
      ctx.fillStyle = t.metal || '#c4d0dc';
      ctx.fillRect(18, y + 10, 38, 3.2);
      const towel = ctx.createLinearGradient(20, y + 16, 52, y + 58);
      towel.addColorStop(0, t.porcelain);
      towel.addColorStop(0.5, t.porcelainDim);
      towel.addColorStop(1, '#8aa8b0');
      ctx.fillStyle = towel;
      roundRect(ctx, 20, y + 16, 32, 46, 4);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,.28)';
      ctx.fillRect(23, y + 20, 8, 38);
      ctx.fillStyle = t.brass;
      roundRect(ctx, W - 68, y + 36, 54, 8, 3);
      ctx.fill();
      ctx.fillStyle = t.porcelain;
      roundRect(ctx, W - 62, y + 28, 42, 14, 6);
      ctx.fill();
      ctx.strokeStyle = t.brass;
      ctx.lineWidth = 1.4;
      roundRect(ctx, W - 62, y + 28, 42, 14, 6);
      ctx.stroke();
    } else if (spec.id === 'sewer') {
      paintSewerPumpworks(ctx, W, y + 30);
    } else if (spec.id === 'toxic') {
      const rim = '#86d86a';
      ctx.strokeStyle = rim;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(28, y + 36, 16, 0, 6.283);
      ctx.stroke();
      ctx.strokeStyle = t.metal || '#c4d0dc';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(14, y + 36);
      ctx.lineTo(42, y + 36);
      ctx.moveTo(28, y + 20);
      ctx.lineTo(28, y + 52);
      ctx.stroke();
      ctx.fillStyle = t.metal || '#c4d0dc';
      ctx.beginPath();
      ctx.arc(28, y + 36, 5, 0, 6.283);
      ctx.fill();
      const riser = ctx.createLinearGradient(W - 22, y + 8, W - 14, y + 78);
      riser.addColorStop(0, t.metal);
      riser.addColorStop(0.5, rim);
      riser.addColorStop(1, t.metalDeep || '#4a5a68');
      ctx.fillStyle = riser;
      ctx.fillRect(W - 22, y + 8, 8, 70);
    } else if (spec.id === 'candy') {
      ctx.fillStyle = t.rose;
      ctx.beginPath();
      ctx.arc(26, y + 22, 14, 0, 6.283);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,.28)';
      ctx.fillRect(16, y + 20, 20, 3);
      ctx.fillStyle = t.candy || t.rose;
      ctx.fillRect(24, y + 34, 4, 40);
      ctx.beginPath();
      ctx.arc(W - 28, y + 50, 12, 0, 6.283);
      ctx.fill();
      ctx.fillStyle = t.brass;
      ctx.fillRect(W - 30, y + 60, 4, 18);
    } else {
      ctx.fillStyle = 'rgba(232,197,106,.22)';
      ctx.beginPath();
      ctx.arc(22, y + 26, 18, 0, 6.283);
      ctx.fill();
      ctx.fillStyle = t.gold;
      ctx.beginPath();
      ctx.moveTo(22, y + 8);
      ctx.lineTo(38, y + 26);
      ctx.lineTo(28, y + 26);
      ctx.lineTo(28, y + 40);
      ctx.lineTo(16, y + 40);
      ctx.lineTo(16, y + 26);
      ctx.lineTo(6, y + 26);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = t.brass;
      ctx.fillRect(14, y + 40, 16, 4);
    }
    ctx.restore();
    return spec.id;
  }

  // The world stage (tile wall, wainscot, rail, fixtures, basin) does not change frame to frame,
  // so render it once per world/size/scale into an offscreen canvas and blit it.
  const stageCache = { key: '', canvas: null, result: null };
  function paintWorldStageCached(ctx, world, view) {
    const doc = root && root.document;
    if (!doc || !ctx || typeof ctx.drawImage !== 'function' || typeof ctx.getTransform !== 'function') {
      return paintWorldStage(ctx, world, view);
    }
    const W = (view && view.W) || 390;
    const H = (view && view.H) || 844;
    const m = ctx.getTransform();
    const scale = Math.max(1, Math.abs(m.a) || 1);
    const fixtures = !view || view.fixtures !== false;
    const key = [worldId(world), W, H, scale, fixtures ? 1 : 0].join('|');
    if (stageCache.key !== key) {
      const off = stageCache.canvas || doc.createElement('canvas');
      off.width = Math.ceil(W * scale);
      off.height = Math.ceil(H * scale);
      const octx = off.getContext('2d');
      octx.setTransform(scale, 0, 0, scale, 0, 0);
      octx.clearRect(0, 0, W, H);
      stageCache.result = paintWorldStage(octx, world, view);
      stageCache.canvas = off;
      stageCache.key = key;
    }
    ctx.drawImage(stageCache.canvas, 0, 0, W, H);
    return stageCache.result;
  }

  function paintWorldStage(ctx, world, view) {
    const W = (view && view.W) || 390;
    const H = (view && view.H) || 844;
    const spec = worldStageSpec(world);
    const t = tokens();
    const railY = H * 0.56;
    ctx.save();
    const grid = paintTileGrid(ctx, spec, { W: W, H: H, endY: railY });
    const wainscot = ctx.createLinearGradient(0, railY, 0, H * 0.86);
    if (spec.id === 'throne') {
      wainscot.addColorStop(0, 'rgba(120,84,28,.55)');
      wainscot.addColorStop(1, 'rgba(40,28,10,.62)');
    } else if (spec.id === 'candy') {
      wainscot.addColorStop(0, 'rgba(90,28,70,.5)');
      wainscot.addColorStop(1, 'rgba(28,8,22,.6)');
    } else if (spec.id === 'sewer' || spec.id === 'toxic') {
      wainscot.addColorStop(0, 'rgba(32,36,34,.55)');
      wainscot.addColorStop(1, 'rgba(10,12,12,.64)');
    } else {
      wainscot.addColorStop(0, 'rgba(40,80,92,.5)');
      wainscot.addColorStop(1, 'rgba(10,28,36,.6)');
    }
    ctx.fillStyle = wainscot;
    ctx.fillRect(0, railY, W, H * 0.3);
    ctx.fillStyle = 'rgba(255,255,255,.05)';
    ctx.fillRect(0, railY + 10, W, 18);
    const rail = spec.rail === 'gold' || spec.rail === 'brass'
      ? t.brass
      : (spec.rail === 'rose' ? t.rose : (spec.rail === 'hazard' ? '#e4bc48' : t.slime));
    ctx.fillStyle = 'rgba(0,0,0,.4)';
    ctx.fillRect(0, railY + 7, W, 3);
    ctx.fillStyle = rail;
    ctx.fillRect(0, railY, W, 7);
    ctx.fillStyle = 'rgba(255,255,255,.38)';
    ctx.fillRect(0, railY, W, 1.2);
    ctx.fillStyle = 'rgba(0,0,0,.38)';
    ctx.fillRect(0, railY + 5.2, W, 1.8);
    // The rail ledge casts a soft shadow down the wainscot, and the wall just
    // above it darkens toward the corner: the wall and floor stop reading as
    // one flat plane. Painted once per cached stage.
    const ledge = ctx.createLinearGradient(0, railY + 10, 0, railY + 38);
    ledge.addColorStop(0, 'rgba(0,0,0,.34)');
    ledge.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = ledge;
    ctx.fillRect(0, railY + 10, W, 28);
    const corner = ctx.createLinearGradient(0, railY - 26, 0, railY);
    corner.addColorStop(0, 'rgba(0,0,0,0)');
    corner.addColorStop(1, 'rgba(0,0,0,.22)');
    ctx.fillStyle = corner;
    ctx.fillRect(0, railY - 26, W, 26);
    if (!view || view.fixtures !== false) {
      paintStageFixtures(ctx, spec, { W: W, H: H });
    }
    ctx.fillStyle = t.brass;
    ctx.beginPath();
    ctx.ellipse(W * 0.5, H - 11, 22, 5, 0, 0, 6.283);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,244,210,.35)';
    ctx.beginPath();
    ctx.ellipse(W * 0.5, H - 12, 10, 2, 0, 0, 6.283);
    ctx.fill();
    ctx.fillStyle = t.inkDeep;
    ctx.beginPath();
    ctx.ellipse(W * 0.5, H - 11, 11, 2.4, 0, 0, 6.283);
    ctx.fill();
    // Cabinet cheeks stay inside the ball's minimum radius so the disc clears the brass.
    ctx.fillStyle = '#050608';
    ctx.fillRect(0, 0, 5, H);
    ctx.fillRect(W - 5, 0, 5, H);
    ctx.fillStyle = t.brass || '#e8c56a';
    ctx.fillRect(1, 0, 1.6, H);
    ctx.fillRect(W - 2.6, 0, 1.6, H);
    ctx.fillStyle = 'rgba(255,244,220,.7)';
    ctx.fillRect(3.2, 0, 1, H);
    ctx.fillRect(W - 4.6, 0, 1, H);
    ctx.fillStyle = '#000';
    ctx.fillRect(4.2, 0, 0.8, H);
    ctx.fillRect(W - 5, 0, 0.8, H);
    ctx.restore();
    return {
      id: spec.id,
      tile: spec.tile,
      rail: spec.rail,
      tiles: grid.count,
      wainscot: true,
      basin: true,
      filled: !!grid.filled
    };
  }

  function paintPipe(ctx, spec) {
    const t = tokens();
    const x = spec.x;
    const y = spec.y;
    const w = spec.w;
    const h = spec.h;
    const colors = spec.colors || [t.inkDeep, t.slimeDeep, t.inkMid || t.inkDeep];
    if (spec.vertical) {
      const pg = ctx.createLinearGradient(x, 0, x + h, 0);
      pg.addColorStop(0, colors[0]);
      pg.addColorStop(0.35, colors[1]);
      pg.addColorStop(1, colors[0]);
      ctx.fillStyle = pg;
      roundRect(ctx, x, y, h, w, h / 2);
      ctx.fill();
      ctx.fillStyle = t.porcelainDim || 'rgba(184,212,200,.55)';
      ctx.fillRect(x - 2, y + 4, h + 4, 3);
      ctx.fillStyle = 'rgba(255,255,255,.16)';
      ctx.fillRect(x + h * 0.32, y + 6, 1.6, w - 12);
    } else {
      const pg = ctx.createLinearGradient(0, y, 0, y + h);
      pg.addColorStop(0, colors[0]);
      pg.addColorStop(0.35, colors[1]);
      pg.addColorStop(1, colors[0]);
      ctx.fillStyle = pg;
      roundRect(ctx, x, y, w, h, h / 2);
      ctx.fill();
      ctx.fillStyle = t.brassDeep;
      ctx.fillRect(x + 4, y - 2, 4, h + 4);
      ctx.fillStyle = 'rgba(255,255,255,.16)';
      ctx.fillRect(x + 6, y + h * 0.3, w - 12, 1.6);
    }
  }

  function paintShard(ctx, shard) {
    ctx.save();
    ctx.globalAlpha = shard.alpha !== undefined && shard.alpha !== null ? shard.alpha : 1;
    ctx.translate(shard.x, shard.y);
    ctx.rotate(shard.rot || 0);
    const g = ctx.createLinearGradient(0, -shard.h / 2, 0, shard.h / 2);
    g.addColorStop(0, shard.c1 || tokens().slime);
    g.addColorStop(1, shard.c2 || tokens().slimeDeep);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(-shard.w / 2, shard.h / 3);
    ctx.lineTo(0, -shard.h / 2);
    ctx.lineTo(shard.w / 2, shard.h / 2);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,.35)';
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    ctx.moveTo(-shard.w / 4, 0);
    ctx.lineTo(0, -shard.h / 2);
    ctx.stroke();
    ctx.restore();
    return { faceted: true };
  }

  function paintBoss(ctx, boss) {
    const t = tokens();
    const x = boss.x - boss.w / 2;
    const y = boss.y;
    ctx.save();
    const halo = ctx.createRadialGradient(boss.x, y + boss.h * 0.4, 6, boss.x, y + boss.h * 0.4, boss.w * 0.7);
    halo.addColorStop(0, 'rgba(232,197,106,.24)');
    halo.addColorStop(1, 'rgba(232,197,106,0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.ellipse(boss.x, y + boss.h * 0.45, boss.w * 0.62, boss.h * 0.95, 0, 0, 6.283);
    ctx.fill();
    ctx.fillStyle = 'rgba(0,0,0,.45)';
    roundRect(ctx, x + 5, y + 7, boss.w, boss.h, 12);
    ctx.fill();
    const g = ctx.createLinearGradient(x, y, x, y + boss.h);
    g.addColorStop(0, '#f0d478');
    g.addColorStop(0.28, t.brass);
    g.addColorStop(0.7, '#5a3a14');
    g.addColorStop(1, t.inkDeep);
    ctx.fillStyle = g;
    roundRect(ctx, x, y, boss.w, boss.h, 12);
    ctx.fill();
    ctx.fillStyle = 'rgba(8,14,18,.55)';
    roundRect(ctx, x + 8, y + 14, boss.w - 16, Math.max(10, boss.h - 22), 8);
    ctx.fill();
    ctx.strokeStyle = t.gold;
    ctx.lineWidth = 2.2;
    roundRect(ctx, x + 3, y + 3, boss.w - 6, boss.h - 6, 10);
    ctx.stroke();
    ctx.fillStyle = t.brass;
    [[x + 10, y + 10], [x + boss.w - 10, y + 10], [x + 10, y + boss.h - 10], [x + boss.w - 10, y + boss.h - 10]].forEach((pt) => {
      ctx.beginPath();
      ctx.arc(pt[0], pt[1], 2.2, 0, 6.283);
      ctx.fill();
    });
    ctx.fillStyle = t.gold;
    ctx.beginPath();
    ctx.moveTo(boss.x - 22, y + 2);
    ctx.lineTo(boss.x - 14, y - 10);
    ctx.lineTo(boss.x - 6, y + 2);
    ctx.lineTo(boss.x, y - 12);
    ctx.lineTo(boss.x + 6, y + 2);
    ctx.lineTo(boss.x + 14, y - 10);
    ctx.lineTo(boss.x + 22, y + 2);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = t.coral;
    ctx.beginPath();
    ctx.arc(boss.x, y - 12, 2.4, 0, 6.283);
    ctx.fill();
    ctx.font = 'bold 15px "Segoe UI", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = t.gold;
    ctx.fillText('SEWER KING', boss.x, y + boss.h * 0.58);
    const barW = boss.w - 20;
    const barX = x + 10;
    const barY = y - 16;
    ctx.fillStyle = 'rgba(0,0,0,.6)';
    roundRect(ctx, barX, barY, barW, 7, 3.5);
    ctx.fill();
    const pct = Math.max(0, boss.hp / boss.maxHp);
    ctx.fillStyle = t.coral;
    roundRect(ctx, barX, barY, barW * pct, 7, 3.5);
    ctx.fill();
    ctx.strokeStyle = t.brass;
    ctx.lineWidth = 1;
    roundRect(ctx, barX, barY, barW, 7, 3.5);
    ctx.stroke();
    ctx.restore();
    return { pct: pct, crown: true };
  }

  root.TurdanoidSprites = {
    paintBrickBevel,
    paintTitleWall,
    paintTitleWallCached,
    paintHpPips,
    paintPaddle,
    createCourtCues,
    paintReturnRail,
    paintBall,
    loadCapsuleArt,
    paintCapsuleArt,
    paintCapsule,
    paintPipe,
    paintShard,
    paintBoss,
    paintAtmosphere,
    paintWorldStage,
    paintWorldStageCached,
    paintSewerPumpworks,
    worldStageSpec,
    worldBasinColors,
    worldBubbleColor,
    worldDripColors,
    worldAtmosphereColors,
    tileFaceColors,
    roundRect
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
