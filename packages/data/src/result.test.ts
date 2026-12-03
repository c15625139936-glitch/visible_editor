import { describe, expect, it } from "vitest";
import { toDataError, toResult } from "./result";

const pgError = (code: string): { code: string; message: string; details: string; hint: string } => ({
  code,
  message: `raw ${code}`,
  details: "",
  hint: "",
});

describe("toDataError 映射表（CHG-033 §5）", () => {
  it("23505 -> CONFLICT、23514 -> VALIDATION，且这一对没有写反", () => {
    expect(toDataError(pgError("23505")).code).toBe("CONFLICT");
    expect(toDataError(pgError("23514")).code).toBe("VALIDATION");
    // 反向断言：确认没串（A6 的核心：这对最容易写反）
    expect(toDataError(pgError("23514")).code).not.toBe("CONFLICT");
    expect(toDataError(pgError("23505")).code).not.toBe("VALIDATION");
  });

  it("42501 与 PGRST301 -> UNAUTHORIZED", () => {
    expect(toDataError(pgError("42501")).code).toBe("UNAUTHORIZED");
    expect(toDataError(pgError("PGRST301")).code).toBe("UNAUTHORIZED");
  });

  it("PGRST116 -> NOT_FOUND", () => {
    expect(toDataError(pgError("PGRST116")).code).toBe("NOT_FOUND");
  });

  it("传输层错误 -> NETWORK", () => {
    expect(toDataError(new TypeError("fetch failed")).code).toBe("NETWORK");
    expect(toDataError(new Error("getaddrinfo ENOTFOUND db.local")).code).toBe("NETWORK");
    expect(toDataError(new Error("connect ETIMEDOUT")).code).toBe("NETWORK");
  });

  it("其余 -> UNKNOWN", () => {
    expect(toDataError(new Error("boom")).code).toBe("UNKNOWN");
    expect(toDataError(null).code).toBe("UNKNOWN");
  });

  it("原始错误进 cause，不拼进 message", () => {
    const err = pgError("23505");
    const d = toDataError(err);
    expect(d.cause).toBe(err);
    expect(d.message).not.toContain("23505");
  });

  it("toResult 产出 ok:false", () => {
    const r = toResult<number>(pgError("42501"));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("UNAUTHORIZED");
  });
});
