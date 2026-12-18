// @vitest-environment node
import { expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import { checkHosting } from '../../scripts/check-hosting.mjs';

const root = new URL('../../', import.meta.url);
const home = await readFile(new URL('index.html', root), 'utf8');
const recovery = await readFile(new URL('404.html', root), 'utf8');

function fixture(change) {
    return async (url, options) => {
        const path = url.pathname;
        const missing = path.endsWith('/check') || path.endsWith('hosting-check.txt');
        const status = missing ? 404 : 200;
        const body = missing || path.endsWith('404.html') ? recovery : home;
        return change?.(url, options) ?? new Response(options.method === 'HEAD' ? null : body, { status });
    };
}

it.each(['band', 'pages'])('checks the public root and harmless controls with both methods on %s', async target => {
    const calls = [];
    const rows = await checkHosting(target, fixture((url, options) => {
        calls.push([url.href, options.method, options.redirect, options.credentials]);
    }));
    const base = target === 'band' ? 'https://stalemate.band/' : 'https://rupret007.github.io/StalemateSite/';
    expect(rows).toHaveLength(8);
    expect(rows.every(row => row.ok)).toBe(true);
    for (const method of ['GET', 'HEAD']) {
        for (const path of ['', '404.html', 'docs/hosting-check.txt']) {
            expect(calls).toContainEqual([base + path, method, 'manual', 'omit']);
        }
    }
});

it('rejects a soft 404, unfiltered fixture, generic page, redirect and unavailable host without logging bodies', async () => {
    const rows = await checkHosting('band', fixture((url, { method }) => {
        if (url.pathname === '/') throw new Error('private-value');
        if (url.pathname.endsWith('404.html')) return Response.redirect('https://example.org/private-value');
        if (url.pathname.endsWith('/check') && method === 'GET') return new Response('private-value', { status: 404 });
        return new Response('private-value');
    }));
    expect(rows.every(row => !row.ok)).toBe(true);
    expect(JSON.stringify(rows)).not.toContain('private-value');
    await expect(checkHosting('https://example.org/', fixture())).rejects.toThrow('Expected band or pages');
});
