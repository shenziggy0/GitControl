export async function mapConcurrent(
  items,
  limit,
  worker,
  onProgress,
  shouldContinue
) {
  const list = items || [];
  const results = new Array(list.length);
  let next = 0;
  let done = 0;
  const concurrency = Math.max(1, Math.min(limit || 1, list.length || 1));
  const run = async () => {
    while (next < list.length && (!shouldContinue || shouldContinue())) {
      const index = next;
      next += 1;
      try {
        results[index] = {
          status: "fulfilled",
          value: await worker(list[index], index),
        };
      } catch (reason) {
        results[index] = { status: "rejected", reason };
      }
      done += 1;
      onProgress?.(done, list.length);
    }
  };
  await Promise.all(Array.from({ length: concurrency }, run));
  return results;
}
