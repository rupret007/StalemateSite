// Explicit browser fixtures exercise review UI without a provider, credentials, or AI network requests.
const { test, expect } = require('@playwright/test');
const { hangoutRelayWsBase } = require('../../scripts/lib/e2e-test-server.cjs');

test.skip(({ browserName }) => browserName !== 'chromium', 'Admin fixture coverage uses Chromium.');
const ROOT = '/r/45662413410ed051/';
const aiStatus = (state = 'ready') => ({ enabled: true, mode: 'review-only', state, checked: 5, flagged: 2, failed: 1, skipped: 3, used: 6, limit: 100, pending: 1 });
const snapshot = (changes = {}) => ({
    lock: 'off', lockAuto: false, shield: false, shieldAuto: false, slow: 3,
    budget: { requests: 1, cap: 40000, level: 'normal' },
    reports: [], held: [], users: [], bans: [], rooms: [], lists: { block: [], hold: [], allow: [] }, modlog: [],
    stats: { online: 1, days: {}, byHourOfDayUTC: Array(24).fill(0), kinds: {}, busiestRooms: [], mod: {}, reports: { made: 0, autoHidden: 0, actioned: 0, dismissed: 0 } },
    aiModeration: aiStatus(), aiReviews: [], ...changes
});

async function openFixture(page, baseURL, initial, { personTargetFeature = 1, banReviewFeature } = {}) {
    let socket;
    const commands = [];
    const providerRequests = [];
    page.on('request', (request) => { if (new URL(request.url()).hostname === 'api.openai.com') providerRequests.push(request.url()); });
    await page.routeWebSocket((url) => url.pathname.endsWith('/lobby-admin'), (ws) => {
        socket = ws;
        ws.onMessage((raw) => {
            const frame = JSON.parse(String(raw));
            if (frame.t === 'hello') {
                ws.send(JSON.stringify({ t: 'welcome', nick: 'Reviewer', band: true }));
                ws.send(JSON.stringify({ t: 'admin', state: initial }));
            } else commands.push(frame);
        });
        ws.send(JSON.stringify({ t: 'hello', role: 'band', features: {
            ...(personTargetFeature === null ? {} : { personTargets: personTargetFeature }),
            ...(banReviewFeature === undefined ? {} : { banReview: banReviewFeature })
        } }));
    });
    const relay = hangoutRelayWsBase(baseURL, 'ai-admin-fixture');
    await page.goto(`${ROOT}admin/?preview=local-preview-key-0001&relay=${encodeURIComponent(relay)}`);
    await page.click('[data-enter]');
    await expect(page.locator('[data-panel]')).toBeVisible();
    return {
        commands, providerRequests,
        publish: (state) => socket.send(JSON.stringify({ t: 'admin', state })),
        reply: (frame) => socket.send(JSON.stringify(frame)),
        close: () => socket.close({ code: 4401, reason: 'staff session ended' })
    };
}

for (const kind of ['room', 'participant']) {
    test(`${kind} reports lead staff to the exact current room and never follow a reused name`, async ({ page, baseURL }) => {
        const instance = 'a'.repeat(32);
        const room = { name: '#night-owls', title: 'Night Owls', kind: 'chat', keepRef: instance,
            count: 1, modes: { l: 8, C: true, locked: false } };
        const reportKind = kind === 'room' ? { roomReport: true } : { personReport: true, from: 'RoomGuest' };
        const report = { id: 'm0' + (kind === 'room' ? 'room' : 'person') + instance + 'b'.repeat(32), ch: room.name,
            ...reportKind, roomInstance: instance, text: 'A concern about the room.', context: [] };
        await page.setViewportSize({ width: 320, height: 568 });
        const fixture = await openFixture(page, baseURL, snapshot({ rooms: [room], reports: [report] }));
        await expect(page.getByRole('heading', { name: 'Reports', exact: true })).toBeFocused();
        const queue = page.locator('[data-reports]');
        await expect(queue).toContainText(kind === 'room' ? 'Room report · #night-owls' : 'Participant report about RoomGuest in #night-owls');
        await expect(queue.getByRole('button', { name: 'Delete' })).toHaveCount(0);
        await queue.getByRole('button', { name: 'Review room' }).click();
        const exactRoom = page.locator('[data-room-ref="' + instance + '"]');
        await expect(exactRoom).toBeFocused();
        await expect(exactRoom.getByRole('button', { name: 'Close' })).toBeVisible();
        fixture.publish(snapshot({ rooms: [{ ...room, count: 2 }], reports: [report] }));
        await expect(exactRoom).toContainText('2/8');
        await expect(exactRoom).toBeFocused();
        await page.keyboard.press('Tab');
        const back = exactRoom.getByRole('button', { name: 'Back to reports', exact: true });
        await expect(back).toBeFocused();
        expect((await back.boundingBox()).height).toBeGreaterThanOrEqual(44);
        fixture.publish(snapshot({ rooms: [{ ...room, count: 3 }], reports: [report] }));
        await expect(exactRoom).toContainText('3/8');
        await expect(back).toBeFocused();
        await page.keyboard.press('Enter');
        await expect(queue.getByRole('button', { name: 'Review room', exact: true })).toBeFocused();
        expect(fixture.commands).toEqual([]);
        fixture.publish(snapshot({ rooms: [{ ...room, keepRef: 'c'.repeat(32) }], reports: [report] }));
        await expect(queue).toContainText('Room closed or changed.');
        await expect(queue.getByRole('button', { name: 'Review room' })).toHaveCount(0);
        await expect(queue.getByRole('button', { name: 'Dismiss' })).toBeVisible();
        expect(fixture.commands).toEqual([]);
    });
}

test('AI signals render as evidence and only submit message-id review actions', async ({ page, baseURL }) => {
    const review = { id: 'message-first', from: 'GuestOne', ch: '#night-owls', text: '<img src=x onerror="window.injected=true"> A message for review.', at: 1800000000000, model: '<b>fixture-model</b>', categories: ['harassment', '<svg onload=alert(1)>'] };
    const second = { ...review, id: 'message-second', from: 'GuestTwo', text: 'Another message for review.', categories: ['violence'] };
    const state = snapshot({
        aiReviews: [review, second],
        reports: [{ id: 'report-one', from: 'ReportGuest', ch: '#stalemate', count: 1, text: 'A visitor report.', context: [] }],
        held: [{ id: 'held-one', from: 'HeldGuest', ch: '#stalemate', reason: 'filter', text: 'A held message.' }]
    });
    const fixture = await openFixture(page, baseURL, state);
    await expect(page.locator('[data-qcount]')).toHaveText('(4)');
    expect(await page.locator('[data-reports] button').allTextContents()).toEqual(['Delete', 'Dismiss']);
    const first = page.locator('[data-ai-review-id="message-first"]');
    await expect(first).toContainText(review.text);
    await expect(first).toContainText(review.model);
    await expect(first).toContainText('Signals: harassment, <svg onload=alert(1)>');
    await expect(first.locator('img, svg')).toHaveCount(0);
    expect(await page.evaluate(() => window.injected)).toBeUndefined();
    expect(await first.locator('button').allTextContents()).toEqual(['Delete message', 'Dismiss signal']);
    await first.getByRole('button', { name: 'Delete message', exact: true }).focus();
    fixture.publish({ ...state, aiModeration: { ...aiStatus(), pending: 0 } });
    await expect(page.locator('[data-ai-counts]')).toContainText('Pending 0');
    await expect(first.getByRole('button', { name: 'Delete message', exact: true })).toBeFocused();
    await first.getByRole('button', { name: 'Delete message', exact: true }).click();
    await page.locator('[data-ai-review-id="message-second"]').getByRole('button', { name: 'Dismiss signal', exact: true }).click();
    await expect.poll(() => fixture.commands).toEqual([
        { t: 'cmd', name: 'delete', args: ['message-first'], ch: '#stalemate' },
        { t: 'cmd', name: 'aidismiss', args: ['message-second'], ch: '#stalemate' }
    ]);
    // The server's next snapshot, not an optimistic browser decision, removes review evidence.
    await expect(page.locator('[data-ai-reviews] li')).toHaveCount(2);
    fixture.publish({ ...state, aiReviews: [] });
    await expect(page.locator('[data-ai-reviews] li')).toHaveCount(0);
    await expect(page.locator('[data-ai-state]')).toBeFocused();
    await expect(page.locator('[data-qcount]')).toHaveText('(2)');
    await expect(page.locator('[data-ai-empty]')).toContainText('does not mean every message was checked');

    const report = page.locator('[data-reports] li');
    const dismiss = report.getByRole('button', { name: 'Dismiss', exact: true });
    await dismiss.focus();
    fixture.publish({ ...state, aiReviews: [], reports: [{ ...state.reports[0], count: 2 }] });
    await expect(report).toContainText('2 reports');
    await expect(dismiss).toBeFocused();

    const held = page.locator('[data-held] li').getByRole('button', { name: 'Reject', exact: true });
    await held.focus();
    fixture.publish({ ...state, aiReviews: [], reports: [] });
    await expect(report).toHaveCount(0);
    await expect(held).toBeFocused();
    fixture.publish({ ...state, aiReviews: [], reports: [], held: [] });
    await expect(page.getByRole('heading', { name: 'Held by StaleBot' })).toBeFocused();
    expect(fixture.providerRequests).toEqual([]);
});

test('held messages that cannot be published leave staff a focused reject action', async ({ page, baseURL }) => {
    const held = { id: 'held-one', from: 'HeldGuest', ch: '#night-owls', reason: 'filter', text: 'A held message.' };
    const fixture = await openFixture(page, baseURL, snapshot({ held: [held] }));
    const row = page.locator('[data-held] > li');
    await row.getByRole('button', { name: 'OK it', exact: true }).focus();
    fixture.publish(snapshot({ held: [{ ...held, releaseBlock: 'public-link-policy' }] }));
    await expect(row).toContainText('This link is blocked in public rooms');
    await expect(row.getByRole('button', { name: 'OK it', exact: true })).toHaveCount(0);
    await expect(row.getByRole('button', { name: 'Reject', exact: true })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect.poll(() => fixture.commands).toEqual([
        { t: 'cmd', name: 'dismiss', args: ['held-one'], ch: '#stalemate' }
    ]);
});

test('AI status explains outages and limits, and old snapshots never imply that AI is active', async ({ page, baseURL }) => {
    const fixture = await openFixture(page, baseURL, snapshot());
    await expect(page.locator('[data-ai-state]')).toHaveText('AI review is ready · review only');
    await expect(page.locator('[data-ai-counts]')).toHaveText('Checked 5 · Flagged 2 · Failed 1 · Skipped 3 · Pending 1 · Usage 6/100');
    fixture.publish(snapshot({ aiModeration: { ...aiStatus(), evidenceStorage: 'degraded' } }));
    await expect(page.locator('[data-moderation-storage]')).toBeVisible();
    await expect(page.locator('[data-moderation-storage]')).toContainText('could not be saved');
    fixture.publish(snapshot());
    await expect(page.locator('[data-moderation-storage]')).toBeHidden();
    fixture.publish(snapshot({ aiModeration: { ...aiStatus(), enabled: false, state: 'not-qualified' } }));
    await expect(page.locator('[data-ai-state]')).toHaveText('AI review is paused · privacy and provider readiness need qualification');
    await expect(page.locator('[data-ai-state]')).toHaveAttribute('data-ai-health', 'not-qualified');
    await expect(page.locator('[data-ai-counts]')).toContainText('Ordinary filters and visitor reports remain available');
    for (const [state, description] of [['degraded', 'interrupted'], ['capped', 'usage limit'], ['misconfigured', 'server configuration']]) {
        fixture.publish(snapshot({ aiModeration: aiStatus(state) }));
        await expect(page.locator('[data-ai-state]')).toContainText(description);
        await expect(page.locator('[data-ai-state]')).toHaveAttribute('data-ai-health', state);
    }
    fixture.publish(snapshot({ aiModeration: { enabled: true, mode: 'review-only', state: 'unexpected' } }));
    await expect(page.locator('[data-ai-state]')).toHaveText('AI review status is unavailable');
    await expect(page.locator('[data-ai-counts]')).toContainText('Checked —');
    fixture.publish(snapshot({ aiModeration: { enabled: false, mode: 'review-only', state: 'disabled' } }));
    await expect(page.locator('[data-ai-state]')).toHaveText('AI review is off');
    await expect(page.locator('[data-ai-counts]')).toContainText('Ordinary filters and visitor reports remain available');
    fixture.publish(snapshot({ aiModeration: { enabled: false, mode: 'review-only', state: 'unavailable' } }));
    await expect(page.locator('[data-ai-state]')).toHaveText('AI review status is unavailable');
    const oldSnapshot = snapshot({ lock: 'readonly', lockAuto: true, shield: true, shieldAuto: true });
    delete oldSnapshot.aiModeration;
    delete oldSnapshot.aiReviews;
    fixture.publish(oldSnapshot);
    await expect(page.locator('[data-ai-state]')).toHaveText('AI review is off');
    await expect(page.locator('[data-state]')).toContainText('automatic safety lock');
    await expect(page.locator('[data-state]')).toContainText('legacy automatic shield');
    await expect(page.locator('[data-state]')).not.toContainText('no band op');
    await expect(page.locator('[data-qcount]')).toHaveText('');
    await expect(page.locator('[data-queue-empty]')).toBeVisible();
    expect(fixture.providerRequests).toEqual([]);
});

test('AI review evidence and actions remain reachable on a phone without horizontal scrolling', async ({ page, baseURL }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    const reviews = Array.from({ length: 4 }, (_, n) => ({ id: `message-${n}`, from: `Guest${n}`, ch: '#night-owls', text: `Long evidence ${'unbroken'.repeat(30)}`, at: 1800000000000, model: 'fixture-model', categories: ['harassment'] }));
    const fixture = await openFixture(page, baseURL, snapshot({ aiReviews: reviews }));
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
    const last = page.locator('[data-ai-review-id="message-3"] button').last();
    await last.scrollIntoViewIfNeeded();
    await expect(last).toBeInViewport();
    await last.click();
    await expect.poll(() => fixture.commands).toEqual([{ t: 'cmd', name: 'aidismiss', args: ['message-3'], ch: '#stalemate' }]);
    expect(fixture.providerRequests).toEqual([]);
});

test('guests see the conditional AI disclosure and its exclusions before entering', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    await page.goto(`${ROOT}lobby/?preview=local-preview-key-0001`);
    const disclosure = page.locator('[data-ai-disclosure]');
    await expect(disclosure).toBeVisible();
    for (const text of ['When AI review is enabled', 'OpenAI', 'after posting', 'moderator review', '24 hours']) await expect(disclosure).toContainText(text);
    await expect(disclosure).toContainText('Private messages, invite links, text from invite-only, key-protected, or locked rooms, live audio and video, and encrypted private rooms stay outside AI review.');
    await expect(disclosure).toContainText('Flagged, reported, or held evidence may stay in active review for up to 24 hours.');
    await page.goto(`${ROOT}terms/`);
    await expect(page.getByRole('heading', { name: 'How AI review works' })).toBeVisible();
    await expect(page.locator('.terms')).toContainText('not a public chat archive');
    await page.mouse.wheel(0, 10000);
    await expect(page.getByRole('link', { name: 'Back to #lobby', exact: true })).toBeInViewport();
});

test('community moderators see review actions without band configuration controls', async ({ page, baseURL }) => {
    await page.setViewportSize({ width: 375, height: 700 });
    const state = snapshot({ capabilities: { moderate: true, configure: false }, users: [{ nick: 'Helper', role: 'moderator', channels: ['#stalemate'] }] });
    const fixture = await openFixture(page, baseURL, state);
    const controls = page.getByRole('region', { name: 'Quick controls' });
    await expect(controls.getByText('Lobby:', { exact: true })).toBeHidden();
    await expect(controls.getByText('Slow mode:', { exact: true })).toBeHidden();
    await expect(controls.getByRole('button', { name: /All cameras off/ })).toBeVisible();
    await expect(page.locator('[data-panic]')).toBeHidden();
    await expect(page.locator('[data-tab="filter"]')).toBeHidden();
    await expect(page.locator('[data-lobby="unlock"]')).toBeHidden();
    await page.click('[data-tab="people"]');
    await expect(page.locator('[data-users]')).toContainText('MOD Helper');
    await expect(page.locator('[data-users]')).not.toContainText('⭐ Helper');
    await page.click('[data-tab="queue"]');
    await expect(page.locator('[data-ai-state]')).toBeVisible();
    fixture.publish({ ...state, capabilities: { moderate: true, configure: true } });
    await expect(controls.getByText('Lobby:', { exact: true })).toBeVisible();
    await expect(controls.getByText('Slow mode:', { exact: true })).toBeVisible();
    await expect(controls.getByRole('button', { name: 'Open', exact: true })).toBeVisible();
});


test('selected admin people and individual ban rules use exact identities and the original room instance', async ({ page, baseURL }) => {
    const nonce = 'a'.repeat(32), firstMask = 'dev:ExactCaseOriginal', secondMask = 'dev:ExactCaseOther';
    const state = snapshot({ users: [{ id: 'original-connection', nick: 'Original', role: 'fan', channels: ['#stalemate'] }],
        rooms: [{ name: '#stalemate', kind: 'lobby', keepRef: nonce, modes: {} }],
        bans: [{ mask: firstMask, nick: 'EarlierOriginal', by: 'Reviewer', at: 1800000000000, reason: 'First exact restriction' },
            { mask: secondMask, nick: 'OtherVisitor', by: 'Reviewer', at: 1800000000000, reason: 'Independent restriction' }] });
    const fixture = await openFixture(page, baseURL, state);
    await page.click('[data-tab="people"]');
    const originalRow = page.locator('[data-users] > li').filter({ hasText: /^Original/ });
    // A native reason prompt holds this selected row's action while a new
    // roster snapshot is queued. The endpoint must remain the original ID.
    page.once('dialog', async dialog => {
        fixture.publish({ ...state, users: [
            { id: 'original-connection', nick: 'RenamedOriginal', role: 'fan', channels: ['#stalemate'] },
            { id: 'replacement-connection', nick: 'Original', role: 'fan', channels: ['#stalemate'] }
        ] });
        await dialog.accept('A reason for the selected original connection');
    });
    await originalRow.getByRole('button', { name: 'Ban', exact: true }).click();
    await expect.poll(() => fixture.commands.length).toBe(1);
    expect(fixture.commands[0]).toMatchObject({ t: 'cmd', name: 'gban', ch: '#stalemate', roomInstance: nonce, personContext: 1, personPeer: 'original-connection' });
    expect(fixture.commands[0]).not.toHaveProperty('personNamed');
    await expect(page.locator('[data-users]')).toContainText('RenamedOriginal');
    await page.locator('[data-users] > li').filter({ hasText: /^RenamedOriginal/ }).getByRole('button', { name: 'Purge lines', exact: true }).click();
    await expect.poll(() => fixture.commands.length).toBe(2);
    expect(fixture.commands[1]).toMatchObject({ name: 'purge', personPeer: 'original-connection', roomInstance: nonce });
    expect(await page.locator('[data-bans] > li').count()).toBe(2);
    await page.locator('[data-bans] > li').filter({ hasText: 'EarlierOriginal' }).getByRole('button', { name: 'Unban this rule', exact: true }).click();
    await expect.poll(() => fixture.commands.length).toBe(3);
    expect(fixture.commands[2]).toEqual({ t: 'cmd', name: 'unban', args: [firstMask], ch: '#stalemate', roomInstance: nonce });
    expect(fixture.commands[2]).not.toHaveProperty('personPeer');
    await expect(page.locator('[data-bans]')).toContainText('OtherVisitor');
    // Rule masks are staff-only action values, not public nickname identity or
    // newly displayed device/account identifiers.
    await expect(page.locator('[data-bans]')).not.toContainText(firstMask);
    expect(fixture.providerRequests).toEqual([]);
});

test('older admin capabilities disable ambiguous person controls while exact evidence actions stay usable', async ({ page, baseURL }) => {
    const state = snapshot({ users: [{ id: 'original-connection', nick: 'Original', role: 'fan', channels: ['#stalemate'] }],
        rooms: [{ name: '#stalemate', kind: 'lobby', keepRef: 'a'.repeat(32), modes: {} }],
        reports: [{ id: 'exact-message', from: 'HistoricalName', ch: '#stalemate', count: 1, text: 'Retained exact evidence', context: [], reviewRef: 'f'.repeat(32) }],
        bans: [{ mask: 'dev:StoredExactRule', nick: 'HistoricalName', by: 'Reviewer', at: 1800000000000, reason: 'Stored rule' }] });
    const fixture = await openFixture(page, baseURL, state, { personTargetFeature: '1' });
    await page.click('[data-tab="people"]');
    for (const label of ['Mute 10m', 'Mute 24h', 'Kick', 'Ban', 'Purge lines'])
        await expect(page.locator('[data-users]').getByRole('button', { name: label, exact: true })).toBeDisabled();
    await expect(page.locator('[data-bans]').getByRole('button', { name: 'Unban this rule', exact: true })).toBeDisabled();
    await page.click('[data-tab="queue"]');
    await page.locator('[data-reports]').getByRole('button', { name: 'Delete', exact: true }).click();
    await expect.poll(() => fixture.commands).toEqual([{ t: 'cmd', name: 'reportdelete', args: ['exact-message', 'f'.repeat(32)], ch: '#stalemate' }]);
});

test('mobile staff review distinguishes room and sitewide bans and waits for the matching room instance', async ({ page, baseURL }) => {
    await page.setViewportSize({ width: 375, height: 700 });
    const lobby = { name: '#stalemate', kind: 'lobby', keepRef: 'a'.repeat(32), modes: {} };
    const room = { name: '#jam-room', kind: 'jam', keepRef: 'b'.repeat(32), banCount: 1, title: 'Jam practice', modes: {} };
    const sitewide = { mask: 'dev:PrivateSiteRule', displayNick: 'SiteRule', reviewRef: 'c'.repeat(32), by: 'Reviewer', at: 1800000000000, reason: 'Sitewide rule' };
    const scoped = { ...sitewide, mask: 'dev:PrivateRoomRule', displayNick: 'RoomRule', reviewRef: 'd'.repeat(32), reason: 'Room-only rule' };
    const state = snapshot({ rooms: [lobby, room], bans: [sitewide] });
    const fixture = await openFixture(page, baseURL, state, { banReviewFeature: 1 });
    await page.click('[data-tab="people"]');
    await expect(page.getByRole('heading', { name: 'Sitewide bans', exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Room bans', exact: true })).toBeVisible();
    const picker = page.getByLabel('Room', { exact: true });
    const roomList = page.locator('[data-room-bans]');
    await picker.selectOption(room.keepRef);
    const request = { t: 'admin-refresh', ch: room.name, roomInstance: room.keepRef };
    await expect.poll(() => fixture.commands).toEqual([request]);
    fixture.reply({ t: 'admin-room-bans', ch: room.name, roomInstance: lobby.keepRef, bans: [scoped] });
    await expect(roomList.locator('li')).toHaveCount(0);
    fixture.reply({ t: 'admin-room-bans', ch: room.name, roomInstance: room.keepRef, bans: [scoped] });
    await expect(roomList).toContainText(scoped.reason);
    await expect(roomList).not.toContainText(scoped.mask);
    await expect(page.locator('[data-bans]')).not.toContainText(scoped.reason);
    const withinViewport = () => document.documentElement.scrollWidth <= window.innerWidth;
    expect(await page.evaluate(withinViewport)).toBe(true);
    await roomList.getByRole('button', { name: 'Unban this rule', exact: true }).click();
    const lift = { t: 'cmd', name: 'unban', args: [scoped.mask], ch: room.name, roomInstance: room.keepRef, banReviewRef: scoped.reviewRef };
    await expect.poll(() => fixture.commands).toEqual([request, lift]);
    // Leave the row available until the authoritative state changes.
    await expect(roomList.locator('li')).toHaveCount(1);
    fixture.publish({ ...state, rooms: [lobby, { ...room, banCount: 0 }] });
    await expect.poll(() => fixture.commands).toEqual([request, lift, request]);
    fixture.reply({ t: 'admin-room-bans', ch: room.name, roomInstance: room.keepRef, bans: [] });
    await expect(page.locator('[data-room-ban-status]')).toHaveText('No active bans in this room.');
    await expect(page.locator('[data-bans]')).toContainText(sitewide.reason);

    fixture.publish({ ...state, rooms: [lobby, { ...room, keepRef: 'e'.repeat(32) }] });
    await expect(picker).toHaveValue('');
    fixture.reply({ t: 'admin-room-bans', ch: room.name, roomInstance: room.keepRef, bans: [scoped] });
    await expect(roomList.locator('li')).toHaveCount(0);
    await page.locator('[data-bans]').getByRole('button', { name: 'Unban this rule', exact: true }).click();
    await expect.poll(() => fixture.commands).toEqual([request, lift, request, {
        t: 'cmd', name: 'unban', args: [sitewide.mask], ch: lobby.name, roomInstance: lobby.keepRef, banReviewRef: sitewide.reviewRef
    }]);
    fixture.close();
    await expect(page.locator('[data-panel]')).toBeHidden();
    await expect(page.locator('[data-room-ban-status]')).toBeEmpty();
    await expect(picker.locator('option')).toHaveCount(1);
    await expect(page.locator('[data-bans] li')).toHaveCount(0);
});

test('reporter-selected safety concerns lead the queue and retain the same report actions', async ({ page, baseURL }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    const older = { id: 'mordinary', ch: '#stalemate', from: 'Visitor', text: 'Synthetic first report', count: 1, context: [] };
    const priority = { ...older, id: 'mpriority', text: 'Synthetic safety report', safetyConcern: true };
    const fixture = await openFixture(page, baseURL, snapshot({ reports: [older, priority] }));
    const reports = page.locator('[data-reports] > li');
    await expect(reports.first()).toContainText('Safety concern flagged by a reporter');
    await expect(reports.first()).toContainText(priority.text);
    await expect(reports.last()).toContainText(older.text);
    await reports.first().getByRole('button', { name: 'Dismiss', exact: true }).click();
    await expect.poll(() => fixture.commands).toEqual([{ t: 'cmd', name: 'dismiss', args: ['mpriority'], ch: '#stalemate' }]);
    expect(fixture.providerRequests).toEqual([]);
});

for (const width of [320, 375]) {
    test(`long evidence keeps report and held actions inside a ${width}px panel`, async ({ page, baseURL }) => {
        await page.setViewportSize({ width, height: 700 });
        const continuous = 'a'.repeat(195);
        await openFixture(page, baseURL, snapshot({
            reports: [{ id: 'mreport', from: 'Reporter', ch: '#stalemate', text: continuous,
                context: ['Context · ' + continuous], safetyConcern: true }],
            held: [{ id: 'mheld', from: 'Speaker', ch: '#stalemate', text: continuous, reason: 'filter' }]
        }));
        const report = page.locator('[data-reports] > li');
        const held = page.locator('[data-held] > li');
        await expect(report).toBeVisible();
        await expect(held).toBeVisible();
        const fits = () => page.evaluate(() => [
            document.body.scrollWidth, document.documentElement.scrollWidth,
            ...Array.from(document.querySelectorAll('[data-reports] li, [data-held] li, [data-queue-action]'),
                item => Math.ceil(item.getBoundingClientRect().right))
        ].every(right => right <= window.innerWidth));
        await expect.poll(fits).toBe(true);
        const dismiss = report.getByRole('button', { name: 'Dismiss', exact: true });
        await dismiss.focus();
        await expect(dismiss).toBeFocused();
        await expect(dismiss).toBeInViewport();
    });
}

test('staff see early capacity, a real refusal, and storage failure with AI disabled', async ({ page, baseURL }) => {
    const report = { id: 'mops', ch: '#stalemate', from: 'Visitor', text: 'Synthetic report', count: 1, context: [] };
    const reports = Array.from({ length: 9 }, (_, index) => ({ ...report, id: 'mops' + index }));
    const state = { reportQueueCapacity: 10, heldQueueCapacity: 1, reports,
        held: [{ id: 'mheldfixture', ch: '#stalemate', from: 'Visitor', text: 'Synthetic hold', reason: 'filter' }],
        aiModeration: { enabled: false, state: 'disabled', evidenceStorage: 'degraded' },
        lastReportCapacityRefusalAt: 1800000000000 };
    const fixture = await openFixture(page, baseURL, snapshot(state));
    await expect(page.locator('[data-report-capacity]')).toContainText('9 of 10 report slots are filled');
    await expect(page.locator('[data-report-refusal] time')).toHaveAttribute('datetime', '2027-01-15T08:00:00.000Z');
    await expect(page.locator('[data-moderation-storage]')).toBeVisible();
    await expect(page.locator('[data-held-capacity]')).toContainText('New holds can replace its oldest entries.');
    await expect(page.locator('[data-ai-state]')).toHaveText('AI review is off');

    fixture.publish(snapshot({ ...state, reports: [report], held: [], aiModeration: { evidenceStorage: 'ready' } }));
    await expect(page.locator('[data-report-capacity]')).toBeHidden();
    await expect(page.locator('[data-held-capacity]')).toBeHidden();
    await expect(page.locator('[data-moderation-storage]')).toBeHidden();
    await expect(page.locator('[data-report-refusal]')).toContainText('A report was refused because the queue was full');
    fixture.close();
    await expect(page.locator('[data-report-refusal]')).toBeEmpty();
    expect(fixture.commands).toEqual([]);
});

test('Stats identify deterministic filter activity using the saved reason counts', async ({ page, baseURL }) => {
    const state = snapshot();
    state.stats.mod = { 'filter:threat': 3, 'filter:link': 2, 'filter:personal-info': 1 };
    const fixture = await openFixture(page, baseURL, state);
    await page.locator('[data-tab="stats"]').click();
    const totals = page.locator('[data-modsum]');
    await expect(totals.locator('.kpi').filter({ hasText: 'filter blocks' }).locator('b')).toHaveText('6');
    await expect(totals.locator('.kpi').filter({ hasText: 'threat patterns blocked' }).locator('b')).toHaveText('3');
    await expect(totals.locator('.kpi').filter({ hasText: 'link rule blocks' }).locator('b')).toHaveText('2');
    await expect(totals).not.toContainText('spam patterns blocked');
    expect(fixture.providerRequests).toEqual([]);
});
