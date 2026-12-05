import { describe, it, expect } from "vitest";
import { mapScoreToStars } from "./stars";

describe("星级映射", () => {
  it("90 分及以上为三星（含边界）", () => {
    expect(mapScoreToStars(90)).toBe(3);
    expect(mapScoreToStars(100)).toBe(3);
  });

  it("89 分为两星（三星线下）", () => {
    expect(mapScoreToStars(89)).toBe(2);
  });

  it("70 分为两星（含边界）", () => {
    expect(mapScoreToStars(70)).toBe(2);
  });

  it("69 分为一星（两星线下）", () => {
    expect(mapScoreToStars(69)).toBe(1);
  });

  it("60 分为一星（含边界）", () => {
    expect(mapScoreToStars(60)).toBe(1);
  });

  it("59 分及以下为 0 星", () => {
    expect(mapScoreToStars(59)).toBe(0);
    expect(mapScoreToStars(0)).toBe(0);
  });
});
