import type postgres from "postgres";

// A transaction pooler can accept startup parameters without applying them.
// Keep the settings and the protected work on the same borrowed backend.
export async function applyTransactionLimits(tx: postgres.TransactionSql) {
  await tx.unsafe(
    "SET LOCAL statement_timeout = '15s'; SET LOCAL lock_timeout = '5s'; SET LOCAL TIME ZONE 'UTC'"
  ).simple();
}

export function boundedTransaction<T>(pool: postgres.Sql, work: (tx: postgres.TransactionSql) => Promise<T>) {
  return pool.begin(async tx => {
    await applyTransactionLimits(tx);
    return work(tx);
  });
}

// Adapter for Drizzle's postgres-js driver. Explicit transactions get a
// configured client once. Standalone queries use one short transaction.
// Drizzle chooses row objects or .values() before awaiting the query.
export function transactionPool(pool: postgres.Sql) {
  const begin = <T>(work: (tx: postgres.TransactionSql) => Promise<T>) =>
    boundedTransaction(pool, work);
  function unsafe(...args: Parameters<postgres.Sql["unsafe"]>) {
    const objects = () => begin(async tx => tx.unsafe(...args));
    let pending: ReturnType<typeof objects> | undefined;
    return {
      then(...callbacks: Parameters<ReturnType<typeof objects>["then"]>) {
        return (pending ??= objects()).then(...callbacks);
      },
      values: () => begin(async tx => tx.unsafe(...args).values()),
    };
  }
  return new Proxy(pool, {
    get(target, property) {
      if (property === "begin") return begin;
      if (property === "unsafe") return unsafe;
      return Reflect.get(target, property);
    },
  });
}
