// SDK request timeouts may exclude credential acquisition or DNS. Hold the
// concurrency slot until the SDK settles even if the caller has timed out.
export function boundedProvider(max: number, budget: number) {
  let active = 0;
  return async function call<T>(start: () => Promise<T>): Promise<T> {
    if (active >= max) throw new Error("Dependency busy");
    active++;
    const work = Promise.resolve().then(start).finally(() => { active--; });
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([work, new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("Dependency timeout")), budget);
      })]);
    } finally {
      clearTimeout(timer);
    }
  };
}
