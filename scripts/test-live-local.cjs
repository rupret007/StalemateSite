'use strict';
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { once } = require('node:events');

const root = path.resolve(__dirname, '..');
const port = process.env.STALEMATE_TEST_PORT || '0';
async function main() {
    const build = spawnSync(process.execPath, ['scripts/package-pages.cjs'], { cwd: root, stdio: 'inherit' });
    if (build.status !== 0) throw Error('Could not package the site for local live verification.');
    const server = spawn(process.execPath, ['scripts/serve-test.cjs'], { cwd: root,
        env: { ...process.env, STALEMATE_TEST_PORT: port, STALEMATE_SERVE_PAGES_ARTIFACT: '1' }, stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
    try {
        const deadline = Date.now() + 10000;
        // A successful HTTP response alone may belong to another CI job.
        const bound = await new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(Error('Local server did not bind.')), 10000);
            server.once('error', error => { clearTimeout(timer); reject(error); });
            server.once('exit', () => { clearTimeout(timer); reject(Error('Local server exited before binding.')); });
            server.once('message', message => { clearTimeout(timer); resolve(message.port); });
        });
        if (!Number.isInteger(bound) || bound < 1024 || bound > 65535 ||
            (port !== '0' && bound !== Number(port))) throw Error('Unexpected local server address.');
        const origin = `http://127.0.0.1:${bound}`;
        while (true) {
            if (server.exitCode !== null || server.signalCode !== null) throw Error('Local live-check server exited early.');
            try { if ((await fetch(origin, { signal: AbortSignal.timeout(500) })).ok) break; } catch { /* startup */ }
            if (Date.now() >= deadline) throw Error('Local live-check server did not start.');
            await new Promise(resolve => setTimeout(resolve, 100));
        }
        for (const prefix of ['/', '/StalemateSite/']) {
            const child = spawn(process.execPath, ['scripts/verify-live.cjs'], { cwd: root, stdio: 'inherit', env: {
                ...process.env, STALEMATE_ALLOW_LOCAL_LIVE: '1', STALEMATE_LIVE_BASE: origin + prefix,
                STALEMATE_LIVE_OUT: path.join(root, 'test-results', 'live', prefix === '/' ? 'local-root' : 'local-project')
            } });
            const [code] = await once(child, 'exit');
            if (code !== 0) throw Error(`Live verifier failed at local ${prefix}`);
        }
    } finally { server.kill('SIGTERM'); }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
