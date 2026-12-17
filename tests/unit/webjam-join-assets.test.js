// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { resolve, dirname } from 'node:path';

const root = fileURLToPath(new URL('../../join/', import.meta.url));
const provenance = JSON.parse(readFileSync(resolve(root, 'PROVENANCE.json')));
const read = (name) => readFileSync(resolve(root, name), 'utf8');

describe('pinned WebJam browser assets', () => {
    it('ships the licensed, hash-bound runtime without development files or dependencies', () => {
        expect(provenance.repository).toBe('https://github.com/rupret007/webjam');
        expect(provenance.commit).toBe('da7e04580d31bd0fa1039e7e1cbf4c940336edea');
        expect(Object.keys(provenance.modifications).sort()).toEqual(['app.js', 'audio.js', 'index.html', 'session.js', 'style.css']);
        expect(provenance.files['session.js'].upstreamSha256).toBe('862e96a9f421c2ca9f9062564e6ff67e33a2cf8dd49d3c19aa685ce85f651972');
        const relaySource = '8a04b3e1758b77b9986d61804f66873861037537';
        expect(provenance.files['policy.js']).toMatchObject({
            sourceCommit: relaySource,
            upstreamSha256: '3e89bf3cee36d7dccf5c8bb4716093661a3f35f8ddace58dbcef14a12c196658'
        });
        expect(provenance.backports).toEqual({
            'app.js': [
                { commit: 'dcde2c2451192cdb0ac8e13375fe4b61ff251972', source: 'web/join/app.js' },
                { commit: '4a0d8e0b752ab8eb417b70b8dd885cdeef8d5a40', source: 'web/join/app.js' }
            ],
            'session.js': [{
                commit: relaySource, source: 'web/join/session.js',
                upstreamSha256: '1855ed9acb576cad13230f1a422578c848af35173887a9c797209689d2d3d044'
            }]
        });
        expect(provenance.files['prejoin.js'].sourceCommit).toBe('8a04b3e1758b77b9986d61804f66873861037537');
        expect(provenance.license).toBe('MIT');
        expect(read('LICENSE')).toContain('Copyright (c) 2024 WebJam Contributors');
        expect(readdirSync(root).sort()).toEqual([...Object.keys(provenance.files), 'PROVENANCE.json'].sort());
        for (const [name, record] of Object.entries(provenance.files)) {
            const hash = createHash('sha256').update(readFileSync(resolve(root, name))).digest('hex');
            expect(hash, name).toBe(record.shippedSha256);
            if (name === 'app.js') {
                expect(record.upstreamSha256).toBe('bc58f36801524baa4928242f025e8fea0432d57c5c52b32b1879fb88c4da12f9');
                expect(hash).not.toBe(record.upstreamSha256);
            } else if (name in provenance.modifications) {
                expect(hash, name).not.toBe(record.upstreamSha256);
            } else {
                expect(hash, name).toBe(record.upstreamSha256);
            }
        }
    });

    it('keeps the Chess client on the same reviewed ICE gathering and offer policy', () => {
        const chess = '../hangout-worker/web-join-chess/';
        const overlay = JSON.parse(read(chess + 'PROVENANCE.json'));
        const session = read(chess + 'session.js');
        expect(overlay.backports['session.js']).toEqual(provenance.backports['session.js']);
        expect(createHash('sha256').update(session).digest('hex')).toBe(overlay.files['session.js'].sha256);
        const page = read(chess + 'index.html');
        expect(createHash('sha256').update(page).digest('hex')).toBe(overlay.files['index.html'].sha256);
        expect(page.replace(/^.*id="game-offer".*\n/m, '')).toBe(read('index.html'));
        for (const name of ['musicState', '_applyMusic', '_holdMusic', 'setMusicMuted', '_signals']) {
            const method = body => body.split('  ' + name + '(')[1]?.split('\n  }')[0];
            expect(method(read('session.js'))).toBeTruthy();
            expect(method(session)).toBe(method(read('session.js')));
        }
        const gatherer = read('session.js').match(/export async function gatherAnswerSDP[\s\S]+?\n}/)[0];
        expect(session).toContain(gatherer);
        expect(session).toContain('await gatherAnswerSDP(pc, signal, { allowReviewedAllocations: offerHasReviewedAllocation(remoteSDP) })');
    });

    it('resolves the entire static module and stylesheet graph within the packaged client', () => {
        const html = read('index.html');
        const assets = [...html.matchAll(/<(?:script|link)\b[^>]*(?:src|href)="([^"]+)"/g)].map(match => match[1]);
        expect(assets.sort()).toEqual(['app.js', 'style.css']);
        for (const name of Object.keys(provenance.files).filter(name => name.endsWith('.js'))) {
            for (const match of read(name).matchAll(/\bimport\s[^;]*?\bfrom\s+["']([^"']+)["']/g)) {
                expect(match[1], name).toMatch(/^\.\/[a-z-]+\.js$/);
                const target = resolve(dirname(resolve(root, name)), match[1]);
                expect(target.startsWith(root), name).toBe(true);
                expect(existsSync(target), `${name}: ${match[1]}`).toBe(true);
            }
        }
    });

    it('keeps the page unindexed and free of analytics, inline code and third-party scripts', () => {
        const html = read('index.html');
        expect(html).toContain('content="noindex, nofollow, noarchive, nosnippet"');
        expect(html).toContain("default-src 'none'; script-src 'self'; style-src 'self'");
        expect(html).not.toMatch(/goatcounter|google-analytics|<script(?![^>]*\bsrc=)/i);
        expect(read('_headers')).toContain('Permissions-Policy: camera=(), geolocation=(), microphone=(self)');
        expect(read('config.js')).toContain('https://webjam-turn-credentials.jeffstory007.workers.dev');
    });
});
