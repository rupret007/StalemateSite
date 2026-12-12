// Explicit protocol fixtures verify report feedback; storage/wake authorization is
// covered separately against the real engine and Durable Object adapter.
const { test, expect } = require('@playwright/test');
const { hangoutRelayWsBase } = require('../../scripts/lib/e2e-test-server.cjs');

test.skip(({ browserName }) => browserName !== 'chromium', 'Report protocol fixture uses Chromium.');
const LINE = { t: 'line', id: 'mreportfixture', ch: '#stalemate', from: 'OtherGuest', prefix: '',
    band: false, moderator: false, me: false, text: 'An exact received line for a report', ts: 1800000000000 };
const ROOM_INSTANCE = '1'.repeat(32);

async function openFixture(page, baseURL, guestReportForm = false, roomReportForm = false) {
    let socket; const reports = [], commands = [];
    if (guestReportForm) {
        await page.route('**/beta/bootstrap.js', route => route.fulfill({ contentType: 'text/javascript',
            body: "window.HangoutBootstrap = { preview: 'local-preview-key-0001', openDemo: true };" }));
        await page.route(url => url.pathname === '/r/45662413410ed051/lobby/', async route => {
            const response = await route.fetch();
            await route.fulfill({ response, body: (await response.text()).replace('<head>', '<head><script src="/beta/bootstrap.js"></script>') });
        });
    }
    await page.routeWebSocket((url) => url.pathname.endsWith('/lobby'), (ws) => {
        socket = ws;
        ws.onMessage((raw) => {
            const frame = JSON.parse(String(raw));
            if (frame.t === 'hello') {
                ws.send(JSON.stringify({ t: 'welcome', id: 'witness', nick: 'Witness', band: false, verified: false }));
                ws.send(JSON.stringify({ t: 'join', ch: { name: '#stalemate', keepRef: ROOM_INSTANCE, kind: 'lobby', title: 'The lobby', topic: '', count: 2,
                    modes: { m: false, i: false, k: false, l: 150, t: true, S: 0, C: false, Q: false, locked: false },
                    names: [{ id: 'witness', nick: 'Witness', prefix: '' }, { id: 'author', nick: 'OtherGuest', prefix: '' }] } }));
                if (!guestReportForm) ws.send(JSON.stringify(LINE));
            } else if (frame.t === 'report') reports.push(frame);
            else if (frame.t === 'cmd') commands.push(frame);
        });
        ws.send(JSON.stringify({ t: 'hello', role: 'fan', lock: 'off', shield: false, budget: 'ok', needNick: true,
            features: {
                ...(guestReportForm ? { personTargets: 1, guestReportForm: 1 } : {}),
                ...(roomReportForm ? { roomReportForm: 1 } : {})
            } }));
    });
    const relay = hangoutRelayWsBase(baseURL, 'report-ui-fixture');
    await page.goto(`/r/45662413410ed051/lobby/?preview=local-preview-key-0001&relay=${encodeURIComponent(relay)}`);
    await page.fill('[data-nick]', 'Witness'); await page.click('[data-enter]');
    await expect(page.locator('[data-connection]')).toHaveText('Connected');
    return { reports, commands, publish: (frame) => socket.send(JSON.stringify(frame)),
        expire: () => socket.close({ code: 4401, reason: 'session ended' }) };
}

test('short room report dialogs keep Cancel and Send reachable without scrolling', async ({ page, baseURL }) => {
    await page.setViewportSize({ width: 667, height: 375 });
    const fixture = await openFixture(page, baseURL, false, true);
    fixture.publish({ t: 'join', ch: { name: '#room-report', keepRef: ROOM_INSTANCE, kind: 'chat', title: 'Room under test',
        topic: '', count: 1, modes: { l: 8 }, names: [{ id: 'witness', nick: 'Witness', prefix: '' }] } });
    const reportRoom = page.getByRole('button', { name: 'Report room', exact: true });
    const dialog = page.getByRole('dialog', { name: 'Report', exact: true });
    for (const viewport of [{ width: 667, height: 375 }, { width: 320, height: 568 }]) {
        await page.setViewportSize(viewport);
        await reportRoom.click();
        await expect(dialog.getByLabel('Reason', { exact: true })).toBeFocused();
        for (const action of ['Cancel', 'Send report']) {
            const button = dialog.getByRole('button', { name: action, exact: true });
            await expect(button).toBeInViewport({ ratio: 1 });
            expect(await button.evaluate(node => {
                const { left, right, top, bottom, height } = node.getBoundingClientRect();
                return height >= 44 && [top + 2, bottom - 2].every(y => node.contains(document.elementFromPoint((left + right) / 2, y)));
            })).toBe(true);
        }
        await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
        await expect(dialog).toBeHidden();
        await expect(reportRoom).toBeFocused();
    }
    expect(fixture.reports).toHaveLength(0);
});
test('a guest can report the room with no chat message or participant target', async ({ page, baseURL }) => {
    const fixture = await openFixture(page, baseURL, false, true);
    fixture.publish({ t: 'join', ch: { name: '#room-report', keepRef: ROOM_INSTANCE, kind: 'chat', title: 'Room under test',
        topic: '', count: 1, modes: { l: 8 }, names: [{ id: 'witness', nick: 'Witness', prefix: '' }] } });
    await page.getByRole('button', { name: 'Report room', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Report', exact: true });
    await expect(dialog).toContainText('Site moderators will see the room name (#room-report)');
    await dialog.getByLabel('Reason', { exact: true }).selectOption('spam');
    await dialog.getByRole('button', { name: 'Send report' }).click();
    await expect.poll(() => fixture.reports.length).toBe(1);
    const [report] = fixture.reports;
    expect(report).toEqual({ t: 'report', id: expect.stringMatching(new RegExp('^m0room' + ROOM_INSTANCE + '[a-f0-9]{32}$')),
        ch: '#room-report', roomInstance: ROOM_INSTANCE, reason: 'spam', note: '' });
    await expect(dialog.getByRole('status')).toHaveText('Waiting for confirmation…');
    fixture.publish({ t: 'report-status', id: report.id, submitted: false, text: 'Please wait 12s before trying again.' });
    await expect(dialog.getByRole('status')).toHaveText('Please wait 12s before trying again.');
    await expect(dialog.getByRole('button', { name: 'Send report' })).toBeEnabled();
    await expect(dialog.getByLabel('Reason', { exact: true })).toHaveValue('spam');
    await dialog.getByRole('button', { name: 'Send report' }).click();
    await expect.poll(() => fixture.reports.length).toBe(2);
    expect(fixture.reports[1]).toEqual(report);
    fixture.publish({ t: 'report-status', id: report.id, submitted: true });
    await expect(dialog).toBeHidden();
});

for (const reportUnavailable of ['roster update', 'server response']) test(`a guest can keep their report after a ${reportUnavailable}`, async ({ page, baseURL }) => {
    await page.setViewportSize({ width: 375, height: 760 });
    const fixture = await openFixture(page, baseURL, true, true);
    const room = { name: '#room-report', keepRef: ROOM_INSTANCE, kind: 'chat', title: 'Room under test',
        topic: '', count: 2, modes: { l: 8 },
        names: [{ id: 'witness', nick: 'Witness', prefix: '' }, { id: 'author', nick: 'OtherGuest', prefix: '' }] };
    fixture.publish({ t: 'join', ch: room });
    await page.locator('.phonetabs [data-show="people"]').click();
    const participant = page.locator('[data-nicks]').getByRole('button', { name: 'OtherGuest', exact: true });
    await participant.click();
    await page.getByRole('button', { name: /Report/ }).click();
    const report = page.getByRole('dialog', { name: 'Report', exact: true });
    await report.getByLabel('Reason', { exact: true }).selectOption('media');
    await report.getByLabel(/What happened/).fill('Camera concern before the visitor left');
    if (reportUnavailable === 'roster update') {
        fixture.publish({ t: 'chan', ch: { ...room, count: 1, names: [room.names[0]] } });
        await expect(participant).toHaveCount(0);
    }
    await report.getByRole('button', { name: 'Send report' }).click();
    if (reportUnavailable === 'server response') {
        await expect.poll(() => fixture.reports.length).toBe(1);
        fixture.publish({ t: 'report-status', id: fixture.reports[0].id, submitted: false, roomFallback: true });
        const popup = page.waitForEvent('popup');
        await report.getByRole('link', { name: /Moderation contact/ }).click();
        const help = await popup;
        await expect(help).toHaveURL(/\/terms\/#contact-details$/);
        await expect(help.locator('#contact-details')).toBeVisible();
        await help.close();
        await expect(report.getByLabel(/What happened/)).toHaveValue('Camera concern before the visitor left');
    }
    await expect(report.getByRole('status')).toHaveText('That person is no longer available to report. You can send your note as a room report.');
    await report.getByRole('button', { name: 'Report room instead' }).click();
    await expect(report).toContainText('Site moderators will see the room name (#room-report)');
    await expect(report.getByLabel('Reason', { exact: true })).toHaveValue('media');
    await expect(report.getByLabel(/What happened/)).toHaveValue('Camera concern before the visitor left');
    const priorAttempts = reportUnavailable === 'server response' ? 1 : 0;
    expect(fixture.reports).toHaveLength(priorAttempts);
    await report.getByRole('button', { name: 'Send report' }).click();
    await expect.poll(() => fixture.reports.length).toBe(priorAttempts + 1);
    expect(fixture.reports.at(-1)).toEqual({ t: 'report', id: expect.stringMatching(new RegExp('^m0room' + ROOM_INSTANCE + '[a-f0-9]{32}$')),
        ch: room.name, roomInstance: ROOM_INSTANCE, reason: 'media', note: 'Camera concern before the visitor left' });
    fixture.publish({ t: 'report-status', id: fixture.reports.at(-1).id, submitted: true });
    await expect(report).toBeHidden();
});

for (const type of ['participant', 'message']) test(`a visitor can leave from an open ${type} report without losing the draft`, async ({ page, baseURL }) => {
    await page.setViewportSize({ width: 375, height: 760 });
    const fixture = await openFixture(page, baseURL, true, true);
    const name = '#room-report';
    fixture.publish({ t: 'join', ch: { name, keepRef: ROOM_INSTANCE, kind: 'chat', title: 'Room under test',
        topic: '', count: 2, modes: { l: 8 },
        names: [{ id: 'witness', nick: 'Witness', prefix: '' }, { id: 'author', nick: 'OtherGuest', prefix: '' }] } });
    if (type === 'participant') {
        await page.locator('.phonetabs [data-show="people"]').click();
        await page.locator('[data-nicks]').getByRole('button', { name: 'OtherGuest', exact: true }).click();
        await page.getByRole('button', { name: /Report/ }).click();
    } else {
        fixture.publish({ ...LINE, ch: name });
        await page.locator('[data-chat-lines] .flag').click();
    }

    const dialog = page.getByRole('dialog', { name: 'Report', exact: true });
    const note = dialog.getByLabel(/What happened/);
    const submit = dialog.getByRole('button', { name: 'Send report' });
    await dialog.getByLabel('Reason', { exact: true }).selectOption('threat');
    await note.fill('My synthetic concern before leaving');
    await dialog.getByRole('button', { name: 'Leave room', exact: true }).click();
    await expect.poll(() => fixture.commands.find(frame => frame.name === 'part')).toMatchObject({
        ch: name, args: [name], roomInstance: ROOM_INSTANCE
    });
    fixture.publish({ t: 'part', ch: name });
    await expect(page.locator('[data-chat-context]')).toHaveText('#lobby');
    await expect(note).toHaveValue('My synthetic concern before leaving');
    await expect(dialog.getByLabel('Reason', { exact: true })).toHaveValue('threat');
    expect(fixture.reports).toEqual([]);

    if (type === 'participant') {
        await expect(submit).toBeDisabled();
        await expect(dialog.getByRole('link', { name: /Moderation contact/ })).toBeFocused();
        await dialog.getByRole('button', { name: 'Cancel' }).click();
    } else {
        await expect(submit).toBeFocused();
        await submit.click();
        await expect.poll(() => fixture.reports).toEqual([
            { t: 'report', id: LINE.id, text: LINE.text, reason: 'threat', note: 'My synthetic concern before leaving' }
        ]);
        fixture.publish({ t: 'report-status', id: LINE.id, submitted: true });
    }
    await expect(dialog).toBeHidden();
    await expect(page.locator('[data-tabs] [data-channel-key="#stalemate"]')).toBeFocused();
});

test('a stale report Leave button preserves the draft and leaves a replacement room alone', async ({ page, baseURL }) => {
    await page.setViewportSize({ width: 375, height: 760 });
    const fixture = await openFixture(page, baseURL, true, true);
    const room = { name: '#room-report', keepRef: ROOM_INSTANCE, kind: 'chat', title: 'Original room',
        topic: '', count: 1, modes: { l: 8 }, names: [{ id: 'witness', nick: 'Witness', prefix: '' }] };
    fixture.publish({ t: 'join', ch: room });
    await page.getByRole('button', { name: 'Report room', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Report', exact: true });
    const note = dialog.getByLabel(/What happened/);
    await note.fill('Draft about the original room');
    fixture.publish({ t: 'chan', ch: { ...room, keepRef: '2'.repeat(32), title: 'Replacement room' } });
    await expect.poll(() => page.evaluate(name => __lobby.chans.get(name).keepRef, room.name)).toBe('2'.repeat(32));
    await dialog.getByRole('button', { name: 'Leave room', exact: true }).click();
    await expect(dialog.getByRole('status')).toHaveText('The room changed. Your draft is still here.');
    await expect(note).toHaveValue('Draft about the original room');
    expect(fixture.commands.filter(frame => frame.name === 'part')).toEqual([]);
    await expect(page.locator('[data-chat-context]')).toHaveText(room.name);
});

for (const exit of ['session end', 'page exit']) test(`a ${exit} clears the unsubmitted report draft`, async ({ page, baseURL }) => {
    const fixture = await openFixture(page, baseURL, true, true);
    const name = '#room-report';
    fixture.publish({ t: 'join', ch: { name, keepRef: ROOM_INSTANCE, kind: 'chat', title: 'Room under test',
        topic: '', count: 1, modes: { l: 8 }, names: [{ id: 'witness', nick: 'Witness', prefix: '' }] } });
    await page.getByRole('button', { name: 'Report room', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Report', exact: true });
    await dialog.getByLabel('Reason', { exact: true }).selectOption('media');
    await dialog.getByLabel(/What happened/).fill('Unsent synthetic report note');
    if (exit === 'session end') {
        fixture.expire();
        const ended = page.locator('[data-session-ended]');
        await expect(ended).toBeVisible();
        await expect(ended.getByRole('link', { name: 'Moderation contact' })).toHaveAttribute('href', '../terms/#contact-details');
    } else await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
    await expect(dialog).toBeHidden();
    await expect(page.locator('#guest-report-reason')).toHaveValue('');
    await expect(page.locator('#guest-report-note')).toHaveValue('');
    await expect(page.locator('[data-guest-report-target]')).toBeEmpty();
    expect(fixture.reports).toEqual([]);
});

test('phone guests use the same form to report a person or exact message', async ({ page, baseURL }) => {
    await page.setViewportSize({ width: 375, height: 760 });
    const fixture = await openFixture(page, baseURL, true);
    const dialog = page.getByRole('dialog', { name: 'Report', exact: true });
    const submit = dialog.getByRole('button', { name: 'Send report' });
    const reason = dialog.getByLabel('Reason', { exact: true });
    await page.locator('.phonetabs [data-show="people"]').click();
    const participant = page.locator('[data-nicks]').getByRole('button', { name: 'OtherGuest', exact: true });
    await participant.click();
    await page.getByRole('button', { name: /Report/ }).click();
    await expect(dialog).toBeVisible();
    await expect(reason).toBeFocused();
    await expect(submit).toBeInViewport();
    await expect(dialog.getByLabel(/What happened/)).toHaveAccessibleDescription('Leave out passwords, access codes and private invitation links.');
    await reason.selectOption('media');
    await dialog.getByLabel(/What happened/).fill('Camera behavior without a chat message');
    await submit.click();
    await expect(dialog.getByRole('status')).toHaveText('Waiting for confirmation…');
    await expect.poll(() => fixture.reports.length).toBe(1);
    const [person] = fixture.reports;
    expect(person).toEqual({ t: 'report', id: expect.stringMatching(/^m0person[a-f0-9]{32}$/), ch: '#stalemate',
        roomInstance: ROOM_INSTANCE, peer: 'author', reason: 'media', note: 'Camera behavior without a chat message' });
    fixture.publish({ t: 'rate-limit', scope: 'command', retryAfter: 1, text: 'Wait before trying another command.' });
    await expect(page.locator('[data-toast]')).toContainText('Wait before trying another command.');
    await expect(dialog.getByRole('status')).toHaveText('Waiting for confirmation…');
    await expect(submit).toBeDisabled();
    fixture.publish({ t: 'report-status', id: person.id, submitted: false, text: 'Please try again.' });
    await expect(dialog.getByRole('status')).toHaveText('Please try again.');
    await submit.click();
    await expect.poll(() => fixture.reports.length).toBe(2);
    expect(fixture.reports[1]).toEqual(person);
    fixture.publish({ t: 'report-status', id: person.id, submitted: true });
    await expect(dialog).toBeHidden();
    await expect(participant).toBeFocused();

    await page.locator('.phonetabs [data-show="chat"]').click();
    fixture.publish(LINE);
    const flag = page.locator('[data-id="mreportfixture"] .flag');
    await flag.click();
    await expect(dialog).toContainText('Message from OtherGuest');
    await expect(dialog).toContainText('Nearby chat you received may also be included.');
    await expect(reason).toHaveValue('');
    await reason.selectOption('spam');
    await submit.click();
    await expect.poll(() => fixture.reports.length).toBe(3);
    expect(fixture.reports[2]).toEqual({ t: 'report', id: LINE.id, text: LINE.text, reason: 'spam', note: '' });
    fixture.publish({ t: 'report-status', id: LINE.id, submitted: true });
    await expect(dialog).toBeHidden();
    await expect(flag).toHaveText('✓');
});

test('reports send exact received text and confirm only on server acknowledgement', async ({ page, baseURL }) => {
    const fixture = await openFixture(page, baseURL);
    const flag = page.locator('[data-id="mreportfixture"] .flag');
    await flag.click(); await expect(flag).toHaveText('…'); await expect(flag).toBeDisabled();
    await expect.poll(() => fixture.reports).toEqual([{ t: 'report', id: LINE.id, text: LINE.text }]);
    fixture.publish({ t: 'report-status', id: LINE.id, submitted: true });
    fixture.publish({ t: 'notice', from: 'StaleBot', kind: 'info',
        text: 'Queued for review when a moderator is available. This is not a promise that someone is reading it now. Appeals are in House rules.' });
    await expect(flag).toHaveText('✓'); await expect(flag).toBeDisabled();
    await expect(flag).toHaveAttribute('title', 'Queued for review when a moderator is available');
    await expect(flag).toHaveAttribute('aria-label', 'Queued for review when a moderator is available');
    await expect(page.locator('[data-buffer]')).toContainText('not a promise that someone is reading it now');
    await expect(page.locator('[data-buffer]')).not.toContainText('Reported to the moderators');
    await expect(page.locator('[data-buffer]')).not.toContainText('submitted to moderators');
    await page.locator('[data-tabs] [data-channel-key="#stalemate"]').click();
    await expect(flag).toHaveText('✓'); await expect(flag).toBeDisabled();
    await expect(flag).toHaveAttribute('title', 'Queued for review when a moderator is available');
    await expect(flag).toHaveAttribute('aria-label', 'Queued for review when a moderator is available');
});

test('storage errors and report limits restore the report button for a truthful retry', async ({ page, baseURL }) => {
    const fixture = await openFixture(page, baseURL);
    const flag = page.locator('[data-id="mreportfixture"] .flag');
    await flag.click();
    fixture.publish({ t: 'notice', from: 'StaleBot', kind: 'error', text: 'Storage is unavailable. Changes are not confirmed; reconnect after administrator recovery.' });
    await expect(flag).toBeEnabled(); await expect(flag).toHaveText('🚩');
    await expect(page.locator('[data-buffer]')).toContainText('Changes are not confirmed');
    await flag.click();
    fixture.publish({ t: 'rate-limit', scope: 'report', retryAfter: 1, text: 'Please wait 1s before trying again.' });
    await expect(flag).toBeEnabled(); await expect(flag).toHaveText('🚩');
    await flag.click();
    fixture.publish({ t: 'report-status', id: LINE.id, submitted: true });
    await expect(flag).toHaveText('✓');
    await expect.poll(() => fixture.reports.length).toBe(3);
});

test('a full report queue explains the contact fallback and permits a manually confirmed retry', async ({ page, baseURL }) => {
    const fixture = await openFixture(page, baseURL);
    const flag = page.locator('[data-id="mreportfixture"] .flag');
    await flag.click(); await expect(flag).toHaveText('…');
    fixture.publish({ t: 'notice', from: 'StaleBot', kind: 'error',
        text: 'The report queue is full. Try again later or use the moderation contact in House rules.' });
    await expect(flag).toBeEnabled(); await expect(flag).toHaveText('🚩');
    await expect(page.locator('[data-buffer]')).toContainText('moderation contact in House rules');
    const rules = page.locator('.people-help').getByRole('link', { name: 'House rules', exact: true });
    await expect(rules).toHaveAttribute('href', '../terms/');
    // The fallback is available without destroying the current tab's session.
    const rulesPage = await page.context().newPage();
    await rulesPage.goto(new URL(await rules.getAttribute('href'), page.url()).href);
    await expect(rulesPage.locator('#contact-details [data-contact]')).toBeVisible();
    await expect(rulesPage.locator('#urgent-help')).toHaveText('Urgent safety concerns');
    await rulesPage.close();
    expect(fixture.reports).toHaveLength(1);
    await flag.click(); await expect(flag).toHaveText('…');
    await expect.poll(() => fixture.reports.length).toBe(2);
    fixture.publish({ t: 'report-status', id: LINE.id, submitted: true });
    await expect(flag).toHaveText('✓'); await expect(flag).toBeDisabled();
});
