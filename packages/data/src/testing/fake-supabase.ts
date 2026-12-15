/**
 * 内存假 client（T23 测试夹具）。**不从 index 导出、不进产物**（§7）。
 *
 * 只需实现 `create-data-api.ts` 真正用到的那一小块 SupabaseClient 表面：
 *   from(table).{select,insert,update,delete,eq,neq,is,not,order,limit,single} 且可 await；
 *   storage.from(bucket).{createSignedUrl,createSignedUploadUrl,remove}。
 * 在测试里以 `as unknown as SupabaseClient` 注入；真库集成（RLS 拒绝路径）归 T25。
 *
 * 有意模拟的约束：主键唯一 -> 返回 code '23505'；`.single()` 命中 0 行 -> 'PGRST116'。
 * 不模拟 CHECK/RLS（那是真库的事）；A6 的错误映射用合成对象直接测 `toDataError`。
 */
import type { Row } from "../rows";

type Operator = "eq" | "neq" | "gt" | "gte" | "lt" | "lte" | "is" | "like";

type Filter = {
  readonly kind: "eq" | "neq" | "is" | "not";
  readonly column: string;
  readonly op?: Operator;
  readonly value: unknown;
};

type QueryOp = "select" | "insert" | "update" | "delete";

type BuilderResult = {
  readonly data: unknown;
  readonly error: { readonly code: string; readonly message: string } | null;
  readonly count: number | null;
  readonly status: number;
  readonly statusText: string;
};

// 主键改成"列数组"：doc_versions 是复合主键 (project_id, version)，单列写法表达不了。
const PRIMARY_KEYS: Readonly<Record<string, readonly string[]>> = {
  projects: ["id"],
  docs: ["project_id"],
  assets: ["id"],
  doc_versions: ["project_id", "version"],
};

function compare(a: unknown, op: Operator, b: unknown): boolean {
  switch (op) {
    case "eq":
    case "is":
      return a === b;
    case "neq":
      return a !== b;
    case "gt":
      return (a as number) > (b as number);
    case "gte":
      return (a as number) >= (b as number);
    case "lt":
      return (a as number) < (b as number);
    case "lte":
      return (a as number) <= (b as number);
    case "like":
      return String(a).includes(String(b).replace(/[%_]/g, ""));
    default:
      return false;
  }
}

function filterValue(filter: Filter, row: Row): boolean {
  const value = row[filter.column];
  if (filter.kind === "eq") return value === filter.value;
  if (filter.kind === "neq") return value !== filter.value;
  if (filter.kind === "is") return value === filter.value;
  // kind === "not"：取反 (column op value)
  return !compare(value, filter.op ?? "eq", filter.value);
}

export class FakeSupabaseClient {
  readonly tables: Record<string, Row[]> = { projects: [], docs: [], assets: [], doc_versions: [] };
  /** 写入次数（insert/update/delete 各计一次），供 A8 断言"坏文档零写入"。 */
  writes = 0;
  /** 置为 true 后 from() 直接抛，模拟断网/异常（A5）。 */
  throwOnFrom = false;
  /** 记录被 remove 的存储对象路径，供删除顺序断言。 */
  readonly removedObjects: string[] = [];

  private currentBucket = "";

  from(table: string): FakeQueryBuilder {
    if (this.throwOnFrom) throw new Error("boom");
    return new FakeQueryBuilder(this, table);
  }

  // 显式注解：字段初始化式里的箭头函数 return this，推断类型会引用不可访问的 this（TS2527）。
  // 注解成具体类名即可，不是逻辑错。
  readonly storage: { from(bucket: string): FakeSupabaseClient } = {
    from: (bucket: string) => {
      this.currentBucket = bucket;
      return this;
    },
  };

  createSignedUrl(path: string, _expiresIn: number): Promise<{ data: { signedUrl: string } | null; error: null }> {
    return Promise.resolve({ data: { signedUrl: `https://fake.storage/${this.currentBucket}/${path}?t=signed` }, error: null });
  }

  createSignedUploadUrl(path: string): Promise<{ data: { signedUrl: string; token: string; path: string } | null; error: null }> {
    return Promise.resolve({ data: { signedUrl: `https://fake.storage/${this.currentBucket}/${path}?upload=signed`, token: "tok", path }, error: null });
  }

  remove(paths: string[]): Promise<{ data: { path: string }[] | null; error: null }> {
    this.removedObjects.push(...paths);
    return Promise.resolve({ data: paths.map((p) => ({ path: p })), error: null });
  }
}

class FakeQueryBuilder implements PromiseLike<BuilderResult> {
  private op: QueryOp = "select";
  private readonly filters: Filter[] = [];
  private payload: Row = {};
  private wantSingle = false;
  private orderColumn: string | null = null;
  private orderAscending = true;
  private limitCount: number | null = null;

  constructor(
    private readonly store: FakeSupabaseClient,
    private readonly table: string,
  ) {}

  select(_columns?: string): this {
    if (this.op !== "insert" && this.op !== "update" && this.op !== "delete") this.op = "select";
    return this;
  }

  insert(values: Row): this {
    this.op = "insert";
    this.payload = { ...values };
    return this;
  }

  update(values: Row): this {
    this.op = "update";
    this.payload = { ...values };
    return this;
  }

  delete(): this {
    this.op = "delete";
    return this;
  }

  eq(column: string, value: unknown): this {
    this.filters.push({ kind: "eq", column, value });
    return this;
  }

  neq(column: string, value: unknown): this {
    this.filters.push({ kind: "neq", column, value });
    return this;
  }

  is(column: string, value: unknown): this {
    this.filters.push({ kind: "is", column, value });
    return this;
  }

  not(column: string, operator: Operator, value: unknown): this {
    this.filters.push({ kind: "not", column, op: operator, value });
    return this;
  }

  order(column: string, options?: { ascending?: boolean }): this {
    this.orderColumn = column;
    this.orderAscending = options?.ascending ?? true;
    return this;
  }

  limit(n: number): this {
    this.limitCount = n;
    return this;
  }

  single(): this {
    this.wantSingle = true;
    return this;
  }

  maybeSingle(): this {
    this.wantSingle = true;
    return this;
  }

  then<TResult1 = BuilderResult, TResult2 = never>(
    onfulfilled?: ((value: BuilderResult) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): PromiseLike<TResult1 | TResult2> {
    return Promise.resolve(this.execute()).then(onfulfilled, onrejected);
  }

  private matches(): Row[] {
    const rows = this.store.tables[this.table] ?? [];
    return rows.filter((row) => this.filters.every((f) => filterValue(f, row)));
  }

  private sorted(rows: Row[]): Row[] {
    if (this.orderColumn === null) return rows;
    const column = this.orderColumn;
    const dir = this.orderAscending ? 1 : -1;
    return [...rows].sort((a, b) => {
      const av = a[column] as number;
      const bv = b[column] as number;
      if (av === bv) return 0;
      return av > bv ? dir : -dir;
    });
  }

  private finish(rows: Row[]): BuilderResult {
    if (this.wantSingle) {
      if (rows.length === 0) {
        return { data: null, error: { code: "PGRST116", message: "JSON object requested, multiple (or no) rows returned" }, count: null, status: 406, statusText: "Not Acceptable" };
      }
      return { data: rows[0] as Row, error: null, count: rows.length, status: 200, statusText: "OK" };
    }
    return { data: rows, error: null, count: rows.length, status: 200, statusText: "OK" };
  }

  private execute(): BuilderResult {
    const table = this.store.tables[this.table];
    if (!table) return { data: null, error: { code: "42P01", message: `no such table: ${this.table}` }, count: null, status: 404, statusText: "Not Found" };

    if (this.op === "insert") {
      // `k in payload` 必须有：payload 少给一列时 undefined === undefined 会假撞主键。
      const pks = PRIMARY_KEYS[this.table];
      if (pks && table.some((row) => pks.every((k) => k in this.payload && row[k] === this.payload[k]))) {
        return { data: null, error: { code: "23505", message: "duplicate key value violates unique constraint" }, count: null, status: 409, statusText: "Conflict" };
      }
      const stored: Row = { ...this.payload };
      table.push(stored);
      this.store.writes += 1;
      return this.finish([stored]);
    }

    if (this.op === "update") {
      const hit = this.matches();
      for (const row of hit) Object.assign(row, this.payload);
      this.store.writes += 1;
      return this.finish(hit);
    }

    if (this.op === "delete") {
      const hit = this.matches();
      const set = new Set(hit);
      this.store.tables[this.table] = table.filter((row) => !set.has(row));
      this.store.writes += 1;
      return this.finish(hit);
    }

    const selected = this.sorted(this.matches());
    // limit 只作用于 select；insert / update / delete 走上面的分支，不受影响。
    return this.finish(this.limitCount === null ? selected : selected.slice(0, this.limitCount));
  }
}

/** 便捷构造：返回可直接 `as unknown as SupabaseClient` 注入的假 client。 */
export function createFakeClient(seed?: Partial<Record<string, Row[]>>): FakeSupabaseClient {
  const client = new FakeSupabaseClient();
  if (seed) {
    for (const [table, rows] of Object.entries(seed)) {
      if (rows) client.tables[table] = rows.map((row) => ({ ...row }));
    }
  }
  return client;
}
