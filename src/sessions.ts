import { randomBytes } from "node:crypto";
import { LIMITS } from "./constants.js";
import { ExpiringStore } from "./store.js";

export interface ReturnedJob {
  id: string;
  key: string;
}

export interface Seen {
  ids: Set<string>;
  keys: Set<string>;
}

interface Chain {
  returned: ReturnedJob[];
  // How many returned jobs came before each cursor this chain handed out.
  issued: Map<string, number>;
}

// Jobs already returned along one chain of cursors, so continuing a chain never repeats them.
export class SearchSessions {
  private readonly chains: ExpiringStore<Chain>;

  constructor(now: () => number = Date.now) {
    this.chains = new ExpiringStore(LIMITS.storeTtlMs, LIMITS.maxSearchSessions, now);
  }

  newChainId(): string {
    return randomBytes(4).toString("hex");
  }

  // Jobs returned before this cursor was handed out; nothing for a new or forgotten chain.
  seenBefore(chainId: string, cursor: string | null): Seen {
    const chain = this.chains.get(chainId);
    const count = chain && cursor ? (chain.issued.get(cursor) ?? 0) : 0;
    const prefix = chain ? chain.returned.slice(0, count) : [];
    return { ids: new Set(prefix.map((j) => j.id)), keys: new Set(prefix.map((j) => j.key)) };
  }

  record(chainId: string, cursor: string | null, jobs: ReturnedJob[], nextCursor: string | null): void {
    const chain = this.chains.get(chainId) ?? { returned: [], issued: new Map<string, number>() };
    const count = cursor ? (chain.issued.get(cursor) ?? 0) : 0;
    const following = chain.returned.slice(count, count + jobs.length);
    const same = following.length === jobs.length && following.every((j, i) => j.id === jobs[i]?.id);
    if (!same) {
      chain.returned = [...chain.returned.slice(0, count), ...jobs];
      for (const [issuedCursor, n] of chain.issued) if (n > count) chain.issued.delete(issuedCursor);
    }
    if (nextCursor) chain.issued.set(nextCursor, count + jobs.length);
    this.chains.set(chainId, chain);
  }

  get size(): number {
    return this.chains.size;
  }
}
