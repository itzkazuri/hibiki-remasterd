import { translate } from "@/lib/i18n";

export type MidiNote = {
  time: number;
  duration: number;
  note: number;
  velocity: number;
};

export type ParsedMidi = {
  duration: number;
  notes: MidiNote[];
};

type RawNoteEvent = {
  tick: number;
  channel: number;
  note: number;
  velocity: number;
  isOn: boolean;
};

type TempoEvent = {
  tick: number;
  usPerQuarter: number;
};

function readVarLen(view: DataView, offset: number): [number, number] {
  let value = 0;
  let pos = offset;
  for (let i = 0; i < 4 && pos < view.byteLength; i++) {
    const byte = view.getUint8(pos++);
    value = (value << 7) | (byte & 0x7f);
    if ((byte & 0x80) === 0) break;
  }
  return [value, pos];
}

function readAscii(view: DataView, offset: number, length: number): string {
  let out = "";
  for (let i = 0; i < length && offset + i < view.byteLength; i++) {
    out += String.fromCharCode(view.getUint8(offset + i));
  }
  return out;
}

/**
 * Lightweight Standard MIDI File (SMF Type 0/1) parser.
 * Extracts note events and tempo changes into second-based note objects.
 */
export function parseMidi(buffer: ArrayBuffer): ParsedMidi {
  const view = new DataView(buffer);
  if (view.byteLength < 14 || readAscii(view, 0, 4) !== "MThd") {
    throw new Error(translate("errors:midi.invalidFile"));
  }

  const headerLen = view.getUint32(4);
  const numTracks = view.getUint16(10);
  const division = view.getUint16(12);
  const ticksPerQuarter = (division & 0x8000) === 0 ? Math.max(1, division) : 480;

  let pos = 8 + headerLen;
  const rawEvents: RawNoteEvent[] = [];
  const tempoEvents: TempoEvent[] = [{ tick: 0, usPerQuarter: 500_000 }];
  let maxTick = 0;

  for (let trackIdx = 0; trackIdx < numTracks && pos + 8 <= view.byteLength; trackIdx++) {
    const chunkId = readAscii(view, pos, 4);
    const chunkLen = view.getUint32(pos + 4);
    pos += 8;
    const trackEnd = Math.min(view.byteLength, pos + chunkLen);

    if (chunkId !== "MTrk") {
      pos = trackEnd;
      continue;
    }

    let tick = 0;
    let runningStatus = 0;

    while (pos < trackEnd) {
      const [delta, nextPos] = readVarLen(view, pos);
      pos = nextPos;
      tick += delta;
      if (tick > maxTick) maxTick = tick;
      if (pos >= trackEnd) break;

      let status = view.getUint8(pos);
      if (status < 0x80) {
        status = runningStatus;
      } else {
        pos += 1;
        if (status < 0xf0) runningStatus = status;
      }

      if (status === 0xff) {
        if (pos >= trackEnd) break;
        const metaType = view.getUint8(pos++);
        const [metaLen, dataPos] = readVarLen(view, pos);
        pos = dataPos;
        if (metaType === 0x51 && metaLen === 3 && pos + 3 <= trackEnd) {
          const us =
            (view.getUint8(pos) << 16) |
            (view.getUint8(pos + 1) << 8) |
            view.getUint8(pos + 2);
          if (us > 0) tempoEvents.push({ tick, usPerQuarter: us });
        }
        pos = Math.min(trackEnd, pos + metaLen);
        continue;
      }

      if (status === 0xf0 || status === 0xf7) {
        const [syxLen, dataPos] = readVarLen(view, pos);
        pos = Math.min(trackEnd, dataPos + syxLen);
        continue;
      }

      const eventType = status & 0xf0;
      const channel = status & 0x0f;

      if (eventType === 0xc0 || eventType === 0xd0) {
        pos = Math.min(trackEnd, pos + 1);
        continue;
      }

      if (pos + 2 > trackEnd) break;
      const data1 = view.getUint8(pos++);
      const data2 = view.getUint8(pos++);

      // Skip percussion channel 10 (index 9) on melodic synth to keep sound clean.
      if (channel === 9) continue;

      if (eventType === 0x90) {
        rawEvents.push({
          tick,
          channel,
          note: data1,
          velocity: data2,
          isOn: data2 > 0,
        });
      } else if (eventType === 0x80) {
        rawEvents.push({
          tick,
          channel,
          note: data1,
          velocity: 0,
          isOn: false,
        });
      }
    }
    pos = trackEnd;
  }

  tempoEvents.sort((a, b) => a.tick - b.tick);
  const tempoMap: { tick: number; seconds: number; usPerQuarter: number }[] = [];
  let accSeconds = 0;
  let lastTick = 0;
  let currentUs = 500_000;

  for (const ev of tempoEvents) {
    if (ev.tick > lastTick) {
      accSeconds += ((ev.tick - lastTick) * currentUs) / 1_000_000 / ticksPerQuarter;
      lastTick = ev.tick;
    }
    currentUs = ev.usPerQuarter;
    tempoMap.push({ tick: ev.tick, seconds: accSeconds, usPerQuarter: currentUs });
  }

  const tickToSeconds = (tick: number): number => {
    let seg = tempoMap[0];
    for (let i = 1; i < tempoMap.length; i++) {
      if (tempoMap[i].tick <= tick) seg = tempoMap[i];
      else break;
    }
    return seg.seconds + ((tick - seg.tick) * seg.usPerQuarter) / 1_000_000 / ticksPerQuarter;
  };

  rawEvents.sort((a, b) => a.tick - b.tick);
  const activeNotes = new Map<number, { time: number; velocity: number }>();
  const notes: MidiNote[] = [];

  for (const ev of rawEvents) {
    const key = (ev.channel << 8) | ev.note;
    const time = tickToSeconds(ev.tick);
    if (ev.isOn) {
      const prev = activeNotes.get(key);
      if (prev) {
        notes.push({
          time: prev.time,
          duration: Math.min(8, Math.max(0.05, time - prev.time)),
          note: ev.note,
          velocity: prev.velocity,
        });
      }
      activeNotes.set(key, { time, velocity: ev.velocity });
    } else {
      const prev = activeNotes.get(key);
      if (prev) {
        activeNotes.delete(key);
        notes.push({
          time: prev.time,
          duration: Math.min(8, Math.max(0.05, time - prev.time)),
          note: ev.note,
          velocity: prev.velocity,
        });
      }
    }
  }

  const totalDuration = tickToSeconds(maxTick);
  for (const [key, prev] of activeNotes.entries()) {
    notes.push({
      time: prev.time,
      duration: Math.min(4, Math.max(0.1, totalDuration - prev.time)),
      note: key & 0xff,
      velocity: prev.velocity,
    });
  }

  notes.sort((a, b) => a.time - b.time);
  const lastNoteEnd = notes.reduce((max, n) => Math.max(max, n.time + n.duration), 0);
  return {
    duration: Math.max(totalDuration, lastNoteEnd),
    notes,
  };
}

export type MidiCallbacks = {
  onLoadedMetadata: (duration: number) => void;
  onTimeUpdate: (currentTime: number) => void;
  onEnded: () => void;
  onError: (message: string) => void;
};

type ToneModule = typeof import("tone");

/**
 * Lightweight Tone.js MIDI player. Dynamically imports Tone.js only when
 * needed and disposes synth resources when unloaded to keep RAM usage minimal.
 */
export class MidiPlayer {
  private tone: ToneModule | null = null;
  private synth: InstanceType<ToneModule["PolySynth"]> | null = null;
  private notes: MidiNote[] = [];
  private duration = 0;
  private cursor = 0;
  private offsetSeconds = 0;
  private startedAt = 0;
  private playing = false;
  private timer: ReturnType<typeof setInterval> | null = null;
  private volume = 0.8;
  private muted = false;
  private callbacks: MidiCallbacks;

  constructor(callbacks: MidiCallbacks) {
    this.callbacks = callbacks;
  }

  private async ensureSynth(): Promise<ToneModule> {
    if (!this.tone) {
      this.tone = await import("tone");
    }
    if (!this.synth) {
      const Tone = this.tone;
      this.synth = new Tone.PolySynth(Tone.Synth, {
        oscillator: { type: "triangle" },
        envelope: {
          attack: 0.015,
          decay: 0.25,
          sustain: 0.35,
          release: 0.4,
        },
      }).toDestination();
      this.synth.maxPolyphony = 20;
      this.applyGain();
    }
    return this.tone;
  }

  private applyGain() {
    if (!this.tone) return;
    const dest = this.tone.getDestination();
    if (this.muted || this.volume <= 0) {
      dest.volume.value = -Infinity;
    } else {
      dest.volume.value = 20 * Math.log10(this.volume);
    }
  }

  async load(url: string): Promise<void> {
    this.stopTimer();
    this.playing = false;
    this.offsetSeconds = 0;
    this.cursor = 0;
    this.synth?.releaseAll();

    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(translate("errors:midi.loadFailed", { status: response.status }));
    }
    const buffer = await response.arrayBuffer();
    const parsed = parseMidi(buffer);
    this.notes = parsed.notes;
    this.duration = parsed.duration;
    this.callbacks.onLoadedMetadata(this.duration);
  }

  async play(): Promise<void> {
    const Tone = await this.ensureSynth();
    await Tone.start();
    if (this.playing) return;

    if (this.offsetSeconds >= this.duration && this.duration > 0) {
      this.seek(0);
    }
    this.playing = true;
    this.startedAt = performance.now() / 1000 - this.offsetSeconds;
    this.stopTimer();
    this.timer = setInterval(() => this.tick(), 25);
    this.tick();
  }

  pause(): void {
    if (!this.playing) return;
    this.offsetSeconds = this.getCurrentTime();
    this.playing = false;
    this.stopTimer();
    this.synth?.releaseAll();
  }

  seek(seconds: number): void {
    const clamped = Math.max(0, Math.min(this.duration || 0, seconds));
    this.offsetSeconds = clamped;
    this.synth?.releaseAll();

    let low = 0;
    let high = this.notes.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (this.notes[mid].time < clamped) low = mid + 1;
      else high = mid;
    }
    this.cursor = low;

    if (this.playing) {
      this.startedAt = performance.now() / 1000 - clamped;
    }
    this.callbacks.onTimeUpdate(clamped);
  }

  getCurrentTime(): number {
    if (!this.playing) return this.offsetSeconds;
    return Math.min(this.duration, Math.max(0, performance.now() / 1000 - this.startedAt));
  }

  setVolume(volume: number): void {
    this.volume = Math.max(0, Math.min(1, volume));
    this.applyGain();
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    this.applyGain();
  }

  dispose(): void {
    this.stopTimer();
    this.playing = false;
    this.notes = [];
    this.duration = 0;
    this.offsetSeconds = 0;
    this.cursor = 0;
    if (this.synth) {
      this.synth.releaseAll();
      this.synth.dispose();
      this.synth = null;
    }
  }

  private stopTimer() {
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private tick() {
    if (!this.playing || !this.tone || !this.synth) return;
    const nowPos = performance.now() / 1000 - this.startedAt;
    const lookahead = nowPos + 0.04;

    while (this.cursor < this.notes.length && this.notes[this.cursor].time <= lookahead) {
      const note = this.notes[this.cursor++];
      const freq = this.tone.Frequency(note.note, "midi").toNote();
      const gain = Math.max(0.08, (note.velocity / 127) * 0.65);
      this.synth.triggerAttackRelease(freq, note.duration, undefined, gain);
    }

    if (nowPos >= this.duration) {
      this.playing = false;
      this.stopTimer();
      this.offsetSeconds = this.duration;
      this.callbacks.onTimeUpdate(this.duration);
      this.callbacks.onEnded();
      return;
    }

    this.callbacks.onTimeUpdate(nowPos);
  }
}

export function isMidiTrack(path: string): boolean {
  const lower = path.toLowerCase();
  return lower.endsWith(".mid") || lower.endsWith(".midi");
}
