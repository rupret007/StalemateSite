// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { checkText } from '../../hangout-worker/src/filter.mjs';
import { soakSchedule } from '../../scripts/measure-hangout-local.mjs';

describe('local sustained chat measurement', () => {
    it('keeps the real filter enabled and avoids the blocked label from minute 742', () => {
        expect(checkText('Loopback marker soak lobby abo').verdict).toBe('block');
        const schedule = soakSchedule(1440, true);
        expect(schedule).toHaveLength(1440);
        expect(schedule[742]).toEqual({ lobby: 'soak lobby tick0742', room: 'soak room tick0742' });
        expect(schedule[1439].room).toBe('soak room tick1439');
        expect(new Set(schedule.flatMap(({ lobby, room }) => [lobby, room])).size).toBe(2880);
    });

    it('only prepares messages for the requested channels and duration', () => {
        expect(soakSchedule(0, true)).toEqual([]);
        expect(soakSchedule(1, false)).toEqual([{ lobby: 'soak lobby tick0000', room: null }]);
    });
});
