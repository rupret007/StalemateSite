// @vitest-environment node
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { expect, it } from 'vitest';
const html = readFileSync('index.html', 'utf8');
it('keeps venue directions and no longer offers the October calendar file', () => {
    const dom = new JSDOM(html);
    expect(dom.window.document.querySelector('[data-track="show-calendar"]')).toBeNull();
    expect(html).not.toContain('stalemate-rockin-october-2026.ics');
    const maps = new URL(dom.window.document.querySelector('[data-track="show-directions"]').href);
    expect(maps.origin + maps.pathname).toBe('https://www.google.com/maps/dir/');
    expect(maps.searchParams.get('api')).toBe('1');
    expect(maps.searchParams.get('destination')).toContain('8604 Preston Rd Suite 100, Plano TX 75024');
    dom.window.close();
});
