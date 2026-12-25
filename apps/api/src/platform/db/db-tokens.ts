import { PoolClient } from "pg";

export const DB_POOL = Symbol("DB_POOL");

export type DBPool = {
  connect(): Promise<PoolClient>;
};
