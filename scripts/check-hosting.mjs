import { randomUUID } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const hosts = {
    band: 'https://stalemate.band/',
    pages: 'https://rupret007.github.io/StalemateSite/'
};
const brand = 'Stalemate';

// Only ordinary public pages and an intentionally harmless sentinel.
// Never follow a redirect, log a response body or trust a server-supplied message.
export async function checkHosting(target, request = fetch) {
    if (!Object.hasOwn(hosts, target)) throw new Error('Expected band or pages');
    const missing = 'missing-' + randomUUID() + '/check';
    const rows = [];
    for (const [label, path, status] of [
        ['Home', '', 200],
        ['Recovery document', '404.html', 200],
        ['Unknown link', missing, 404],
        ['Excluded fixture', 'docs/hosting-check.txt', 404]
    ]) {
        for (const method of ['GET', 'HEAD']) {
            let result = 'request failed';
            let ok = false;
            try {
                const response = await request(new URL(path, hosts[target]), {
                    method, redirect: 'manual', credentials: 'omit', signal: AbortSignal.timeout(8000)
                });
                result = String(response.status);
                ok = response.status === status && !response.headers.has('location');
                if (method === 'GET' && ok && label !== 'Excluded fixture') {
                    const html = await response.text();
                    const title = label === 'Home' ? '<title>' + brand : '<title>Page not found | ' + brand + '</title>';
                    ok = html.includes(title) && (label === 'Home' || html.includes('fresh invite'));
                    if (!ok) result += ' unexpected page';
                } else {
                    await response.body?.cancel();
                }
            } catch {
                ok = false;
                result = 'request failed';
            }
            rows.push({ label, method, result, ok });
        }
    }
    return rows;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const target = process.argv[2];
    const rows = await checkHosting(target);
    const passed = rows.every(row => row.ok);
    const report = [
        '### ' + hosts[target] + ' hosting check — ' + (passed ? 'passed' : 'needs attention'),
        ...rows.map(row => '- ' + (row.ok ? 'OK' : 'FAIL') + ' ' + row.method + ' ' + row.label + ' (' + row.result + ')'),
        '', 'This checks the public response, not which server layer produced it.', ''
    ].join('\n');
    console.log(report);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, report + '\n');
    if (!passed) {
        if (target === 'band' && process.argv[3] === '--report-only') {
            console.log('::warning::Custom domain hosting check failed. See the run summary and docs/HOSTING.md.');
        } else {
            process.exitCode = 1;
        }
    }
}
