// Bound concurrent reads, writes and memory usage during a batch of attachments.
const BATCH_SIZE = 3;
const PARALLEL_BYTES = 75 * 1024 * 1024;

export async function transferAttachments<T extends { storedSize: number }>(items: T[], transfer: (item: T) => Promise<void>) {
  for (let offset = 0; offset < items.length;) {
    const batch = [items[offset++]];
    let size = batch[0].storedSize;
    while (offset < items.length && batch.length < BATCH_SIZE && size + items[offset].storedSize <= PARALLEL_BYTES) {
      size += items[offset].storedSize;
      batch.push(items[offset++]);
    }
    const results = await Promise.allSettled(batch.map(transfer));
    const failure = results.find(result => result.status === "rejected");
    if (failure) throw failure.reason;
  }
}
