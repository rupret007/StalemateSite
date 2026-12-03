// Synthetic, local SQLite rehearsal. The child has no live delivery adapter.
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { REPORT_SAFETY_MARKER, createLobby } from '../../hangout-worker/src/lobby-core.mjs';
import { createModerationAlertOutbox, OUTBOX_KEY } from '../../scripts/moderation-alert-outbox.mjs';
import { appendModerationAlerts, createModerationAlertQueue } from '../../hangout-worker/src/moderation-alert-queue.mjs';

const executable = fileURLToPath(import.meta.url);
const start = 1_800_000_000_000;
const minute = 60_000;
const fixtureFolder = /^moderation-alert-restart-[A-Za-z0-9]{6}$/;

function open(directory) {
    const db = new DatabaseSync(join(directory, 'app.sqlite'));
    const provider = new DatabaseSync(join(directory, 'stub-provider.sqlite'));
    for (const file of [db, provider]) file.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA busy_timeout = 2000');
    db.exec('CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
    provider.exec('CREATE TABLE IF NOT EXISTS accepted (id TEXT PRIMARY KEY)');
    const put = db.prepare('INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
    const read = db.prepare('SELECT value FROM kv WHERE key = ?');
    const get = key => {
        const row = read.get(key);
        return row ? JSON.parse(row.value) : undefined;
    };
    const write = (key, value) => { put.run(key, JSON.stringify(value)); };
    return {
        get, write,
        async transaction(run) {
            db.exec('BEGIN IMMEDIATE');
            try {
                const result = await run({ get, put: write });
                db.exec('COMMIT');
                return result;
            } catch (error) {
                db.exec('ROLLBACK');
                throw error;
            }
        },
        accept: id => provider.prepare('INSERT OR IGNORE INTO accepted (id) VALUES (?)').run(id).changes,
        receipts: () => provider.prepare('SELECT id FROM accepted ORDER BY id').all().map(row => row.id),
        close() { db.close(); provider.close(); }
    };
}

async function child(directory, phase, offset) {
    assert.equal(typeof process.send, 'function');
    assert.match(basename(directory), fixtureFolder);
    assert.equal(await realpath(directory), directory);
    assert.ok(['crash-window', 'before-retry', 'after-restart', 'dedup', 'discord-crash', 'discord-wake'].includes(phase));
    assert.ok([0, minute - 1, minute, 2 * minute].includes(offset));
    const local = open(directory);
    let requests = 0;
    try {
        if (phase.startsWith('discord-')) {
            const queue = createModerationAlertQueue({ storage: local, now: () => start + offset,
                deliver: async payload => {
                    requests++;
                    assert.deepEqual(payload, { kind: 'safety-report', site: 'rad-dad' });
                    // Deliberately use a new receipt for every accepted post.
                    // Unlike the old prototype stub, this provider cannot deduplicate.
                    assert.equal(local.accept(crypto.randomUUID()), 1);
                    if (phase === 'discord-crash') {
                        process.send({ stage: 'discord-accepted' });
                        process.channel.ref();
                        await once(process, 'disconnect');
                    }
                    return { status: 'accepted' };
                }
            });
            const outcome = await queue.runNext();
            const health = await queue.health();
            process.send({ stage: 'complete', outcome, requests, health });
            return;
        }
        const outbox = createModerationAlertOutbox({ storage: local, now: () => start + offset,
            deliver: async payload => {
                assert.deepEqual(Object.keys(payload).sort(), ['idempotencyKey', 'kind']);
                assert.equal(payload.kind, 'staff-safety-review');
                assert.match(payload.idempotencyKey, /^[a-f0-9]{32}$/);
                requests++;
                const accepted = local.accept(payload.idempotencyKey);
                if (phase === 'crash-window') {
                    assert.equal(accepted, 1);
                    process.send({ stage: 'provider-accepted' });
                    // Parent stops this exact fixture process in the gap before
                    // it can return to the durable acknowledgement transaction.
                    process.channel.ref();
                    await once(process, 'disconnect');
                }
                assert.equal(accepted, 0);
                return true;
            }
        });
        const outcome = await outbox.runNext();
        process.send({ stage: 'complete', outcome, requests });
    } finally {
        local.close();
        if (process.connected) process.disconnect();
    }
}

function startChild(directory, phase, offset) {
    const active = fork(executable, ['--child', directory, phase, String(offset)], { stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
    const exited = once(active, 'exit');
    const received = new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('No moderation alert fixture signal')), 8000);
        active.once('message', data => { clearTimeout(timer); resolve(data); });
        active.once('error', error => { clearTimeout(timer); reject(error); });
        active.once('exit', (code, signal) => {
            clearTimeout(timer);
            reject(new Error('Fixture exited before its expected signal ' + (signal || code)));
        });
    });
    return { active, exited, received };
}

async function parent() {
    const directory = await realpath(await mkdtemp(join(tmpdir(), 'moderation-alert-restart-')));
    let active, local;
    try {
        local = open(directory);
        const frames = [];
        const lobby = createLobby({ now: () => start, send: (id, frame) => frames.push({ id, frame }),
            persist: (kind, value) => { if (kind === 'moderation-queue') local.write(kind, value); }
        });
        lobby.connect({ id:'fixture-host', dev:'synthetic-device', iph:'fixture-ip', role:'fan' });
        await lobby.message('fixture-host', JSON.stringify({ t:'hello', nick:'SyntheticVisitor', age13:true }));
        const room = '#fixture-room';
        await lobby.message('fixture-host', JSON.stringify({ t:'cmd', name:'join', args:[room], ch:'#stalemate' }));
        const instance = frames.find(({ frame }) => frame.t === 'join' && frame.ch.name === room)?.frame.ch.keepRef;
        assert.match(instance, /^[a-f0-9]{32}$/);
        const id = 'm0room' + instance + 'b'.repeat(32);
        await lobby.message('fixture-host', JSON.stringify({
            t:'report', ch:room, roomInstance:instance, id, reason:'threat', note:'Synthetic report text stays in the original queue.'
        }));
        assert.ok(frames.some(({ frame }) => frame.t === 'report-status' && frame.id === id && frame.submitted));
        const durableReport = local.get('moderation-queue').reports[0];
        assert.equal(Object.hasOwn(durableReport, 'safetyConcern'), false);
        assert.equal(durableReport.context.includes(REPORT_SAFETY_MARKER), true);
        assert.equal(local.get(OUTBOX_KEY), undefined);

        active = startChild(directory, 'crash-window', 0);
        assert.deepEqual(await active.received, { stage:'provider-accepted' });
        assert.equal(active.active.kill('SIGKILL'), true);
        assert.deepEqual(await active.exited, [null, 'SIGKILL']);
        const acceptedByStub = local.receipts();
        assert.equal(acceptedByStub.length, 1);
        assert.equal(local.get(OUTBOX_KEY).entries[0].status, 'leased');
        assert.equal(local.get(OUTBOX_KEY).entries[0].alertId, acceptedByStub[0]);

        for (const [phase, offset, outcome, requests] of [
            ['before-retry', minute - 1, 'idle', 0],
            ['after-restart', minute, 'accepted', 1],
            ['dedup', 2 * minute, 'idle', 0]
        ]) {
            active = startChild(directory, phase, offset);
            assert.deepEqual(await active.received, { stage:'complete', outcome, requests });
            assert.deepEqual(await active.exited, [0, null]);
        }
        const state = local.get(OUTBOX_KEY);
        assert.equal(state.entries.length, 1);
        assert.equal(state.entries[0].status, 'accepted');
        assert.equal(state.entries[0].attempts, 2);
        assert.deepEqual(local.receipts(), acceptedByStub);
        assert.doesNotMatch(JSON.stringify(state), /SyntheticVisitor|fixture-room|Synthetic report text/);
        console.log('PASS report committed by the real lobby engine, SQLite lease durable before stub acceptance, forced child crash before acknowledgement');
        console.log('PASS cold retry used the same delivery identity, one stub receipt, fresh worker suppressed repeat, no report content sent');
    } finally {
        if (active?.active.exitCode === null && active.active.signalCode === null) {
            active.active.kill('SIGKILL');
            await active.exited;
        }
        local?.close();
        assert.match(basename(directory), fixtureFolder);
        await rm(directory, { recursive:true, force:true });
    }
}

async function discordParent() {
    const directory = await realpath(await mkdtemp(join(tmpdir(), 'moderation-alert-restart-')));
    let active, local;
    try {
        local = open(directory);
        await local.transaction(async tx => {
            await tx.put('moderation-queue', { reports: [{ text: 'Synthetic private evidence' }] });
            await appendModerationAlerts(tx, [{ id: 'a'.repeat(32), kind: 'safety-report', site: 'rad-dad' }], start);
        });
        active = startChild(directory, 'discord-crash', 0);
        assert.deepEqual(await active.received, { stage: 'discord-accepted' });
        assert.equal(active.active.kill('SIGKILL'), true);
        assert.deepEqual(await active.exited, [null, 'SIGKILL']);
        const accepted = local.receipts();
        assert.equal(accepted.length, 1);
        active = startChild(directory, 'discord-wake', minute);
        assert.deepEqual(await active.received, {
            stage: 'complete', outcome: 'idle', requests: 0,
            health: { pending: 0, unconfirmed: 1, rejected: 0, overflow: false }
        });
        assert.deepEqual(await active.exited, [0, null]);
        assert.deepEqual(local.receipts(), accepted);
        assert.deepEqual(local.get('moderation-queue'), { reports: [{ text: 'Synthetic private evidence' }] });
        console.log('PASS Discord-compatible provider accepted once, forced process crash, durable unconfirmed status after restart, no replay');
    } finally {
        if (active?.active.exitCode === null && active.active.signalCode === null) {
            active.active.kill('SIGKILL');
            await active.exited;
        }
        local?.close();
        assert.match(basename(directory), fixtureFolder);
        await rm(directory, { recursive: true, force: true });
    }
}

if (process.argv[2] === '--child') await child(process.argv[3], process.argv[4], Number(process.argv[5]));
else if (process.argv[2] === '--discord') await discordParent();
else await parent();
