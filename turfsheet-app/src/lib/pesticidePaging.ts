/**
 * Batch paging for table reads. Import-free so node can load it directly.
 *
 * Supabase caps an unbounded select at 1,000 rows, so a log or export read has
 * to walk ranges until a batch comes back short. Any batch error aborts the
 * whole read: partial rows are never returned as success.
 */

export type RangeResponse<T> = {
  data: T[] | null;
  error: unknown;
};

export type RangeFetcher<T> = (from: number, to: number) => Promise<RangeResponse<T>>;

export type PagedResult<T> = {
  rows: T[];
  fetched: number;
};

export async function fetchAllPages<T>(
  fetchRange: RangeFetcher<T>,
  batchSize = 500
): Promise<PagedResult<T>> {
  if (!Number.isInteger(batchSize) || batchSize <= 0) {
    throw new Error(`fetchAllPages: batchSize must be a positive integer, got ${String(batchSize)}`);
  }

  const rows: T[] = [];
  let from = 0;

  for (;;) {
    const to = from + batchSize - 1;
    const { data, error } = await fetchRange(from, to);
    if (error) throw error;

    const batch = data ?? [];
    rows.push(...batch);

    // A short batch means we reached the end. A full batch means there may be
    // more, so ask again even when the count is an exact multiple of batchSize.
    if (batch.length < batchSize) break;
    from += batchSize;
  }

  return { rows, fetched: rows.length };
}
