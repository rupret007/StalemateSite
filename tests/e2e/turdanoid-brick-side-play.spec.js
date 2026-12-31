const { test, expect } = require('./fixtures');

// The outside lane can serve the Rad Dad checkout alongside Stalemate.
const sites = [['Stalemate', {}]];
if (process.env.TURDANOID_RAD_DAD_PORT) {
    sites.push(['Rad Dad', { baseURL: 'http://127.0.0.1:' + process.env.TURDANOID_RAD_DAD_PORT }]);
}

for (const [site, options] of sites) {
    test.describe(site + ' brick contacts', () => {
        test.use({ ...options, viewport: { width: 390, height: 844 } });

        for (const [face, direction] of [['left', 1], ['right', -1]]) {
            test('hitting the ' + face + ' face reverses only horizontal travel', async ({ page }) => {
                await page.addInitScript(() => { window.requestAnimationFrame = () => 0; });
                await page.goto('/play/TurdAnoid.html');
                await expect(page.locator('#btnStart')).toBeEnabled();
                const strike = await page.evaluate(direction => {
                    const game = window.__turdanoid;
                    game.quitToMenu();
                    game.qaJumpLevel(1);
                    const row = game.bricks.filter(brick => brick.y === game.bricks[0].y);
                    const target = row[2];
                    const neighbor = row[2 - direction];
                    const neighborHP = neighbor.hp;
                    const radius = game.balls[0].r;
                    const touchX = direction > 0 ? target.x - radius : target.x + target.w + radius;
                    const startY = target.y + target.h / 2;
                    const ball = { x: touchX - direction, y: startY, r: radius,
                        vx: 6 * direction, vy: -2, speed: Math.hypot(6, 2), stuck: false, trail: [] };
                    game.balls = [ball];
                    const position = () => ({ x: ball.x, y: ball.y, vx: ball.vx, vy: ball.vy });
                    const frame = 1000 / 60;
                    game.step(frame);
                    const after = position();
                    // A broken brick can freeze physics for several frames.
                    for (let i = 0; i < 12 && ball.y === after.y; i++) game.step(frame);
                    return { touchX, startY, after, next: position(), targetBroken: !game.bricks.includes(target),
                        neighborUntouched: game.bricks.includes(neighbor) && neighbor.hp === neighborHP };
                }, direction);
                const vx = -6 * direction;
                expect(strike.after).toEqual({ x: strike.touchX, y: strike.startY - 2, vx, vy: -2 });
                expect(strike.next).toEqual({ x: strike.touchX + vx, y: strike.startY - 4, vx, vy: -2 });
                expect(strike.targetBroken).toBe(true);
                expect(strike.neighborUntouched).toBe(true);
            });
        }
    });
}
