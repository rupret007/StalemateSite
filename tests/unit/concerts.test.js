import { it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { render, calendar, validate } = require('../../scripts/concerts.cjs');
const gig = { id: 'fixture-one', title: 'Test set', start: '2030-07-12T19:00-05:00',
    venue: 'Example Hall', address: '100 Test Lane, Example, TX', doors: '2030-07-12T18:30-05:00',
    updated: '2030-01-01T12:00-06:00', revision: 0, status: 'confirmed', tickets: 'https://tickets.invalid/show' };
it('keeps both pages synchronized and test data out of the public list', () => {
    const list = require('../../scripts/concerts.json');
    for (const show of list) {
        expect(show.id).not.toMatch(/^fixture-/);
        expect(show.tickets || '').not.toMatch(/\.invalid\b/);
    }
    for (const page of ['index.html', 'qr/index.html']) {
        const html = readFileSync(page, 'utf8');
        expect(render(html, list) === html).toBe(true);
        const filled = render(html, [{ ...gig, title: '$& <test> "song"' }]);
        expect(filled).toContain('$&amp; &lt;test&gt; &quot;song&quot;');
        expect(render(filled, list) === html).toBe(true);
    }
});
it('preserves Chicago instants, including ambiguous fall times and unknown ends', () => {
    for (const [start, stamp] of [
        ['2030-07-12T19:00-05:00','20300713T000000Z'],
        ['2030-01-12T19:00-06:00','20300113T010000Z'],
        ['2030-11-03T01:30-05:00','20301103T063000Z'],
        ['2030-11-03T01:30-06:00','20301103T073000Z']
    ]) {
        const { doors, ...base } = gig;
        const file = calendar(validate([{ ...base, start }])[0]);
        expect(file).toContain('DTSTART:' + stamp);
        expect(file).not.toContain('DTEND');
        expect(file.replace(/\r\n /g, '')).toContain('End time unconfirmed.');
    }
});
it('keeps the local end date and its own offset in saved notes alongside the exact end instant', () => {
    const { doors, ...base } = gig;
    for (const [start, end, localEnd, utcEnd] of [
        ['2030-07-12T19:00-05:00', '2030-07-13T00:30-05:00', /Jul 13.*12:30 AM CDT$/, '20300713T053000Z'],
        ['2030-01-12T19:00-06:00', '2030-01-13T00:00-06:00', /Jan 13.*12:00 AM CST$/, '20300113T060000Z'],
        ['2030-11-03T01:30-05:00', '2030-11-03T01:30-06:00', /Nov 3.*1:30 AM CST$/, '20301103T073000Z'],
        ['2030-03-10T01:30-06:00', '2030-03-10T03:30-05:00', /Mar 10.*3:30 AM CDT$/, '20300310T083000Z']
    ]) {
        const event = calendar(validate([{ ...base, start, end }])[0]).replace(/\r\n /g, '');
        const notes = event.split('DESCRIPTION:')[1].split('\r\n')[0].split('\\n');
        expect(notes.filter(line => line.startsWith('End time: '))).toEqual([expect.stringMatching(localEnd)]);
        expect(event).toContain('DTEND:' + utcEnd + '\r\n');
        expect(event).not.toContain('End time unconfirmed.');
    }
});

it('uses a stable identifier and folds long calendar text at UTF-8 boundaries', () => {
    const file = calendar({ ...gig, title: 'É'.repeat(120) + ', set; 2', revision: 1,
        end: '2030-07-13T00:30-05:00' });
    expect(file).toContain('UID:fixture-one@');
    expect(file).toContain('SEQUENCE:1');
    expect(file).toContain('DTEND:20300713T053000Z');
    expect(file.replace(/\r\n /g, '')).toContain('É'.repeat(120) + '\\, set\\; 2');
    for (const line of file.split('\r\n')) expect(Buffer.byteLength(line)).toBeLessThanOrEqual(75);
});
it('rejects ambiguous data, time errors, unsafe links and duplicate shows before writing', () => {
    expect(() => validate([gig, gig])).toThrow();
    for (const patch of [{ start: '2030-03-10T02:30-06:00' }, { start: '2030-07-12T19:00-06:00' },
        { updated: '2030-02-30T12:00-06:00' }, { end: gig.start }, { doors: '2030-07-12T20:00-05:00' },
        { private: 'no' }, { status: 'tentative' }, { status: 'rescheduled', revision: 1 },
        { id: '../bad' }, { tickets: 'javascript:void(0)' }, { tickets: 'https://user@tickets.invalid' }])
        expect(() => validate([{ ...gig, ...patch }])).toThrow();
});

it('keeps local show details offline without changing the scheduled instant or exporting ticket queries', () => {
    const show = { ...gig, status: 'rescheduled', revision: 2, previousStart: '2030-01-12T19:00-06:00',
        admission: 'All ages, $8; café \\ ' + '🎸'.repeat(38), tickets: 'https://tickets.invalid/show?ref=example' };
    const file = calendar(validate([show])[0]);
    const event = file.replace(/\r\n /g, '');
    const notes = event.split('DESCRIPTION:')[1].split('\r\n')[0].split('\\n');
    expect(notes[0]).toMatch(/^Set time: .*Jul 12.*7:00 PM CDT/);
    expect(notes).toContainEqual(expect.stringMatching(/^Doors: .*6:30 PM CDT/));
    expect(notes).toContainEqual(expect.stringMatching(/^Rescheduled from .*Jan 12.*7:00 PM CST/));
    expect(notes).toContain('Admission: All ages\\, $8\\; café \\\\ ' + '🎸'.repeat(38));
    expect(notes.at(-1)).toContain('/#concert-fixture-one');
    expect(event).not.toContain('tickets.invalid');
    expect(event).toContain('DTSTART:20300713T000000Z');
    expect(event).not.toContain('DTSTART:20300113');
    for (const line of file.split('\r\n')) expect(Buffer.byteLength(line)).toBeLessThanOrEqual(75);
    const ordinary = calendar(gig);
    expect(ordinary).not.toMatch(/Admission:|Rescheduled from/);
    expect(() => calendar({ ...show, status: 'cancelled' })).toThrow(/Cancelled/);
});

it('keeps the concert publishing guide readable as Markdown', () => {
    const guide = readFileSync('docs/concerts.md', 'utf8');
    expect(guide).not.toContain('\\n');
    expect(guide).toMatch(/\r?\n$/);
});
