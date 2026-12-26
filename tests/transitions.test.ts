import { describe, expect, test } from "bun:test";
import type { Track } from "../src/lib/media.ts";
import {
  clampCrossfade,
  resolveNativeNextTarget,
  resolveTransitionTarget,
  type TransitionState,
} from "../src/lib/player-store/transitions-core.ts";

function track(id: string, title = id): Track {
  return {
    id,
    path: `/music/${id}.flac`,
    title,
    artist: "Artist",
    album: "Album",
    duration: 180,
  };
}

const queue = [track("a"), track("b"), track("c")];

function state(overrides: Partial<TransitionState> = {}): TransitionState {
  return {
    current: queue[0],
    queue,
    index: 0,
    shuffle: false,
    repeat: "off",
    shuffleOrder: [],
    shufflePosition: -1,
    gapless: true,
    crossfade: 0,
    ...overrides,
  };
}

describe("gapless and crossfade settings", () => {
  test("clamps crossfade duration to half-second steps", () => {
    expect(clampCrossfade(-3)).toBe(0);
    expect(clampCrossfade(4.3)).toBe(4.5);
    expect(clampCrossfade(99)).toBe(12);
    expect(clampCrossfade(Number.NaN)).toBe(0);
  });

  test("disables preloading when both gapless and crossfade are off", () => {
    expect(resolveNativeNextTarget(state({ gapless: false }))).toBeNull();
    expect(resolveNativeNextTarget(state({ gapless: false, crossfade: 2 }))?.trackId).toBe(
      "b",
    );
    expect(resolveNativeNextTarget(state({ crossfade: 2 }))?.trackId).toBe("b");
  });
});

describe("native next-track resolution", () => {
  test("preloads the next queue entry and stops at the queue end", () => {
    const middle = resolveNativeNextTarget(state({ current: queue[1], index: 1 }));
    expect(middle?.trackId).toBe("c");
    expect(middle?.index).toBe(2);

    const end = state({ current: queue[2], index: 2 });
    expect(resolveNativeNextTarget(end)).toBeNull();
    expect(resolveNativeNextTarget({ ...end, repeat: "all" })?.trackId).toBe("a");
  });

  test("preloads the same track for repeat-one", () => {
    const target = resolveNativeNextTarget(state({ repeat: "one" }));
    expect(target?.trackId).toBe("a");
    expect(target?.track).toBe(queue[0]);
    expect(target?.index).toBe(0);
  });

  test("follows the active shuffle cycle", () => {
    const shuffled = state({
      shuffle: true,
      shuffleOrder: [0, 2, 1],
      shufflePosition: 0,
    });
    const target = resolveNativeNextTarget(shuffled);
    expect(target?.trackId).toBe("c");
    expect(target?.shuffleOrder).toEqual([0, 2, 1]);
    expect(target?.shufflePosition).toBe(1);
  });
});

describe("transition metadata resolution", () => {
  test("prefers the exact preloaded target", () => {
    const target = resolveNativeNextTarget(state());
    expect(target).not.toBeNull();
    expect(
      resolveTransitionTarget(
        state(),
        "b",
        target,
      )?.trackId,
    ).toBe("b");
  });

  test("handles repeat-one where the track id does not change", () => {
    const repeat = state({ repeat: "one" });
    const target = resolveNativeNextTarget(repeat);
    const resolved = resolveTransitionTarget(repeat, "a", target);
    expect(resolved?.trackId).toBe("a");
    expect(resolved?.track).toBe(queue[0]);
  });

  test("falls back to the queue and rejects unknown tracks", () => {
    expect(resolveTransitionTarget(state(), "c")?.index).toBe(2);
    expect(resolveTransitionTarget(state(), "missing")).toBeNull();
  });
});
