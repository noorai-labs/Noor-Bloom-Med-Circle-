
export interface QueryResult<T = unknown> {
  rows: T[];
  changes: number;
}

export interface Statement {
  sql: string;
  params?: unknown[];
}

export interface DatabaseAdapter {
  query<T = unknown>(sql: string, params?: unknown[]): Promise<T[]>;

  queryOne<T = unknown>(sql: string, params?: unknown[]): Promise<T | null>;

  execute(sql: string, params?: unknown[]): Promise<QueryResult>;

  batch(statements: Statement[]): Promise<QueryResult[]>;

  transaction<T>(fn: (tx: DatabaseAdapter) => Promise<T>): Promise<T>;
}
