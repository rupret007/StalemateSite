import { open, seal, validateOffer, sdpFingerprint, enrollmentProof } from "./crypto.js";
import { bindGameOfferChannel, clearGameOffer, GAME_OFFER_LABEL } from "./game-offer.js";
import { Mailbox, BUSY_MESSAGE } from "./mailbox.js";
import { candidateAllowed, offerHasReviewedAllocation, policySdp, SESSION_BYTES } from "./policy.js";
import { musicSdp, tuneReceiver, latencyMs } from "./audio.js";

export async function gatherAnswerSDP(pc, signal, { timeout = 15000, allowReviewedAllocations = false } = {}) {
  await new Promise((resolve, reject) => {
    let graceElapsed = false;
    const cleanup = () => {
      clearTimeout(timer);
      clearTimeout(grace);
      pc.removeEventListener("icegatheringstatechange", changed);
      pc.removeEventListener("icecandidate", changed);
      signal.removeEventListener("abort", abort);
    };
    const finish = () => { cleanup(); resolve(); };
    const changed = () => {
      if (pc.iceGatheringState === "complete" || (graceElapsed &&
          pc.localDescription?.sdp.split(/\r?\n/).some(line => line.startsWith("a=candidate:") &&
            candidateAllowed(line, undefined, allowReviewedAllocations)))) finish();
    };
    const abort = () => { cleanup(); reject(new DOMException("Stopped", "AbortError")); };
    // Give alternate services time to gather, then signal vetted candidates
    // while ICE can still use them. Keep waiting if we have no usable path.
    const grace = setTimeout(() => { graceElapsed = true; changed(); }, Math.min(3500, timeout));
    const timer = setTimeout(finish, timeout);
    pc.addEventListener("icegatheringstatechange", changed);
    pc.addEventListener("icecandidate", changed);
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort(); else changed();
  });
  if (signal.aborted) throw new DOMException("Stopped", "AbortError");
  return policySdp(pc.localDescription?.sdp ?? "", { allowReviewedAllocations });
}
const CONNECTED = "Connected — Web Join, higher delay (about 60–120 ms).";

export class WebJoinSession {
  constructor({ origin, invite, stream, audioContext, onStatus = () => {}, onTrack = () => {}, onLatency = () => {}, onError = () => {}, onStep = () => {} }) {
    Object.assign(this, { invite, stream, audioContext, onStatus, onTrack, onLatency, onError, onStep });
    this.controller = new AbortController();
    this.inviteSpent = false;
    this.mailbox = new Mailbox(origin, invite, { signal: this.controller.signal });
    this.authorized = false; this.quotaBytes = SESSION_BYTES; this.previousBytes = 0;
    this.input = stream.getAudioTracks()[0];
    if (this.input) this.input.enabled = false;
  }
  inputLost() {
    this.fail(new Error("Microphone disconnected. Reconnect it and join again."));
  }
  _step(name) { this._steps ||= new Set(); if (this._steps.has(name)) return; this._steps.add(name); try { this.onStep(name); } catch {} }
  async join() {
    const signal = this.controller.signal;
    if (signal.aborted) return;
    if (this.input?.readyState !== "live") return this.inputLost();
    this.input.addEventListener("ended", () => this.inputLost(), { once: true, signal });
    this.onStatus("Checking the host invitation…");
    let envelope;
    try {
      envelope = await this.mailbox.receive("offer");
      this._step("offer received");
    } catch (error) {
      // The pinned mailbox has no error codes. Retire only terminal offers,
      // not a temporary provider outage before we have sent an answer.
      const expired = error.message === "This invitation expired. Ask the host for a new link.";
      const timedOut = error.message === "The host did not answer in time. Ask for a new invite.";
      if (!expired && !timedOut) throw error;
      this.inviteSpent = true;
      throw new Error(expired ? "This invitation expired." : "The host did not answer in time.");
    }
    const offer = validateOffer(this.invite, await open(this.invite, envelope));
    const remoteSDP = policySdp(offer.sdp, { remote: true });
    const credentials = await this.mailbox.credentials();
    this.quotaBytes = Math.min(this.quotaBytes, credentials.quotaBytes);
    const certificate = await RTCPeerConnection.generateCertificate({ name: "ECDSA", namedCurve: "P-256" });
    if (signal.aborted) throw new DOMException("Stopped", "AbortError");
    const pc = this.pc = new RTCPeerConnection({ certificates: [certificate], iceServers: credentials.iceServers, iceTransportPolicy: "all", bundlePolicy: "max-bundle" });
    pc.addEventListener("iceconnectionstatechange", () => { if (pc.iceConnectionState === "connected" || pc.iceConnectionState === "completed") this._step("ICE connected"); });
    // ICE prioritizes direct srflx pairs; already-gathered TURN UDP/TCP/TLS
    // candidates let restrictive networks fall back within the same deadline.
    this.onStatus("Connecting to the music session…");
    pc.addEventListener("track", (event) => {
      if (signal.aborted) return;
      tuneReceiver(event.receiver);
      const stream = event.streams[0] || new MediaStream([event.track]);
      this._step("remote audio track available");
      if (this.authorized) this.onTrack(stream); else this.pendingStream = stream;
    });
    pc.addEventListener("connectionstatechange", () => {
      if (signal.aborted) return;
      if (["failed", "closed"].includes(pc.connectionState)) return this.fail(new Error("Connection ended."));
      if (pc.connectionState === "disconnected" && this.disconnectTimer == null) {
        this.onStatus("Audio interrupted. Reconnecting…");
        this.disconnectTimer = setTimeout(() => this.fail(new Error("The network connection timed out.")), 10000);
      }
      if (pc.connectionState === "connected" && this.disconnectTimer != null) {
        clearTimeout(this.disconnectTimer);
        this.disconnectTimer = null;
        this.onStatus(this.authorized && this.input.enabled ? CONNECTED : "Waiting for host authorization…");
      }
    });
    let answer;
    let channelSeen = false;
    const enrolled = new Promise((resolve, reject) => {
      this.enrollmentReject = reject;
      pc.addEventListener("datachannel", (event) => {
        const channel = event.channel;
        if (signal.aborted) { channel.close(); return; }
        if (channel.label === GAME_OFFER_LABEL) { this._takeGameOffer(channel); return; }
        if (channelSeen || channel.label !== "webjoin-enrollment" || !channel.ordered || channel.maxRetransmits !== null || channel.maxPacketLifeTime !== null) { channel.close(); reject(new Error("Unexpected enrollment channel")); return; }
        channelSeen = true; this.channel = channel;
        // Chromium can expose an open channel during datachannel dispatch
        // before its first send is delivered. Let the open event finish first.
        let sent = false;
        const prove = async () => {
          if (signal.aborted || sent || !answer || channel.readyState !== "open") return;
          try {
            const proof = await enrollmentProof(this.invite, answer);
            if (signal.aborted || channel.readyState !== "open") return;
            sent = true;
            channel.send(proof);
          } catch (error) { reject(error); }
        };
        let scheduled = false;
        const scheduleProof = () => {
          if (scheduled || signal.aborted || channel.readyState !== "open") return;
          scheduled = true;
          setTimeout(prove, 0);
        };
        channel.addEventListener("open", scheduleProof);
        channel.addEventListener("message", (message) => {
          if (signal.aborted) return;
          if (this.input.readyState !== "live") { this.inputLost(); return; }
          if (!sent || message.data !== "authorized" || this.authorized) { reject(new Error("Invalid enrollment response")); this.fail(new Error("Invalid enrollment response")); return; }
          this.authorized = true; this._step("host authorized"); resolve();
        });
        channel.addEventListener("close", () => { if (!signal.aborted) this.fail(new Error("The music connection closed.")); });
        scheduleProof();
      });
    });
    // Observe early channel errors while gathering/sending the answer.
    enrolled.catch(() => {});
    await pc.setRemoteDescription({ type: "offer", sdp: remoteSDP });
    if (signal.aborted) return;
    if (this.input.readyState !== "live") return this.inputLost();
    pc.addTrack(this.input, this.stream);
    const description = await pc.createAnswer();
    await pc.setLocalDescription({ type: "answer", sdp: musicSdp(description.sdp) });
    // An older host rejects these addresses in an answer. Its authenticated
    // offer advertises only the legacy candidates, so keep that answer policy.
    const sdp = await gatherAnswerSDP(pc, signal, { allowReviewedAllocations: offerHasReviewedAllocation(remoteSDP) });
    answer = { ...offer, kind: "answer", guest_pin: sdpFingerprint(sdp), sdp };
    const sealedAnswer = await seal(this.invite, answer);
    if (signal.aborted) return;
    // A write can reach the one-use mailbox even when the response is lost.
    // Closing a session must not make this invite eligible for another capture.
    this.inviteSpent = true;
    await this.mailbox.send("answer", sealedAnswer);
    this._step("answer posted");
    if (signal.aborted) return;
    let timer;
    const stopped = new Promise((_, reject) => { signal.addEventListener("abort", () => reject(new DOMException("Stopped", "AbortError")), { once: true }); });
    try {
      await Promise.race([enrolled, stopped, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("Host authentication timed out.")), 30000); })]);
    } finally { clearTimeout(timer); }
    if (signal.aborted) throw new DOMException("Stopped", "AbortError");
    if (this.input.readyState !== "live") return this.inputLost();
    this.input.enabled = true;
    if (this.pendingStream) this.onTrack(this.pendingStream);
    this.pendingStream = null;
    if (this.disconnectTimer == null) this.onStatus(CONNECTED);
    this._step("microphone enabled");
    this.statsTimer = setInterval(() => this.updateStats(), 1000);
    // Credentials and their allocation authority are never retained past TTL.
    this.expiryTimer = setTimeout(() => this.fail(new Error("The relay session expired.")), Math.max(0, credentials.expiresAt - Date.now()));
  }
  async updateStats() {
    if (this.statsPending || this.controller.signal.aborted || !this.authorized) return;
    if (this.input.readyState !== "live") return this.inputLost();
    this.statsPending = true;
    let timer;
    try {
      const stats = await Promise.race([this.pc.getStats(), new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(BUSY_MESSAGE)), 3000); })]);
      if (this.controller.signal.aborted) return;
      let bytes = 0, transports = 0;
      for (const report of stats.values()) if (report.type === "transport") {
        if (!Number.isSafeInteger(report.bytesSent) || report.bytesSent < 0 || !Number.isSafeInteger(report.bytesReceived) || report.bytesReceived < 0) throw new Error(BUSY_MESSAGE);
        bytes += report.bytesSent + report.bytesReceived; transports++;
      }
      if (!transports || bytes < this.previousBytes || bytes >= this.quotaBytes * 0.9) throw new Error(BUSY_MESSAGE);
      this.previousBytes = bytes;
      this.onLatency(latencyMs(stats, this.audioContext.baseLatency));
    } catch (error) { this.fail(error); }
    finally { clearTimeout(timer); this.statsPending = false; }
  }
  fail(error) { if (this.controller.signal.aborted) return; this.close(); this.onError(error); }
  close() {
    if (this.controller.signal.aborted) return;
    this.controller.abort();
    clearInterval(this.statsTimer); clearTimeout(this.expiryTimer); clearTimeout(this.disconnectTimer);
    this.authorized = false;
    clearGameOffer();
    this.gameOffer?.close(); this.channel?.close(); this.pc?.close();
    this.stream.getTracks().forEach((track) => track.stop());
    this.pendingStream = null;
  }
  _takeGameOffer(channel) {
    if (this.gameOffer || !channel.ordered || channel.maxRetransmits !== null || channel.maxPacketLifeTime !== null) { channel.close(); return; }
    this.gameOffer = channel;
    bindGameOfferChannel(channel, { authorized: () => this.authorized === true });
  }
}
