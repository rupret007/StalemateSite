// The lobby supplies admitted subjects and authorizes every read and command.
// This table assigns seats and preserves a distinct view for each viewer.
export function createGameNightTable({
    name, version, Match, sides, finished, project, create = (id, now) => new Match(id, now), manualStart = false, minSeats = sides.length,
    mode, computerSeats = {}, replaceDepartures = false
}) {
    const first = sides[0], twoSeats = sides.length === 2;
    const subjectValid = value => typeof value === 'string' && !!value;
    return class GameNightTable {
        #seats;
        #match = null;
        #votes = [];
        // Arrival order of people who found a full table. The next game seats them.
        #next = [];
        #id;
        #tableId;
        #host;
        // Redeemed guest links remain tied to the host who opened this table.
        #inviteHost;
        #requireGuestTableId = false;
        #closed = false;

        constructor(id, host, tableId = id) {
            if (typeof id !== 'string' || !/^[a-zA-Z0-9-]{5,80}$/.test(id) || !subjectValid(host)
                || typeof tableId !== 'string' || !/^[a-zA-Z0-9-]{5,80}$/.test(tableId)) {
                throw new TypeError('Invalid match or seat identity');
            }
            this.#id = id;
            this.#tableId = tableId;
            this.#host = host;
            this.#inviteHost = host;
            this.#seats = Object.fromEntries(sides.map(seat => [seat, seat === first ? host : null]));
        }

        static open(id, host, tableId, now, { requireGuestTableId = false } = {}) {
            const game = new GameNightTable(id, host, tableId);
            game.#requireGuestTableId = requireGuestTableId;
            if (!manualStart && sides.length === 1) game.#match = create(id, now);
            return game;
        }

        static restore(record) {
            if (record?.version !== version || record.mode !== mode || !record.seats
                || Object.entries(computerSeats).some(([seat, subject]) => record.seats[seat] !== subject)) {
                throw new TypeError('Invalid room match checkpoint');
            }
            const host = record.host === undefined ? record.seats[first] : record.host;
            const firstSubject = record.seats[first];
            if (!subjectValid(host) || !sides.some(seat => record.seats[seat] === host)) throw new TypeError('Invalid table host');
            const game = new GameNightTable(record.id, replaceDepartures && firstSubject === null ? host : firstSubject, record.tableId);
            if (replaceDepartures && firstSubject === null) game.#seats[first] = null;
            game.#host = host;
            if (replaceDepartures && record.inviteHost !== undefined) {
                if (!subjectValid(record.inviteHost)) throw new TypeError('Invalid table invitation host');
                game.#inviteHost = record.inviteHost;
            }
            game.#requireGuestTableId = record.requireGuestTableId === true;
            game.#closed = record.closed === true;
            for (const seat of sides.slice(1)) {
                const subject = record.seats[seat];
                if (subject === null) continue;
                if (!subjectValid(subject) || game.seat(subject)) throw new TypeError('Invalid match seats');
                game.#seats[seat] = subject;
            }
            const occupied = game.#occupied();
            if (record.match ? occupied.length < minSeats || record.match.id !== record.id
                : !manualStart && occupied.length === sides.length) throw new TypeError('Invalid match seats');
            if (record.match) {
                game.#match = Match.restore(record.match);
                if (manualStart && JSON.stringify(game.#match.players) !== JSON.stringify(occupied)) throw new TypeError('Invalid active seats');
                const votes = twoSeats ? (record.rematch ? [record.rematch] : []) : record.rematchVotes;
                if (finished(game.#match) && Array.isArray(votes) && votes.length <= occupied.length &&
                    new Set(votes).size === votes.length && votes.every(seat => occupied.includes(seat))) game.#votes = [...votes];
            }
            const queued = [];
            // Older flexible checkpoints contain an automatic queue. Only restore
            // entries that the player explicitly requested.
            const next = replaceDepartures ? record.nextGameOptIn : record.nextGame;
            if (next !== undefined) {
                if (!Array.isArray(next)) throw new TypeError('Invalid room match checkpoint');
                for (const subject of next) {
                    if (!subjectValid(subject) || queued.includes(subject) || queued.length >= 32) throw new TypeError('Invalid room match checkpoint');
                    if (!game.seat(subject)) queued.push(subject);
                }
            }
            game.#next = queued;
            return game;
        }

        #occupied() { return sides.filter(seat => this.#seats[seat]); }

        #rematchView() {
            return twoSeats ? { rematch: this.#votes[0] ?? null } : { rematchVotes: [...this.#votes] };
        }

        checkpoint() {
            return { version, id: this.#id, tableId: this.#tableId, host: this.#host, seats: { ...this.#seats, ...computerSeats }, match: this.#match?.checkpoint() ?? null,
                ...this.#rematchView(), ...(this.#inviteHost !== this.#host ? { inviteHost: this.#inviteHost } : {}),
                ...(this.#requireGuestTableId ? { requireGuestTableId: true } : {}),
                ...(this.#next.length ? { [replaceDepartures ? 'nextGameOptIn' : 'nextGame']: [...this.#next] } : {}),
                ...(this.#closed ? { closed: true } : {}), ...(mode ? { mode } : {}) };
        }

        get deadline() { return this.#closed ? null : this.#match?.deadline ?? null; }
        get closed() { return this.#closed; }
        get mode() { return mode; }
        get host() { return this.#host; }
        get inviteHost() { return this.#inviteHost; }
        get tableId() { return this.#tableId; }
        get requireGuestTableId() { return this.#requireGuestTableId; }
        // What a viewer who cannot see the board may still be told.
        get openMatch() {
            return this.#closed || !this.#match ? null : { id: this.#id, finished: !!finished(this.#match) };
        }
        get subjects() { return sides.map(seat => this.#seats[seat]).filter(Boolean); }

        seat(subject) {
            return subjectValid(subject) ? sides.find(seat => this.#seats[seat] === subject) ?? null : null;
        }

        guestSeats(id, host) {
            if (this.#closed || id !== this.#id || this.#match || this.#host !== host) return [];
            return sides.filter(seat => !this.#seats[seat]);
        }

        hasGuestSeat(id, host, reserved = 0) {
            return !this.#closed && id === this.#id && !this.#match && this.#host === host && this.#occupied().length + reserved < sides.length;
        }

        #full() { return !!this.#match || this.#occupied().length >= sides.length; }

        view(subject, now) {
            const seat = this.seat(subject);
            const upNext = !seat && this.#full() && this.#next.includes(subject);
            return {
                version, game: name, id: this.#id, tableId: this.#tableId, seat, waiting: !this.#match,
                hasOpenSeat: !this.#match && this.#occupied().length < sides.length,
                ...(upNext ? { upNext: true } : {}),
                ...(replaceDepartures && !upNext && this.#canQueue(subject) ? { canQueue: true } : {}),
                match: this.#match ? project(this.#match, seat, now, seat !== null && subject === this.#host) : null, ...this.#rematchView(),
                ...(!twoSeats || mode ? { occupied: this.#occupied() } : {}), ...(mode ? { mode } : {}),
                ...(manualStart ? { canStart: !this.#match && seat === first && this.#occupied().length >= minSeats } : {})
            };
        }

        #canQueue(subject) {
            return sides.length > 1 && !this.#closed && this.#full() && subjectValid(subject)
                && !this.seat(subject) && this.#next.length < 32;
        }

        enqueue(subject) {
            if (!this.#canQueue(subject) || this.#next.includes(subject)) return false;
            this.#next.push(subject);
            return true;
        }

        filterQueue(predicate) { this.#next = this.#next.filter(predicate); }

        // Leaving a table also withdraws any request for the next game.
        dequeue(subject) {
            if (!this.#next.includes(subject)) return false;
            this.#next = this.#next.filter(entry => entry !== subject);
            return true;
        }

        join(subject, id, now, requested, reserved = 0, heldSeats = []) {
            if (this.#closed || id !== this.#id || this.#match || !subjectValid(subject) || this.seat(subject) || this.#occupied().length + reserved >= sides.length) return false;
            const seat = twoSeats ? sides[1] : requested === 'next' ? sides.find(side => !this.#seats[side] && !heldSeats.includes(side)) : requested;
            if (!sides.includes(seat) || this.#seats[seat] || heldSeats.includes(seat)) return false;
            if (!manualStart && this.subjects.length === sides.length - 1) {
                this.#match = create(id, now, sides.filter(position => this.#seats[position] || position === seat));
            }
            this.#seats[seat] = subject;
            this.#next = this.#next.filter(entry => entry !== subject);
            return true;
        }

        start(subject, id, now) {
            const occupied = this.#occupied();
            if (!manualStart || id !== this.#id || this.#match || this.seat(subject) !== first || occupied.length < minSeats) return false;
            this.#match = create(id, now, occupied);
            return true;
        }

        releaseSeat(subject) {
            const seat = this.seat(subject);
            if (twoSeats && !replaceDepartures || this.#match || !seat || seat === first) return false;
            this.#seats[seat] = null;
            return true;
        }

        // A guest gives up a seat once play is over. The table, its host and the
        // other seats stay; a finished match is cleared so the seat can be filled.
        // During play the seat is held, so this returns false.
        vacate(subject, nextId) {
            const seat = this.seat(subject);
            if (this.#closed || !seat || seat === first || subject === this.#host) return false;
            if (this.#match) {
                if (!finished(this.#match) || typeof nextId !== 'string' || !/^[a-zA-Z0-9-]{5,80}$/.test(nextId) || nextId === this.#id) return false;
                this.#match = null;
                this.#id = nextId;
                this.#votes = [];
            }
            this.#seats[seat] = null;
            return true;
        }

        yieldSeat(subject) {
            const seat = this.seat(subject);
            if (!replaceDepartures || this.#closed || !seat || !this.#match || this.#occupied().length <= minSeats ||
                !this.#match.releasePlayer(seat)) return false;
            this.#seats[seat] = null;
            this.#votes = this.#votes.filter(vote => vote !== seat);
            this.dequeue(subject);
            if (subject === this.#host) this.#host = this.subjects[0];
            return true;
        }

        close(subject, id) {
            if (this.#closed || subject !== this.#host || id !== this.#id) return false;
            this.#closed = true;
            this.#votes = [];
            return true;
        }

        reopen(subject, id, modeRequested, now, { connected, queueOnHold } = {}) {
            if (!this.#closed || subject !== this.#host || id === this.#id || modeRequested !== mode) return false;
            this.#closed = false;
            this.#admitNext(connected, queueOnHold);
            const occupied = this.#occupied();
            const match = occupied.length >= minSeats ? create(id, now, occupied) : null;
            this.#id = id;
            this.#match = match;
            return true;
        }

        command(subject, request, now) {
            if (this.#closed) return { ok: false, reason: 'waiting' };
            return this.#match?.command(this.seat(subject), request, now, subject === this.#host) ?? { ok: false, reason: 'waiting' };
        }

        advanceAbsent(connected, now) {
            if (this.#closed || !this.#match?.advanceAbsent) return false;
            return this.#match.advanceAbsent(this.#occupied().filter(seat => connected.has(this.#seats[seat])), now);
        }

        expire(now) { return !this.#closed && (this.#match?.expire?.(now) ?? false); }

        requestRematch(subject, id, nextId, now, membership = {}) {
            const { force = false } = membership;
            const seat = this.seat(subject);
            if (this.#closed || id !== this.#id || !seat || !this.#match || !finished(this.#match)
                || nextId === id || (force ? subject !== this.#host : this.#votes.includes(seat))) return false;
            if (!force) this.#votes.push(seat);
            this.startReadyRematch(nextId, now, membership);
            return true;
        }

        startReadyRematch(nextId, now, { connected, force = false, queueOnHold } = {}) {
            if (this.#closed || !this.#match || !finished(this.#match) || nextId === this.#id) return false;
            const occupied = this.#occupied();
            const online = connected ? occupied.filter(side => connected.has(this.#seats[side])) : occupied;
            if (!force && (!online.length || !online.every(side => this.#votes.includes(side)))) return false;
            this.#admitNext(connected, queueOnHold);
            const match = create(nextId, now, this.#occupied());
            this.#id = nextId;
            this.#match = match;
            this.#votes = [];
            return true;
        }

        #online(connected, subject) { return !connected || connected.has(subject); }

        // Fill only open seats from the line. A seated player keeps the same seat
        // on a rematch, including one who lost signal (#585 same-seat recovery);
        // anyone still waiting stays in line for the next open seat.
        #admitNext(connected, queueOnHold) {
            const open = sides.filter(seat => (replaceDepartures || seat !== first) && !this.#seats[seat]);
            open.sort((left, right) => sides.indexOf(left) - sides.indexOf(right));
            const leftover = [];
            for (const subject of this.#next) {
                if (this.seat(subject)) continue;
                if (queueOnHold?.has(subject)) {
                    leftover.push(subject);
                    continue;
                }
                if (!this.#online(connected, subject)) continue;
                const seat = open.shift();
                if (seat) this.#seats[seat] = subject;
                else leftover.push(subject);
            }
            this.#next = leftover;
        }
    };
}
