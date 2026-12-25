import type { PlayerState } from "./types";

export type QueueMove =
  | {
      kind: "play";
      index: number;
      shuffleOrder: number[];
      shufflePosition: number;
    }
  | { kind: "stop" };

type QueueNavigationState = Pick<
  PlayerState,
  "queue" | "index" | "shuffle" | "repeat" | "shuffleOrder" | "shufflePosition"
>;

function shuffledIndices(length: number, random: () => number): number[] {
  const order = Array.from({ length }, (_, index) => index);
  for (let index = order.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(random() * (index + 1));
    [order[index], order[swap]] = [order[swap], order[index]];
  }
  return order;
}

/**
 * Shuffle cycle that starts at the track the user picked, followed by every
 * other queue entry exactly once in random order.
 */
export function shuffleOrderFrom(
  length: number,
  startIndex: number,
  random: () => number = Math.random,
): number[] {
  if (length <= 0) return [];
  if (length === 1) return [0];
  const rest = shuffledIndices(length, random).filter((index) => index !== startIndex);
  return [startIndex, ...rest];
}

/**
 * Fresh shuffle cycle after the previous cycle finished. Avoids immediately
 * replaying the last track when the queue has more than one song.
 */
export function nextShuffleCycle(
  length: number,
  avoidIndex: number,
  random: () => number = Math.random,
): number[] {
  if (length <= 0) return [];
  const order = shuffledIndices(length, random);
  if (length > 1 && order[0] === avoidIndex) {
    const swap = 1 + Math.floor(random() * (length - 1));
    [order[0], order[swap]] = [order[swap], order[0]];
  }
  return order;
}

function currentShuffleState(
  state: QueueNavigationState,
  random?: () => number,
): { order: number[]; position: number } {
  const length = state.queue.length;
  const currentIndex = state.index >= 0 && state.index < length ? state.index : 0;
  const valid =
    state.shuffleOrder.length === length &&
    state.shufflePosition >= 0 &&
    state.shufflePosition < state.shuffleOrder.length &&
    state.shuffleOrder[state.shufflePosition] === currentIndex;
  if (valid) {
    return { order: state.shuffleOrder, position: state.shufflePosition };
  }
  return {
    order: shuffleOrderFrom(length, currentIndex, random),
    position: 0,
  };
}

function play(index: number, order: number[], position: number): QueueMove {
  return { kind: "play", index, shuffleOrder: order, shufflePosition: position };
}

export function resolveNextQueueMove(
  state: QueueNavigationState,
  options: { manual: boolean; random?: () => number },
): QueueMove {
  const length = state.queue.length;
  if (length === 0) return { kind: "stop" };
  const currentIndex = Math.max(0, Math.min(state.index, length - 1));

  if (state.shuffle) {
    const { order, position } = currentShuffleState(state, options.random);
    if (position + 1 < order.length) {
      return play(order[position + 1], order, position + 1);
    }
    if (options.manual || state.repeat === "all") {
      const nextCycle = nextShuffleCycle(length, currentIndex, options.random);
      return play(nextCycle[0], nextCycle, 0);
    }
    return { kind: "stop" };
  }

  let nextIndex = currentIndex + 1;
  if (nextIndex >= length) {
    if (options.manual || state.repeat === "all") {
      nextIndex = 0;
    } else {
      return { kind: "stop" };
    }
  }
  return play(nextIndex, [], -1);
}

export function resolvePreviousQueueMove(
  state: QueueNavigationState,
  options: { random?: () => number } = {},
): QueueMove {
  const length = state.queue.length;
  if (length === 0) return { kind: "stop" };
  const currentIndex = Math.max(0, Math.min(state.index, length - 1));

  if (state.shuffle) {
    const { order, position } = currentShuffleState(state, options.random);
    if (position > 0) {
      return play(order[position - 1], order, position - 1);
    }
    if (state.repeat === "all" && order.length > 1) {
      return play(order[order.length - 1], order, order.length - 1);
    }
    return play(currentIndex, order, 0);
  }

  let previousIndex = currentIndex - 1;
  if (previousIndex < 0) {
    previousIndex = state.repeat === "all" ? length - 1 : 0;
  }
  return play(previousIndex, [], -1);
}
