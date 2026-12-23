import { describe, expect, it } from "vitest";
import { formatInteger, formatMoney, formatNumber } from "./format";

describe("数字格式", () => {
  it("整数与图表数字不使用千位分隔符", () => {
    expect(formatInteger(1000)).toBe("1000");
    expect(formatNumber(12345.678)).toBe("12345.678");
  });

  it("金额保留两位小数且不使用千位分隔符", () => {
    expect(formatMoney(123456789, "USD")).toBe("USD 1234567.89");
    expect(formatMoney(100000, "")).toBe("金额 1000.00");
  });
});
