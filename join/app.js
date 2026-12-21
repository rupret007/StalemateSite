import { readInvite } from "./crypto.js";
import { acquireMusicStream } from "./audio.js";
import { micCheckFailure, startMicLevelMonitor } from "./prejoin.js";
import { WebJoinSession } from "./session.js";
import { RELAY_ORIGIN } from "./config.js";
const $ = (id) => document.getElementById(id);
let invite, session, context, starting = false, activeAttempt, micCheck;
let playbackRequest = 0, expiryTimer;
// Remember only the seat and generation in this tab, never the capability.
const usedSeats = new Set();
const seatKey = value => value.session + "/" + value.generation;
const hostAudio = $("host-audio");
const stepList = $("steps");
let stepsStart = performance.now();
function resetSteps() {
  if (stepList) stepList.textContent = "";
  stepsStart = performance.now();
}
function addStep(name) {
  if (!stepList) return;
  const item = document.createElement("li");
  const seconds = ((performance.now() - stepsStart) / 1000).toFixed(1);
  item.textContent = seconds + " s: " + name;
  stepList.appendChild(item);
}
const resumeAudio = $("resume-audio");
const micDetails = $("mic-details");
const initialLatency = $("latency").textContent;
function resetDiagnostics() {
  $("latency").textContent = initialLatency;
  $("warnings").textContent = "";
  if (micDetails) { micDetails.open = false; micDetails.hidden = true; }
}

const musicMute = $("music-mute");
const musicFeedback = $("music-input-state");
// Outbound music only. Host audio, room talk and camera are never changed here.
const MUSIC_FEEDBACK = {
  live: "Music input on. Room talk is separate.",
  muted: "Music input muted. You can still listen.",
  interrupted: "Music paused. Unmute when you’re ready to play.",
  reconnecting: "Reconnecting with music input muted.",
  waking: "Waking your input. Music will resume when ready.",
};
const signals = $("music-signals");
// A muted playback element can report zero inbound energy in Chromium.
// Inspect decoded samples on a separate branch with no output connection.
// Retain only the last activity time. Never save or transmit sample data.
let mixProbe;
function observeMix(stream, signal) {
  mixProbe?.stop();
  try {
    const source = context.createMediaStreamSource(stream);
    const analyser = context.createAnalyser();
    analyser.fftSize = 2048;
    source.connect(analyser);
    const samples = new Float32Array(analyser.fftSize);
    let last = -Infinity;
    const timer = setInterval(() => {
      if (analyser.context.state !== "running") return;
      analyser.getFloatTimeDomainData(samples);
      let energy = 0;
      for (const value of samples) energy += value * value;
      samples.fill(0);
      if (energy / samples.length > 0.000001) last = performance.now();
    }, 125);
    const stop = () => {
      clearInterval(timer);
      source.disconnect();
      analyser.disconnect();
      signal.removeEventListener("abort", stop);
      mixProbe = null;
    };
    mixProbe = { stop, active: () => performance.now() - last < 1000 };
    signal.addEventListener("abort", stop, { once: true });
  } catch { /* Stats remain available on devices without an analyser. */ }
}
function showSignals({ input, mix }) {
  const level = value => value == null ? "Unavailable" : value ? "Signal" : "Quiet";
  $("input-signal").textContent = musicMute.hasAttribute("data-muted") ? "Muted" : level(input);
  $("mix-signal").textContent = level(mixProbe?.active() ? true : mix);
}
function showMusicInput(state) {
  const shown = Object.hasOwn(MUSIC_FEEDBACK, state);
  const sending = state === "live" || state === "waking";
  $("join").hidden = shown;
  musicMute.hidden = !shown;
  musicMute.disabled = state === "reconnecting";
  musicMute.textContent = sending ? "Mute music input" : "Unmute music input";
  musicMute.toggleAttribute("data-muted", !sending);
  musicFeedback.textContent = shown ? MUSIC_FEEDBACK[state] : "";
  signals.hidden = !shown || state === "reconnecting" || state === "waking";
  showSignals({});
}
musicMute.addEventListener("click", () => {
  const current = session;
  if (!current || musicMute.hidden) return;
  if (!current.setMusicMuted(!musicMute.hasAttribute("data-muted"))) {
    musicFeedback.textContent = "Music input stays muted until your microphone and connection are back.";
  }
});

async function playHostAudio(newTrack = false) {
  // A remote stream is assigned only after WebJam authorizes the host track.
  const attempt = activeAttempt;
  if (!attempt || attempt.signal.aborted || !hostAudio.srcObject || document.hidden) return;
  const request = ++playbackRequest;
  const current = () => activeAttempt === attempt && !attempt.signal.aborted && request === playbackRequest;
  const resumeContext = context?.state === "suspended" || context?.state === "interrupted";
  if (!newTrack && !hostAudio.paused && !resumeContext) {
    resumeAudio.hidden = true;
    return;
  }
  // Offer a gesture while Safari is waiting, even if resume() stays pending.
  resumeAudio.hidden = false;
  try {
    // Both calls start inside the tap if the user chose Resume host audio.
    await Promise.all([resumeContext ? context.resume() : undefined,
      newTrack || hostAudio.paused ? hostAudio.play() : undefined]);
    if (current()) resumeAudio.hidden = !hostAudio.paused && context?.state === "running";
  } catch {
    if (current()) resumeAudio.hidden = false;
  }
}
resumeAudio.addEventListener("click", () => playHostAudio());
function acceptInvite() {
  invite = undefined;
  $("headphones").checked = false;
  $("headphones").disabled = false;
  try {
    // Remove even unusable capabilities before parsing or showing a failure.
    const fragment = location.hash;
    history.replaceState(null, "", location.pathname + location.search);
    const candidate = readInvite(fragment);
    if (usedSeats.has(seatKey(candidate))) {
      $("status").textContent = "This invite has already been used.";
    } else {
      invite = candidate;
      $("status").textContent = "Your host invited you. Confirm your headphones, then tap Join with microphone.";
    }
  } catch {
    $("status").textContent = "Invalid Web Join invite. The link may have expired.";
  }
  refresh();
  scheduleInviteExpiry();
}
function checkUnavailable() {
  if (!micCheck) return false;
  if (!micCheck.capture) return true;
  // A stopped track can miss the ended event. Let Join run its disconnect cleanup.
  const track = micCheck.capture.stream.getAudioTracks()[0];
  return track?.readyState === "live" && track.muted;
}
const refresh = () => {
  const available = !!invite && !starting && !session;
  $("mic-check").hidden = !available;
  $("rejoin").hidden = !!invite || !!session;
  $("check-mic").disabled = !available || !$("headphones").checked;
  $("join").disabled = !available || !$("headphones").checked || checkUnavailable();
};
const inviteHasExpired = () => invite && Date.now() >= invite.expiresAt * 1000;
function captureFor(isCurrent) {
  return acquireMusicStream({
    getUserMedia(options) {
      if (!isCurrent() || expireUnusedInvite()) throw new DOMException("Stopped", "AbortError");
      return navigator.mediaDevices.getUserMedia(options);
    },
  });
}
function stopMicCheck(keepCapture = false) {
  const check = micCheck;
  micCheck = null;
  check?.controller.abort();
  check?.stopMeter?.();
  if (check && !keepCapture) {
    check.capture?.stream.getTracks().forEach(track => track.stop());
    check.context?.close().catch(() => {});
  }
  $("check-mic").textContent = "Test microphone";
  $("mic-level").hidden = true;
  $("mic-level").value = 0;
  $("mic-feedback").textContent = "";
  refresh();
  return check;
}
$("headphones").addEventListener("change", () => {
  if ($("headphones").checked) return refresh();
  if (activeAttempt) leave("Audio stopped. Wear headphones before joining again.");
  else stopMicCheck();
});
$("check-mic").addEventListener("click", async () => {
  if (micCheck) { stopMicCheck(); return; }
  if (expireUnusedInvite() || !invite || !$("headphones").checked || starting || session) return;
  const check = micCheck = { controller: new AbortController() };
  const isCurrent = () => micCheck === check;
  const failed = message => {
    if (!isCurrent()) return;
    stopMicCheck();
    $("check-mic").textContent = "Try microphone again";
    $("mic-feedback").textContent = message;
  };
  $("check-mic").textContent = "Stop microphone test";
  $("mic-feedback").textContent = "Allow microphone access to test your input on this device.";
  refresh();
  try {
    check.context = new AudioContext({ sampleRate: 48000, latencyHint: "interactive" });
    await check.context.resume();
    if (!isCurrent() || expireUnusedInvite()) return;
    const capture = await captureFor(isCurrent);
    if (!isCurrent() || expireUnusedInvite()) { capture.stream.getTracks().forEach(track => track.stop()); return; }
    check.capture = capture;
    const track = capture.stream.getAudioTracks()[0];
    const disconnected = () => failed("Microphone disconnected. Reconnect it and try again.");
    if (track.readyState !== "live") { disconnected(); return; }
    track.addEventListener("ended", disconnected, { once: true, signal: check.controller.signal });
    const syncMeter = () => {
      if (!isCurrent()) return;
      check.stopMeter?.();
      check.stopMeter = null;
      $("mic-level").value = 0;
      $("mic-level").hidden = track.muted;
      refresh();
      if (track.muted) {
        $("mic-feedback").textContent = "Microphone interrupted. Wait for it to return or stop the test and try again.";
        return;
      }
      $("mic-feedback").textContent = "Speak or play a note. Only you can see this level.";
      try {
        check.stopMeter = startMicLevelMonitor({
          audioContext: check.context, stream: capture.stream, signal: check.controller.signal,
          onLevel: level => { $("mic-level").value = Math.min(100, Math.round(level * 400)); },
          onHeard: () => { $("mic-feedback").textContent = "Microphone detected. You're ready to join."; },
        });
      } catch (error) {
        failed(micCheckFailure(error).message);
      }
    };
    track.addEventListener("mute", syncMeter, { signal: check.controller.signal });
    track.addEventListener("unmute", syncMeter, { signal: check.controller.signal });
    syncMeter();
  } catch (error) {
    failed(micCheckFailure(error).message);
  }
});
function leave(message = "You left the session.") {
  stopMicCheck();
  activeAttempt?.abort(); activeAttempt = null;
  if (invite && session?.inviteSpent) {
    usedSeats.add(seatKey(invite));
    invite = undefined;
  }
  session?.close(); session = null; starting = false;
  ++playbackRequest;
  resumeAudio.hidden = true;
  showMusicInput("pending");
  hostAudio.pause(); hostAudio.srcObject = null;
  resetDiagnostics();
  context?.close().catch(() => {}); context = null;
  if (inviteHasExpired()) {
    invite = undefined;
    message = "The invite expired.";
  }
  $("leave").hidden = true; $("status").textContent = message; refresh();
  scheduleInviteExpiry();
}
function expireUnusedInvite() {
  if (session || !inviteHasExpired()) return false;
  leave();
  return true;
}
function scheduleInviteExpiry() {
  clearTimeout(expiryTimer);
  if (!invite || session) return;
  expiryTimer = setTimeout(() => {
    if (!expireUnusedInvite()) scheduleInviteExpiry();
  }, Math.max(0, invite.expiresAt * 1000 - Date.now()));
}
$("join").addEventListener("click", async () => {
  if (expireUnusedInvite() || !invite || !$("headphones").checked || starting || session) return;
  if (checkUnavailable()) return;
  const reuse = !!micCheck?.capture;
  const checked = stopMicCheck(reuse);
  resetSteps();
  resetDiagnostics();
  starting = true; refresh(); $("leave").hidden = false;
  const attempt = activeAttempt = new AbortController();
  const isCurrent = () => activeAttempt === attempt && !attempt.signal.aborted;
  let stream = reuse ? checked.capture.stream : null;
  // Leave must release a checked input even if iOS never finishes resuming audio.
  const releasePending = () => stream?.getTracks().forEach(track => track.stop());
  attempt.signal.addEventListener("abort", releasePending, { once: true });
  const checkedInput = stream?.getAudioTracks()[0];
  const disconnected = () => { if (isCurrent()) leave("Microphone disconnected. Reconnect it and join again."); };
  if (reuse) context = checked.context;
  if (reuse && checkedInput?.readyState !== "live") { disconnected(); return; }
  checkedInput?.addEventListener("ended", disconnected, { once: true, signal: attempt.signal });
  const cancel = () => attempt.abort();
  $("leave").addEventListener("click", cancel, { once: true, signal: attempt.signal });
  try {
    // Must start in the user gesture on iOS; capture permission can await later.
    if (!reuse) context = new AudioContext({ sampleRate: 48000, latencyHint: "interactive" });
    await context.resume();
    if (!isCurrent() || expireUnusedInvite()) return;
    if (!reuse) $("status").textContent = "Allow microphone access to play with your host.";
    const capture = reuse ? checked.capture : await captureFor(isCurrent);
    stream = capture.stream;
    if (!isCurrent() || expireUnusedInvite()) { stream.getTracks().forEach((track) => track.stop()); return; }
    addStep("microphone ready");
    $("warnings").textContent = capture.warnings.join("\n");
    if (micDetails) micDetails.hidden = !capture.warnings.length;
    session = new WebJoinSession({ origin: RELAY_ORIGIN, invite, stream, audioContext: context,
      onStatus: (message) => { if (isCurrent()) $("status").textContent = message; },
      onStep: (name) => { if (isCurrent()) addStep(name); },
      onSignal: levels => { if (isCurrent()) showSignals(levels); },
      onMusicInput: (state) => { if (isCurrent()) showMusicInput(state); },
      onLatency: (milliseconds) => {
        if (!isCurrent()) return;
        $("latency").textContent = milliseconds === null ? "Estimated listening delay: unavailable in this browser." : `Estimated listening delay: ${Math.round(milliseconds)} ms (network + playback; excludes capture and host bridge).`;
      },
      onTrack: (remote) => {
        if (!isCurrent()) return;
        hostAudio.srcObject = remote;
        observeMix(remote, attempt.signal);
        void playHostAudio(true);
      },
      onError: (error) => { if (isCurrent()) leave(error.message); },
    });
    // The session now owns the input, including an input lost during enrollment.
    checkedInput?.removeEventListener("ended", disconnected);
    attempt.signal.removeEventListener("abort", releasePending);
    await session.join();
    if (!isCurrent()) return;
    starting = false; refresh();
  } catch (error) {
    if (!isCurrent()) return;
    if (!session && error.name === "NotAllowedError") {
      leave("Microphone access was blocked. Allow the microphone for this site in your browser settings, then tap Join with microphone.");
    } else if (!session && ["NotReadableError", "NotFoundError"].includes(error.name)) {
      leave("Microphone unavailable. Connect a microphone or close other apps using it, then tap Join with microphone.");
    } else if (error.name === "AbortError") {
      leave(session?.inviteSpent ? "Joining was interrupted." : "Joining timed out or was interrupted. Check your connection and microphone, then try Join again.");
    } else {
      leave(error.message);
    }
  } finally { $("leave").removeEventListener("click", cancel); }
});
$("leave").addEventListener("click", () => leave());
window.addEventListener("hashchange", () => {
  leave();
  resetSteps();
  acceptInvite();
});
if (window.top !== window && location.search === "?in-room=1") {
  document.body.classList.add("in-room");
  document.querySelectorAll("[data-music-tab-help]").forEach(element => { element.hidden = true; });
}
window.addEventListener("pagehide", () => leave());
document.addEventListener("visibilitychange", () => {
  if (document.hidden) { if (micCheck) stopMicCheck(); return; }
  if (expireUnusedInvite()) return;
  void playHostAudio();
});
acceptInvite();
