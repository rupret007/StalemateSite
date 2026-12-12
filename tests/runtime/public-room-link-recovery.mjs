import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { chromium, devices, expect } from '@playwright/test';
import { openDemoFixture } from './support/open-demo-fixture.mjs';

// Run against the packaged open Worker with npm run package:beta first.
const app = fileURLToPath(new URL('../../', import.meta.url));
const fixture = await openDemoFixture(app, true);
let browser;

try {
    const origin = (await fixture.ready).origin;
    browser = await chromium.launch();
    async function openVisitor(phone) {
        const context = await browser.newContext({
            ...(phone ? { ...devices['Pixel 7'], viewport: { width: 320, height: 568 } } : {}),
            ignoreHTTPSErrors: true,
        });
        await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
        return context.newPage();
    }

    async function join(page, link, nick) {
        await page.goto(link);
        await page.getByLabel('Your nickname').fill(nick);
        await page.locator('[data-enter]').click();
        await expect(page.locator('[data-connection]')).toHaveText('Connected');
    }

    const host = await openVisitor(false);
    const guest = await openVisitor(true);
    const inviteResults = [];
    guest.on('websocket', socket => socket.on('framereceived', ({ payload }) => {
        if (typeof payload !== 'string') return;
        const result = JSON.parse(payload);
        if (result.t === 'room-invite-result') inviteResults.push(result);
    }));
    const room = '#room-link-recovery';
    const context = page => page.locator('[data-chat-context]');
    await join(host, origin + '/?via=rad-dad', 'LinkRecoveryHost');

    async function createAndShare() {
        await host.getByRole('button', { name: 'Hang Out', exact: true }).click();
        await host.locator('[data-channel-name]').fill(room.slice(1));
        await host.locator('[data-channel-form] button[type=submit]').click();
        await expect(context(host)).toHaveText(room);
        const skip = host.locator('[data-new-room-invite-skip]');
        if (await skip.isVisible()) await skip.click();
        await host.locator('[data-room-share]').click();
        const share = host.getByRole('dialog', { name: 'Invite to this room' });
        const link = new URL(await share.getByRole('textbox', { name: 'Room invite link' }).inputValue());
        await share.getByRole('button', { name: 'Done', exact: true }).click();
        return link;
    }

    const oldLink = await createAndShare();
    await host.getByRole('button', { name: /Host tools/ }).click();
    host.once('dialog', dialog => dialog.accept());
    await host.getByRole('button', { name: 'Close room', exact: true }).click();
    await expect(context(host)).toHaveText('#lobby');
    const newLink = await createAndShare();
    const ref = link => new URLSearchParams(link.hash.slice(1)).get('ref');
    assert.match(ref(oldLink), /^[a-f0-9]{32}$/);
    assert.match(ref(newLink), /^[a-f0-9]{32}$/);
    assert.notEqual(ref(newLink), ref(oldLink));
    assert.equal(oldLink.searchParams.get('via'), 'rad-dad');

    await join(guest, oldLink.href, 'LinkRecoveryGuest');
    await expect(context(guest)).toHaveText('#lobby');
    await expect(guest.locator('[data-tabs] [data-channel-key="' + room + '"]')).toHaveCount(0);
    const notice = guest.getByRole('region', { name: 'Room invitation' });
    await expect(notice.getByRole('status')).toContainText('This room link is no longer available.');
    assert.equal(inviteResults.find(result => result.ref === ref(oldLink))?.available, false);
    const browse = notice.getByRole('button', { name: 'Browse open rooms', exact: true });
    assert.ok(await guest.locator('[data-toast]').isHidden(), 'the correlated expiry only uses the persistent status');
    assert.ok(await browse.evaluate(button => {
        const rect = button.getBoundingClientRect();
        const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
        return button.contains(hit);
    }), 'Browse receives a tap immediately');
    await expect(browse).toBeInViewport({ ratio: 1 });
    assert.ok((await browse.boundingBox()).height >= 44);
    await expect(browse).toBeFocused();
    await expect(notice.getByRole('button', { name: 'Retry join' })).toBeHidden();
    await expect(guest.locator('[data-buffer]')).not.toContainText(/while you signed in|This room link is no longer available/);
    await expect(guest).toHaveURL(url => url.hash === '');
    await guest.keyboard.press('Enter');
    await expect(guest.locator('[data-room-directory-title]')).toBeFocused();
    await expect(guest.getByRole('searchbox', { name: 'Find a room' })).toBeInViewport({ ratio: 1 });
    await expect(notice).toBeHidden();
    await expect(context(guest)).toHaveText('#lobby');

    await join(guest, newLink.href, 'LinkRecoveryReturn');
    await expect(context(guest)).toHaveText(room);
    await expect(notice).toBeHidden();

    await host.locator('[data-nicks] button.nick').filter({ hasText: /^LinkRecoveryReturn$/ }).click();
    await host.locator('dialog[data-sheet]').getByRole('button', { name: 'Kick', exact: true }).click();
    await expect(context(guest)).toHaveText('#lobby');
    await guest.evaluate(hash => { location.hash = hash; }, newLink.hash);
    await expect(guest.locator('[data-buffer]')).toContainText('recently. Give it a few minutes.');
    const refused = () => inviteResults.find(result => result.ref === ref(newLink) && !result.accepted);
    await expect.poll(refused).toBeTruthy();
    assert.ok(!Object.hasOwn(refused(), 'available'), 'a valid-ref refusal carries no room availability field');
    await expect(guest).toHaveURL(url => url.hash === '');
    await expect(notice).toBeHidden();
    await expect(context(guest)).toHaveText('#lobby');
    console.log('Expired links offer focused browse, replacement links join, and valid-ref refusals keep their specific message.');
} finally {
    await browser?.close();
    await fixture.dispose();
}
