import { ProviderError } from "../types";

/** Upper bound on list requests per operation. */
export const MAX_PAGES = 20;

/** One page of a listing and the cursor of the next page (`undefined` after the last page). */
export type Page<T, C> = { readonly items: readonly T[]; readonly next?: C | undefined };

/**
 * Every item of a paged listing, starting at cursor `first` (a page number, an offset, an opaque
 * token…). A listing longer than `MAX_PAGES` pages fails instead of being silently truncated: a missed
 * record would turn a cleanup into a no-op or a present into a duplicate.
 */
export async function paginate<T, C>(first: C, fetchPage: (cursor: C) => Promise<Page<T, C>>): Promise<T[]> {
  const items: T[] = [];
  let cursor = first;
  for (let page = 0; page < MAX_PAGES; page++) {
    const { items: pageItems, next } = await fetchPage(cursor);
    items.push(...pageItems);
    if (next === undefined) return items;
    cursor = next;
  }
  throw new ProviderError(`DNS listing exceeds ${MAX_PAGES} pages`);
}
