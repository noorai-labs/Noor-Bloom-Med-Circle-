// One WebRTC leg to a Bloom voice worker. Protocol: voice/worker/internal/rtc/rtc.go
// (signalling) and internal/pipeline/call.go (data-channel events).
import type { LiveAssignment } from "./api";
import {
  PeerConnection,
  getMicrophone,
  playRemote,
  startAudio,
  stopAudio,
} from "./media";

export type LiveEvent = { type: string; [key: string]: unknown };

export type LiveCallHandlers = {
  onReady: () => void;
  onEvent: (ev: LiveEvent) => void;
  onLevel: (mic: number, bloom: number) => void;
  /** resumable: the network dropped; the session may continue on another worker. */
  onClosed: (reason: string, resumable: boolean) => void;
};

const DEFAULT_PLAYOUT_MS = 200;

export class LiveCall {
  private pc: RTCPeerConnection | null = null;
  private ws: WebSocket | null = null;
  private dc: RTCDataChannel | null = null;
  private mic: MediaStream | null = null;
  private remoteTrack: MediaStreamTrack | null = null;
  private playbackTurn = -1;
  private remoteCandidates: RTCIceCandidateInit[] = [];
  // Keyed by turn and segment: a stop for one reply never touches a later one.
  private ackTimers = new Map<
    string,
    { turn: number; timer: ReturnType<typeof setTimeout> }
  >();
  private statsTimer: ReturnType<typeof setInterval> | undefined;
  private playoutMs = DEFAULT_PLAYOUT_MS;
  private closed = false;

  constructor(
    private a: LiveAssignment,
    private h: LiveCallHandlers,
  ) {}

  async connect(muted = false) {
    if (!PeerConnection)
      throw new Error("This device does not support live calls.");
    await startAudio();
    if (this.closed) return;
    this.mic = await getMicrophone();
    if (this.closed) return this.releaseMic();
    const pc = new PeerConnection({ iceServers: this.a.iceServers });
    this.pc = pc;
    this.mic.getAudioTracks().forEach((t) => {
      t.enabled = !muted;
      pc.addTrack(t, this.mic!);
    });
    this.dc = pc.createDataChannel("bloom", { ordered: true });
    // The worker starts the pipeline on channel open. Don't wait for speech
    // (or the first greeting) before leaving the connecting screen.
    this.dc.addEventListener("open", () => {
      if (!this.closed) this.h.onReady();
    });
    this.dc.addEventListener("close", () => this.close("channel_closed", true));
    this.dc.addEventListener("message", (e: MessageEvent) =>
      this.onData(String(e.data)),
    );
    pc.addEventListener("track", (e: RTCTrackEvent) => {
      if (this.closed) return;
      this.remoteTrack = e.track;
      playRemote(e.streams[0] ?? new MediaStream([e.track]));
    });
    pc.addEventListener("icecandidate", (e: RTCPeerConnectionIceEvent) => {
      if (e.candidate)
        this.signal({ type: "candidate", candidate: e.candidate.toJSON() });
    });
    pc.addEventListener("connectionstatechange", () => {
      if (pc.connectionState === "failed") this.close("peer_failed", true);
    });

    // Credentials go in the first message, never in the URL.
    const ws = new WebSocket(this.a.signalUrl);
    this.ws = ws;
    ws.onopen = () =>
      ws.send(JSON.stringify({ type: "auth", ticket: this.a.ticket }));
    ws.onmessage = (e) => void this.onSignal(String(e.data));
    ws.onclose = () => {
      // After media is up the socket is optional; before, it is fatal.
      if (pc.connectionState !== "connected") this.close("signal_closed", true);
    };
    this.statsTimer = setInterval(() => void this.poll(), 150);
  }

  private signal(msg: object) {
    if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(msg));
  }

  private async onSignal(raw: string) {
    const pc = this.pc;
    if (!pc || this.closed) return;
    let m: {
      type?: string;
      sdp?: string;
      candidate?: RTCIceCandidateInit;
      error?: string;
    };
    try {
      m = JSON.parse(raw);
    } catch {
      return;
    }
    try {
      if (m.type === "ready") {
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        this.signal({ type: "offer", sdp: offer.sdp });
      } else if (m.type === "answer" && m.sdp) {
        await pc.setRemoteDescription({ type: "answer", sdp: m.sdp });
        for (const c of this.remoteCandidates.splice(0))
          await pc.addIceCandidate(c);
      } else if (m.type === "candidate" && m.candidate) {
        if (pc.remoteDescription) await pc.addIceCandidate(m.candidate);
        else this.remoteCandidates.push(m.candidate);
      } else if (m.type === "error") {
        // busy and setup failures can retry elsewhere; a rejected ticket cannot.
        this.close(
          m.error || "error",
          m.error === "busy" || m.error === "setup_timeout",
        );
      }
    } catch {
      this.close("signal_failed", true);
    }
  }

  private onData(raw: string) {
    if (this.closed) return;
    let ev: LiveEvent;
    try {
      ev = JSON.parse(raw);
    } catch {
      return;
    }
    if (typeof ev?.type !== "string") return;
    if (ev.type === "segment" && !ev.screenOnly) {
      const turn = Number(ev.turn);
      if (Number.isFinite(turn) && turn >= this.playbackTurn) {
        this.playbackTurn = turn;
        if (this.remoteTrack) this.remoteTrack.enabled = true;
      }
    }
    if (ev.type === "segment_end") {
      // Network delivery precedes audible playback: ack after the jitter buffer drains.
      const turn = Number(ev.turn);
      const seq = Number(ev.seq);
      const key = turn + ":" + seq;
      clearTimeout(this.ackTimers.get(key)?.timer);
      this.ackTimers.set(key, {
        turn,
        timer: setTimeout(() => {
          this.ackTimers.delete(key);
          this.send({ type: "played", turn, seq });
        }, this.playoutMs),
      });
    }
    if (ev.type === "stop") {
      // Silence what is already buffered; those segments were not heard.
      const stopped = Number(ev.turn);
      if (!Number.isFinite(stopped)) return;
      for (const [key, ack] of this.ackTimers)
        if (ack.turn <= stopped) {
          clearTimeout(ack.timer);
          this.ackTimers.delete(key);
        }
      if (stopped < this.playbackTurn) return;
      if (this.remoteTrack) this.remoteTrack.enabled = false;
    }
    if (ev.type === "ended") {
      this.h.onEvent(ev);
      this.close(String(ev.reason || "ended"), ev.reason === "peer_lost");
      return;
    }
    this.h.onEvent(ev);
  }

  private async poll() {
    const pc = this.pc;
    if (!pc || this.closed) return;
    try {
      let mic = 0,
        bloom = 0;
      (await pc.getStats()).forEach((s: Record<string, unknown>) => {
        if (s.type === "media-source" && s.kind === "audio")
          mic = Number(s.audioLevel) || 0;
        if (s.type === "inbound-rtp" && s.kind === "audio") {
          bloom = Number(s.audioLevel) || 0;
          const emitted = Number(s.jitterBufferEmittedCount);
          const delay = Number(s.jitterBufferDelay);
          if (
            Number.isFinite(emitted) &&
            emitted > 0 &&
            Number.isFinite(delay) &&
            delay >= 0
          )
            this.playoutMs = Math.min(
              600,
              60 + (delay / emitted) * 1000,
            );
        }
      });
      if (!this.closed) this.h.onLevel(mic, bloom);
    } catch {
      // stats are best effort
    }
  }

  send(msg: object) {
    if (this.dc?.readyState === "open") this.dc.send(JSON.stringify(msg));
  }

  setMuted(on: boolean) {
    this.mic?.getAudioTracks().forEach((t) => (t.enabled = !on));
    this.send({ type: "mute", on });
  }

  private releaseMic() {
    this.mic?.getTracks().forEach((t) => t.stop());
    this.mic = null;
  }

  /** Releases microphone, peer, socket and timers. Safe to call twice. */
  close(reason = "user_end", resumable = false) {
    if (this.closed) return;
    this.closed = true;
    if (reason === "user_end") this.signal({ type: "end" });
    clearInterval(this.statsTimer);
    this.ackTimers.forEach((ack) => clearTimeout(ack.timer));
    this.ackTimers.clear();
    this.releaseMic();
    try {
      this.dc?.close();
      this.pc?.close();
      this.ws?.close();
    } catch {
      // already closed
    }
    this.pc = this.dc = this.ws = null;
    void stopAudio();
    this.h.onClosed(reason, resumable);
  }
}
