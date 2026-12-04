import type { DnsProvider } from "../types";
import { quoteTxt, unquoteTxt } from "./records";

/** How an API stores one TXT value `V` in an RRset, and how to read the value back. */
export type TxtCodec<V> = { readonly encode: (value: string) => V; readonly decode: (stored: V) => string };

/** Zone-file presentation format: one quoted character-string per value. */
export const presentationFormat: TxtCodec<string> = { encode: quoteTxt, decode: unquoteTxt };

/**
 * The change that takes an RRset `S` (holding values `V`) to the wanted state. `replace` and
 * `delete` carry the set as read, so an API can make the write conditional on it.
 */
export type Transition<S, V> =
  | { readonly kind: "noop" }
  | { readonly kind: "create"; readonly values: readonly V[] }
  | { readonly kind: "replace"; readonly set: S; readonly values: readonly V[] }
  | { readonly kind: "delete"; readonly set: S };

/** The RRset after adding `value`; other values keep their stored form. */
export function adding<S, V>(set: S | undefined, values: readonly V[], value: string, codec: TxtCodec<V>): Transition<S, V> {
  if (set === undefined) return { kind: "create", values: [codec.encode(value)] };
  if (values.some((v) => codec.decode(v) === value)) return { kind: "noop" };
  return { kind: "replace", set, values: [...values, codec.encode(value)] };
}

/** The RRset after removing every stored form of `value`; an emptied set is deleted. */
export function removing<S, V>(set: S | undefined, values: readonly V[], value: string, codec: TxtCodec<V>): Transition<S, V> {
  const remaining = values.filter((v) => codec.decode(v) !== value);
  if (set === undefined || remaining.length === values.length) return { kind: "noop" };
  return remaining.length === 0 ? { kind: "delete", set } : { kind: "replace", set, values: remaining };
}

/**
 * Read-compute-write attempts when a conditional write lost to a concurrent change. This is the only
 * retry in the providers: service, rate-limit and network failures always fail fast.
 */
const MAX_ATTEMPTS = 3;

/** An API that stores a name's TXT values as one set, written as a whole. */
export type RrsetStore<S, V> = {
  readonly codec: TxtCodec<V>;
  /** The TXT RRset of `fqdn`, or `undefined` when there is none. */
  read(fqdn: string): Promise<S | undefined>;
  /** The stored values of a set that was read. */
  values(set: S): readonly V[];
  /** Apply a transition. */
  write(fqdn: string, change: Exclude<Transition<S, V>, { kind: "noop" }>): Promise<void>;
  /**
   * An optimistic-concurrency conflict (e.g. `412 Precondition Failed`): the write lost to a concurrent
   * change, so re-read and recompute (at most 3 attempts). Never a service, rate-limit or network failure.
   */
  isConflict?(error: unknown): boolean;
};

/** A `DnsProvider` over a set-valued API: read the set, compute the transition, write it. */
export function rrsetProvider<S, V>(store: RrsetStore<S, V>): DnsProvider {
  const update = async (fqdn: string, value: string, plan: typeof adding): Promise<void> => {
    for (let attempt = 1; ; attempt++) {
      const set = await store.read(fqdn);
      const change = plan(set, set === undefined ? [] : store.values(set), value, store.codec);
      if (change.kind === "noop") return;
      try {
        return await store.write(fqdn, change);
      } catch (e) {
        if (!store.isConflict?.(e) || attempt >= MAX_ATTEMPTS) throw e;
      }
    }
  };
  return {
    addTxtRecord: (fqdn, value) => update(fqdn, value, adding),
    removeTxtRecord: (fqdn, value) => update(fqdn, value, removing),
  };
}
