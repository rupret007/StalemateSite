// Run with node scripts/render-arcade-previews.cjs after editing the hub art.
// Both brands use the same nine covers. Keep their order in sync with arcade-hub.css.
const { chromium } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

async function render() {
    const root = path.join(__dirname, '..', 'play');
    const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
    const cards = Array.from(html.matchAll(/<a href="([^"]+)[.]html" class="game-card"[^>]*>([\s\S]*?)<\/a>/g));
    assert.deepEqual(cards.map(card => card[1]), [
        'TurdAnoid', 'turdtris', 'turdjack', 'crapeights', 'turdrummy',
        'turdspades', 'turdomania', 'chess', 'turdrush'
    ]);
    const images = cards.map(([, game, inner]) => {
        if (game === 'turdrush') return fs.readFileSync(path.join(root, 'assets', 'turdrush-cover.svg'), 'utf8');
        return inner.match(/<svg [\s\S]*?<\/svg>/)[0].replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" ');
    });
    const browser = await chromium.launch();
    try {
        const page = await browser.newPage();
        const data = await page.evaluate(async sources => {
            const sheet = document.createElement('canvas');
            sheet.width = 480;
            sheet.height = 225 * sources.length;
            const ctx = sheet.getContext('2d');
            for (const [i, text] of sources.entries()) {
                const img = new Image();
                const sized = text.replace('<svg ', '<svg width="480" height="225" ');
                img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(sized);
                await img.decode();
                ctx.drawImage(img, 0, i * 225, 480, 225);
            }
            return sheet.toDataURL('image/webp', 0.92);
        }, images);
        assert.match(data, /^data:image\/webp;base64,/);
        const bytes = Buffer.from(data.split(',')[1], 'base64');
        fs.writeFileSync(path.join(__dirname, 'arcade-previews.webp'), bytes);
        fs.writeFileSync(path.join(root, 'assets', 'arcade-previews.webp'), bytes);
        console.log('Refresh the preview hash in both hub stylesheets and the CSS version in play/index.html.');
        console.log(require('node:crypto').createHash('sha256').update(bytes).digest('hex').slice(0, 16));
    } finally {
        await browser.close();
    }
}

render().catch(error => { console.error(error); process.exitCode = 1; });
