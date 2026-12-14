import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { rolldown } from 'rolldown';
import { Miniflare, convertV4MiniflareOptions } from '../durable-records/node_modules/miniflare/dist/src/index.js';

export async function openDemoFixture(app, withGameNight = false, { rehearsal } = {}) {
    const manifest = await readFile(join(app, 'hangout-worker/wrangler.demo.toml'), 'utf8');
    const variables = manifest.split(/^\[vars\]\s*$/m)[1]?.split(/^\[/m)[0] ?? '';
    const bindings = Object.fromEntries([...variables.matchAll(/^(HANGOUT_\w+)\s*=\s*"([^"\n]*)"\s*$/gm)]
        .map(([, name, value]) => [name, value]));
    assert.equal(bindings.HANGOUT_OPEN_GUEST_DEMO, '1');
    assert.equal(bindings.HANGOUT_ARCADE_MEDIA, '1', 'the standalone demo enables room voice');
    assert.equal(bindings.HANGOUT_TURN_ENABLED, '0');
    assert.notEqual(bindings.HANGOUT_ARCADE_TURN, '1');
    if (withGameNight) {
        const beta = await readFile(join(app, 'hangout-worker/wrangler.beta.toml'), 'utf8');
        const gameFlags = [...beta.matchAll(/^(HANGOUT_ARCADE_\w+) = "1"$/gm)];
        assert.equal(gameFlags.length, 9, 'all nine native game flags are configured');
        for (const [, gameFlag] of gameFlags) bindings[gameFlag] = '1';
        bindings.HANGOUT_OPEN_GAME_NIGHT = '1';
    }
    if (rehearsal) {
        Object.assign(bindings, {
            HANGOUT_OPEN_DEMO_STAFF: '1', HANGOUT_ACCESS_TEAM: rehearsal.team,
            HANGOUT_ACCESS_AUD: rehearsal.audience, HANGOUT_OWNER_EMAIL: rehearsal.owner,
            HANGOUT_BAND_EMAILS: rehearsal.member, HANGOUT_REHEARSAL_PUBLIC_KEY: rehearsal.hostKey
        });
    }
    const profile = await rolldown({ input: join(app, 'hangout-worker/src/beta-entry.mjs'), platform: 'neutral', external: ['node:crypto'] });
    let workerCode;
    try {
        workerCode = (await profile.generate({ format: 'esm', codeSplitting: false })).output[0].code;
    } finally {
        await profile.close();
    }
    return new Miniflare(convertV4MiniflareOptions({
        name: 'open-demo-voice-fixture', rootPath: app, modulesRoot: app,
        modules: [{ type: 'ESModule', path: join(app, 'worker.mjs'), contents: workerCode }],
        compatibilityDate: '2026-10-01', host: '127.0.0.1', port: 0, https: true,
        assets: { directory: join(app, '.beta-assets'), binding: 'ASSETS', run_worker_first: true, routerConfig: { has_user_worker: true } },
        durableObjects: {
            ROOMS: { className: 'HangoutRoom', useSQLite: true },
            QUOTA: { className: 'HangoutQuota', useSQLite: true },
            LOBBY: { className: 'HangoutLobby', useSQLite: true },
            TURN_BUDGET: { className: 'HangoutTurnBudget', useSQLite: true },
            BETA_SESSIONS: { className: 'BetaSessions', useSQLite: true }
        },
        bindings: { ...bindings, HANGOUT_HMAC_KEY: randomBytes(32).toString('hex'), HANGOUT_PREVIEW_KEY: randomBytes(32).toString('hex') },
        outboundService: request => {
            if (rehearsal && request.method === 'GET' && request.url === 'https://' + rehearsal.team + '/cdn-cgi/access/certs') {
                return Response.json({ keys: [rehearsal.jwk] });
            }
            return new Response('External requests disabled for the test.', { status: 503 });
        },
        telemetry: { enabled: false }, unsafeRegisterWorker: false
    }));
}
