/** Run the same analysis steps either immediately or in cancellable event-loop turns. */
export type AnalysisTask<T> = Generator<void, T>;

export function finishAnalysis<T>(steps: AnalysisTask<T>): T {
  let result = steps.next();
  while (!result.done) result = steps.next();
  return result.value;
}

export const BACKGROUND_LINES = 1000;
let activeTasks = 0;

// Share a time budget across active buffers. Cached ranges can advance much
// further than rule-heavy text. Yield to VS Code, not just to the microtask queue.
export async function scheduleAnalysis<T>(
  steps: AnalysisTask<T>,
  current: () => boolean,
): Promise<T | undefined> {
  activeTasks++;
  try {
    for (;;) {
      await new Promise<void>((resolve) => setImmediate(resolve));
      if (!current()) return undefined;
      const deadline = performance.now() + Math.max(1, 6 / activeTasks);
      let result = steps.next();
      while (!result.done && performance.now() < deadline) result = steps.next();
      if (result.done) return result.value;
    }
  } finally {
    activeTasks--;
  }
}
