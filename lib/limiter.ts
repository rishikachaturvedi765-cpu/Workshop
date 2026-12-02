/**
 * Simple Promise concurrency limiter to enforce max parallel calls
 * (e.g. max 4 parallel TinyFish or Gemini requests).
 */
export function createLimiter(maxConcurrent: number) {
  let active = 0;
  const queue: Array<() => void> = [];

  const next = () => {
    if (active >= maxConcurrent || queue.length === 0) return;
    const run = queue.shift();
    if (run) run();
  };

  return function limit<T>(fn: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const execute = () => {
        active += 1;
        fn()
          .then(resolve, reject)
          .finally(() => {
            active -= 1;
            next();
          });
      };

      if (active < maxConcurrent) {
        execute();
      } else {
        queue.push(execute);
      }
    });
  };
}
