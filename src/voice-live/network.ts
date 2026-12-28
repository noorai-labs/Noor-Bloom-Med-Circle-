const WINDOW_MS = 1000;
const HOLD_MS = 4000;

/** Judges the network from audio that was lost or came too late. Bloom's pauses send nothing, so silence proves nothing. */
export class NetworkWatch {
  private samples: { at: number; missing: number; received: number }[] = [];
  private weakUntil = 0;

  update(now: number, missing: number, received: number, disconnected = false) {
    if (Number.isFinite(missing) && Number.isFinite(received)) {
      this.samples.push({ at: now, missing, received });
      while (this.samples.length > 2 && now - this.samples[1].at >= WINDOW_MS)
        this.samples.shift();
      const lost = missing - this.samples[0].missing;
      const total = lost + received - this.samples[0].received;
      // 3 lost packets are 60 ms of speech: less than that is not heard.
      if (lost >= 3 && lost / total >= 0.05) {
        this.weakUntil = now + HOLD_MS;
        this.samples = this.samples.slice(-1);
      }
    }
    if (disconnected) this.weakUntil = now + HOLD_MS;
    return now < this.weakUntil;
  }
}
