// 商城前端纯工具单测（V0.5 票 06）：分页计算、撒花降级、时间格式化。
import { describe, expect, it } from "vitest";
import {
  canAfford,
  clampPage,
  formatBeijingDateTime,
  isReducedMotion,
  pageCount,
  remainingAfter,
  shouldCelebrateAnimated,
  visiblePages,
} from "./shop-utils";

describe("pageCount", () => {
  it("按 pageSize 向上取整，至少 1 页", () => {
    expect(pageCount(0, 12)).toBe(1);
    expect(pageCount(1, 12)).toBe(1);
    expect(pageCount(12, 12)).toBe(1);
    expect(pageCount(13, 12)).toBe(2);
    expect(pageCount(25, 5)).toBe(5);
  });

  it("非法 total/pageSize 收敛到 1 页", () => {
    expect(pageCount(Number.NaN, 12)).toBe(1);
    expect(pageCount(-3, 12)).toBe(1);
    expect(pageCount(10, 0)).toBe(1);
    expect(pageCount(10, Number.POSITIVE_INFINITY)).toBe(1);
  });
});

describe("clampPage", () => {
  it("越界页收敛到合法范围", () => {
    expect(clampPage(0, 30, 12)).toBe(1);
    expect(clampPage(-2, 30, 12)).toBe(1);
    expect(clampPage(3, 30, 12)).toBe(3);
    expect(clampPage(9, 30, 12)).toBe(3);
  });

  it("小数页取整，非法值回 1", () => {
    expect(clampPage(2.8, 30, 12)).toBe(2);
    expect(clampPage(Number.NaN, 30, 12)).toBe(1);
  });
});

describe("visiblePages", () => {
  it("页数不超过窗口时全部显示", () => {
    expect(visiblePages(1, 3)).toEqual([1, 2, 3]);
    expect(visiblePages(2, 5)).toEqual([1, 2, 3, 4, 5]);
  });

  it("页数超过窗口时以当前页居中，且贴边不越界", () => {
    expect(visiblePages(1, 10)).toEqual([1, 2, 3, 4, 5]);
    expect(visiblePages(5, 10)).toEqual([3, 4, 5, 6, 7]);
    expect(visiblePages(10, 10)).toEqual([6, 7, 8, 9, 10]);
  });

  it("非法当前页按第 1 页处理", () => {
    expect(visiblePages(0, 10)).toEqual([1, 2, 3, 4, 5]);
    expect(visiblePages(Number.NaN, 10)).toEqual([1, 2, 3, 4, 5]);
  });
});

describe("星星判断", () => {
  it("够/不够兑换", () => {
    expect(canAfford(120, 50)).toBe(true);
    expect(canAfford(50, 50)).toBe(true);
    expect(canAfford(49, 50)).toBe(false);
  });

  it("兑换后剩余不会为负", () => {
    expect(remainingAfter(120, 50)).toBe(70);
    expect(remainingAfter(30, 50)).toBe(0);
  });
});

describe("prefers-reduced-motion", () => {
  it("查询为 true 时判定减少动态；null/undefined 视为未开启", () => {
    expect(isReducedMotion({ matches: true })).toBe(true);
    expect(isReducedMotion({ matches: false })).toBe(false);
    expect(isReducedMotion(null)).toBe(false);
    expect(isReducedMotion(undefined)).toBe(false);
  });

  it("减少动态时只保留 toast，不播放撒花", () => {
    expect(shouldCelebrateAnimated(true)).toBe(false);
    expect(shouldCelebrateAnimated(false)).toBe(true);
  });
});

describe("formatBeijingDateTime", () => {
  it("SQLite UTC 串按 +8 折算到北京时间（分钟精度）", () => {
    expect(formatBeijingDateTime("2026-12-03 10:00:00")).toBe(
      "2026-12-03 18:00"
    );
    expect(formatBeijingDateTime("2026-12-03T10:05:30Z")).toBe(
      "2026-12-03 18:05"
    );
  });

  it("跨北京午夜正确进位", () => {
    expect(formatBeijingDateTime("2026-12-03 20:30:00")).toBe(
      "2026-12-04 04:30"
    );
  });

  it("无法解析时原样返回，避免把 Invalid Date 显示给用户", () => {
    expect(formatBeijingDateTime("not-a-date")).toBe("not-a-date");
  });
});
