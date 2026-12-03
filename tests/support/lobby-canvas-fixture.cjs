// The shared paint renderer can mount independently of the retired lobby tile.
const canvas = `<div class="act-paint" data-act-paint hidden>
    <canvas data-act-canvas width="600" height="360" aria-label="Shared paint canvas"></canvas>
    <div class="act-tools">
        <span class="swatches" data-act-swatches></span>
        <button class="btn btn--small op-only" type="button" data-act-clear>Clear canvas</button>
    </div>
</div>`;

function mountCanvasInHtml(html) {
    return html.replace(/(\s*<\/div>\s*<\/details>\s*<p class="small" data-act-relay-status)/, `${canvas}$1`);
}

async function mountLobbyCanvas(page) {
    await page.addInitScript(markup => {
        document.addEventListener('DOMContentLoaded', () => {
            document.querySelector('[data-act-stage]')?.insertAdjacentHTML('beforeend', markup);
        }, { once: true });
    }, canvas);
}

async function mountLobbyCanvasNow(page) {
    await page.locator('[data-act-stage]').evaluate((stage, markup) => {
        stage.insertAdjacentHTML('beforeend', markup);
    }, canvas);
}

module.exports = { mountCanvasInHtml, mountLobbyCanvas, mountLobbyCanvasNow };
