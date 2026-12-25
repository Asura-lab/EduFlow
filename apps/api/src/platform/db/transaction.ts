import { PoolClient } from "pg";

// Anything that can run SQL inside a transaction: pool client or a nested transaction handle.
export type QueryableClient = Pick<PoolClient, "query">;

// Runs fn on an existing client inside a SAVEPOINT so inner failures roll back to the
// savepoint instead of poisoning the whole outer transaction.
export async function withTransaction<T>(
  client: QueryableClient,
  fn: (tx: QueryableClient) => Promise<T>,
): Promise<T> {
  await client.query("SAVEPOINT eduflow_nested");
  try {
    const result = await fn(client);
    await client.query("RELEASE SAVEPOINT eduflow_nested");
    return result;
  } catch (err) {
    await client.query("ROLLBACK TO SAVEPOINT eduflow_nested");
    throw err;
  }
}
