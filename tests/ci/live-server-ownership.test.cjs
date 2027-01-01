'use strict';
const { fork } = require('node:child_process');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { test } = require('node:test');
const path = require('node:path');

test('local Pages verifiers own distinct loopback sockets and reject an occupied port', { timeout: 15000 }, async t => {
    function start(port) {
        const child = fork(path.resolve(__dirname, '../../scripts/serve-test.cjs'), [], {
            env: { ...process.env, STALEMATE_SERVE_PAGES_ARTIFACT: '1', STALEMATE_TEST_PORT: String(port) },
            silent: true
        });
        t.after(() => { if (child.exitCode === null) child.kill(); });
        return child;
    }
    async function listen() {
        const child = start(0);
        const [{ port }] = await Promise.race([
            once(child, 'message'),
            once(child, 'exit').then(() => { throw Error('No child socket'); })
        ]);
        assert.ok(Number.isInteger(port) && port > 1023);
        return port;
    }
    const [a, b] = await Promise.all([listen(), listen()]);
    assert.notEqual(a, b);
    const duplicate = start(a);
    let announced = false;
    let errors = '';
    duplicate.on('message', () => { announced = true; });
    duplicate.stderr.on('data', data => { errors += data; });
    const [code] = await once(duplicate, 'close');
    assert.notEqual(code, 0);
    assert.match(errors, /EADDRINUSE/);
    assert.equal(announced, false);
});
