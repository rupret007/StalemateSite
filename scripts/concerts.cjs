// Public facts only. Run npm run shows after editing scripts/concerts.json.
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const band = 'Stalemate';
const host = 'stalemate.band';
const zone = 'America/Chicago';
const clock = new Intl.DateTimeFormat('en-GB', {
    timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
});
const pretty = new Intl.DateTimeFormat('en-US', {
    timeZone: zone, year: 'numeric', month: 'short', day: 'numeric', weekday: 'short',
    hour: 'numeric', minute: '2-digit', timeZoneName: 'short'
});
/**
 * @typedef {{id:string, title:string, venue:string, address:string, start:string,
 *   updated:string, status:'confirmed'|'rescheduled'|'cancelled', revision:number,
 *   end?:string, doors?:string, previousStart?:string, admission?:string, tickets?:string}} Concert
 */
/** @param {unknown} ok @param {string} message @returns {asserts ok} */
function check(ok, message) {
    if (!ok) throw new Error(message);
}
/** @param {string} value */
function instant(value) {
    check(typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d-0[56]:00$/.test(value),
        'Expected a Chicago date and time with an explicit offset');
    const ms = Date.parse(value);
    check(Number.isFinite(ms), 'Invalid instant');
    const p = Object.fromEntries(clock.formatToParts(ms).map(x => [x.type, x.value]));
    check(p.year + '-' + p.month + '-' + p.day + 'T' + p.hour + ':' + p.minute === value.slice(0, 16),
        'Impossible Chicago time or wrong UTC offset: ' + value);
    return ms;
}
/** @param {unknown} shows @returns {Concert[]} */
function validate(shows) {
    check(Array.isArray(shows), 'Expected an array');
    const ids = new Set();
    const keys = ['id', 'title', 'venue', 'address', 'start', 'doors', 'end', 'status',
        'previousStart', 'admission', 'tickets', 'revision', 'updated'];
    for (const show of shows) {
        check(show && typeof show === 'object', 'Invalid show');
        for (const [k, v] of Object.entries(show)) {
            check(keys.includes(k), 'Unexpected field ' + k);
            if (k !== 'revision') check(typeof v === 'string' && v.trim() === v && v.length > 0 &&
                v.length <= 240 && !/[\u0000-\u001f\u007f]/.test(v), 'Invalid ' + k);
        }
        for (const k of ['id','title','venue','address','start','status','updated']) check(show[k], 'Missing ' + k);
        check(/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(show.id) && show.id.length <= 60 && !ids.has(show.id), 'Invalid or duplicate id');
        ids.add(show.id);
        check(['confirmed','rescheduled','cancelled'].includes(show.status), 'Invalid status');
        check(Number.isInteger(show.revision) && show.revision >= 0 && show.revision <= 2147483647, 'Invalid revision');
        check(show.status === 'confirmed' || show.revision > 0, 'Increment the revision');
        instant(show.updated);
        const start = instant(show.start);
        if (show.doors) check(instant(show.doors) <= start, 'Doors after set');
        if (show.end) check(instant(show.end) > start, 'End must follow set');
        if (show.status === 'rescheduled') check(show.previousStart && instant(show.previousStart) !== start, 'Supply the previous set time');
        else check(!show.previousStart, 'previousStart only applies to rescheduled shows');
        if (show.tickets) {
            const u = new URL(show.tickets);
            check(u.protocol === 'https:' && !u.username && !u.password && !/\s/.test(show.tickets),
                'Use a public HTTPS ticket URL');
        }
    }
    return [...shows].sort((a,b) => instant(a.start) - instant(b.start));
}

/** @param {string} s */
const esc = s => s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
/** @param {string} value */
const stamp = value => new Date(instant(value)).toISOString().replace(/[-:]/g, '').replace('.000', '');
/** @param {string} s */
const text = s => s.replace(/[\\;,]/g, c => '\\' + c);
/** @param {Concert} s */
const permalink = s => 'https://' + host + '/#concert-' + s.id;
/** @param {string} line */
function fold(line) {
    let result = '', bytes = 0;
    for (const c of line) {
        const size = Buffer.byteLength(c);
        if (bytes + size > 75) {
            result += '\r\n ';
            bytes = 1;
        }
        result += c;
        bytes += size;
    }
    return result;
}
/** @param {Concert} s */
function calendar(s) {
    check(s.status !== 'cancelled', 'Cancelled shows have no download');
    return [
        'BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//' + band + '//Concerts//EN','BEGIN:VEVENT',
        'UID:' + s.id + '@' + host, 'SEQUENCE:' + s.revision, 'DTSTAMP:' + stamp(s.updated),
        'DTSTART:' + stamp(s.start), ...(s.end ? ['DTEND:' + stamp(s.end)] : []),
        'SUMMARY:' + text(band + ' — ' + s.title), 'LOCATION:' + text(s.venue + ', ' + s.address),
        'DESCRIPTION:' + [
            'Set time: ' + pretty.format(instant(s.start)),
            s.doors ? 'Doors: ' + pretty.format(instant(s.doors)) : '',
            s.admission ? 'Admission: ' + s.admission : '',
            s.previousStart ? 'Rescheduled from ' + pretty.format(instant(s.previousStart)) : '',
            s.end ? 'End time: ' + pretty.format(instant(s.end)) : 'End time unconfirmed.',
            'Check for changes: ' + permalink(s)
        ].filter(Boolean).map(text).join('\\n'),
        'URL:' + permalink(s), 'END:VEVENT','END:VCALENDAR',''
    ].map(fold).join('\r\n');
}

/** @param {Concert} s */
function destinations(s) {
    return ['https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent(s.venue + ', ' + s.address),
        ...(s.tickets ? [new URL(s.tickets).href] : [])];
}
/** @param {Concert} s */
function card(s) {
    const cancelled = s.status === 'cancelled';
    /** @param {string} value */
    const when = value => '<time datetime="' + value + '">' + pretty.format(instant(value)) + '</time>';
    const title = esc(s.title);
    const name = title + ', ' + pretty.format(instant(s.start)) + ', ' + esc(s.venue);
    const [map, tickets] = destinations(s);
    /** @param {string} label @param {string} url */
    const link = (label, url) => '<a href="' + esc(url) + '" target="_blank" rel="noopener noreferrer" aria-label="' +
        label + ' for ' + name + ' (new tab)">' + label + ' ↗</a>';
    const state = cancelled ? 'Cancelled' : s.previousStart ? 'Rescheduled' : 'Set time';
    const actions = cancelled ? '' : [
        '<template data-gig-actions>',
        tickets ? link('Tickets', tickets) : '',
        link('Directions', map),
        '<button type="button" data-copy-address="' + esc(s.address) + '" aria-label="Copy address for ' + name + '">Copy address</button>',
        '<a href="data:text/calendar;charset=utf-8,' + encodeURIComponent(calendar(s)) +
            '" download="' + s.id + '.ics" aria-label="Add to calendar for ' + name + '">Add to calendar</a>',
        '<details><summary aria-label="Countdown for ' + name + '">Countdown</summary><span role="timer"></span></details>',
        '</template>'
    ].join('');
    return [
        '<article id="concert-' + s.id + '" tabindex="-1" data-concert data-start="' + s.start + '" data-end="' +
            (s.end || '') + '" data-status="' + s.status + '">',
        '<strong data-gig-phase>' + state + '</strong>',
        '<h3>' + title + '</h3>',
        '<p>' + (cancelled ? 'Original set' : 'Set') + ' · ' + when(s.start) + (s.end ? ' – ' + when(s.end) : '') + '</p>',
        s.previousStart ? '<p>Previously ' + when(s.previousStart) + '</p>' : '',
        '<p>' + esc(s.venue) + ' · ' + esc(s.address) + '</p>',
        !cancelled && s.doors ? '<p>Doors · ' + when(s.doors) + '</p>' : '',
        !cancelled && s.admission ? '<p data-admission>' + esc(s.admission) + '</p>' : '',
        '<div class="gig-actions">' + actions,
        '<button type="button" hidden data-gig-copy="' + permalink(s) + '" aria-label="Copy link for ' + name + '">Copy link</button>',
        '<span role="status"></span></div></article>'
    ].filter(Boolean).join('\n');
}

/** @param {string} html @param {unknown} shows */
function render(html, shows) {
    const list = validate(shows);
    const region = /<!-- concerts:start -->[\s\S]*?<!-- concerts:end -->/g;
    check(html.match(region)?.length === 1, 'Expected one concert region');
    const block = list.length ? '<section class="page-shell gig-list" aria-labelledby="gig-heading">\n' +
        '<h2 id="gig-heading" tabindex="-1">Live dates</h2>\n' + list.map(card).join('\n') + '\n</section>' : '';
    return html.replace(region, () => '<!-- concerts:start -->\n' + (block ? block + '\n' : '') + '<!-- concerts:end -->');
}
if (require.main === module) {
    const shows = require('./concerts.json');
    const pages = ['index.html','qr/index.html'].map(file => {
        const pathName = path.join(root, file);
        const source = fs.readFileSync(pathName, 'utf8');
        return { pathName, source, output: render(source, shows) };
    });
    for (const { pathName, source, output } of pages) {
        if (source === output) continue;
        check(!process.argv.includes('--check'), 'Run npm run shows to update ' + pathName);
        fs.writeFileSync(pathName, output);
    }
}
module.exports = { render, validate, calendar, destinations };
