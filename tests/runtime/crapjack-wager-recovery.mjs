import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { chromium, devices, expect, webkit } from '@playwright/test';
import { openDemoFixture } from './support/open-demo-fixture.mjs';

const app = fileURLToPath(new URL('../../', import.meta.url));
const phone = process.argv.includes('--webkit');
const engine = phone ? webkit : chromium;
const fixture = await openDemoFixture(app, true);
let browser;

try {
    const origin = (await fixture.ready).origin;
    browser = await engine.launch();
    async function freshPage() {
        const context = await browser.newContext({
            ...(phone ? devices['iPhone SE (3rd gen)'] : {}),
            viewport: { width: 320, height: 568 },
            ignoreHTTPSErrors: true
        });
        await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
        return context.newPage();
    }

    const host = await freshPage();
    await host.goto(origin + '/multiplayer/?via=stalemate&table=turdjack');
    await host.getByLabel('Your nickname').fill('WagerHost');
    await host.getByRole('button', { name: 'I’m 13+ · Start game' }).click();
    await host.getByRole('button', { name: 'Invite players', exact: true }).click();
    await host.getByRole('dialog', { name: 'Invite a guest' }).getByRole('button', { name: 'Share room link', exact: true }).click();
    const address = host.getByRole('dialog', { name: 'Invite to this room' });
    const room = new URL(await address.getByRole('textbox', { name: 'Room invite link' }).inputValue());
    assert.equal(room.origin, origin);
    assert.equal(new URLSearchParams(room.hash.slice(1)).get('table'), 'turdjack');
    await address.getByRole('button', { name: 'Done', exact: true }).click();
    await host.getByRole('button', { name: 'Open Crapjack table' }).click();

    const guest = await freshPage();
    await guest.goto(room.href);
    await guest.getByLabel('Your nickname').fill('WagerGuest');
    await guest.locator('[data-enter]').click();
    await guest.getByRole('button', { name: 'Join Seat 2', exact: true }).click();
    await host.getByRole('button', { name: 'Start table', exact: true }).click();

    const chips = guest.getByLabel('Play chips', { exact: true });
    const hostChips = host.getByLabel('Play chips', { exact: true });
    const ready = guest.getByRole('button', { name: 'Ready', exact: true });
    const update = guest.getByRole('button', { name: 'Update wager', exact: true });
    const hostTable = host.locator('[data-jack-table]');
    const guestTable = guest.locator('[data-jack-table]');
    const guestSeat = host.getByRole('list', { name: 'Table seats' }).getByRole('listitem').nth(1);

    async function restoreWager(value) {
        await guest.reload();
        await guest.locator('[data-enter]').click();
        await expect(guestTable).toHaveAttribute('data-phase', 'wager');
        await expect(update).toBeEnabled();
        await expect(chips).toHaveValue(value);
    }

    await chips.selectOption('20');
    await ready.press('Enter');
    await expect(guestSeat).toHaveText('Seat 2 · 20 chips');
    await restoreWager('20');

    await chips.selectOption('0');
    await update.press('Enter');
    await expect(guestSeat).toHaveText('Seat 2 · Sitting out');
    await restoreWager('0');

    // A second seat can update the table without dealing while everyone sits out.
    await chips.selectOption('50');
    await hostChips.selectOption('0');
    await host.getByRole('button', { name: 'Ready', exact: true }).press('Enter');
    await expect(guest.locator('[data-jack-status]')).toContainText('Everyone sat out');
    await expect(chips).toHaveValue('50');
    await expect(guestSeat).toHaveText('Seat 2 · Sitting out');

    await update.press('Enter');
    await expect(hostTable).toHaveAttribute('data-phase', /^(insurance|play|settled)$/);
    if (await hostTable.getAttribute('data-phase') === 'insurance') {
        await guest.getByRole('button', { name: 'Decline insurance', exact: true }).press('Enter');
        await expect(hostTable).toHaveAttribute('data-phase', /^(play|settled)$/);
    }
    if (await hostTable.getAttribute('data-phase') === 'play') {
        await guest.getByRole('button', { name: 'Stand', exact: true }).press('Enter');
    }
    await expect(hostTable).toHaveAttribute('data-phase', 'settled');
    await expect(guestSeat).toContainText('50 chips');
    await guest.getByRole('button', { name: 'Next round', exact: true }).press('Enter');
    await expect(guest.locator('[data-jack-status]')).toContainText('Round 2');
    await expect(ready).toBeEnabled();
    await expect(update).toHaveCount(0);
    await expect(chips).toHaveValue('50');
    console.log('PASS Crapjack restores a confirmed wager and Sit out, preserves a draft, and starts the next round ready for a new wager.');
} finally {
    try { await browser?.close(); }
    finally { await fixture.dispose(); }
}
