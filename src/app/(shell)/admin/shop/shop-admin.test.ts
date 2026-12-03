import { describe, expect, it } from "vitest";
import {
  clampPage,
  pageCount,
  pagerItems,
  shopAdminErrorText,
} from "./shop-admin";

describe("shop-admin 分页", () => {
  it("pageCount 至少 1 页，正常向上取整", () => {
    expect(pageCount(0, 5)).toBe(1);
    expect(pageCount(-1, 5)).toBe(1);
    expect(pageCount(1, 5)).toBe(1);
    expect(pageCount(5, 5)).toBe(1);
    expect(pageCount(6, 5)).toBe(2);
    expect(pageCount(11, 10)).toBe(2);
    expect(pageCount(Number.NaN, 10)).toBe(1);
    expect(pageCount(10, 0)).toBe(1);
  });

  it("clampPage 把页码夹在有效范围", () => {
    expect(clampPage(3, 11, 5)).toBe(3);
    expect(clampPage(9, 11, 5)).toBe(3);
    expect(clampPage(0, 11, 5)).toBe(1);
    expect(clampPage(-2, 11, 5)).toBe(1);
    expect(clampPage(2.7, 11, 5)).toBe(2);
    expect(clampPage(5, 0, 5)).toBe(1);
  });

  it("pagerItems 页数少时全展示，页数多时首尾+当前页附近+省略", () => {
    expect(pagerItems(1, 1)).toEqual([1]);
    expect(pagerItems(2, 4)).toEqual([1, 2, 3, 4]);
    expect(pagerItems(1, 10)).toEqual([1, 2, "gap", 10]);
    expect(pagerItems(5, 10)).toEqual([1, "gap", 4, 5, 6, "gap", 10]);
    expect(pagerItems(10, 10)).toEqual([1, "gap", 9, 10]);
    // 越界当前页夹回有效范围
    expect(pagerItems(99, 10)).toEqual([1, "gap", 9, 10]);
  });
});

describe("shopAdminErrorText", () => {
  it("业务错误码翻译成中文提示", () => {
    expect(
      shopAdminErrorText(409, { error: { code: "has_redemptions" } })
    ).toBe("有兑换记录，只能下架");
    expect(shopAdminErrorText(409, { error: { code: "last_photo" } })).toBe(
      "至少保留一张照片"
    );
    expect(shopAdminErrorText(409, { error: { code: "photo_limit" } })).toBe(
      "每个奖品最多 3 张照片"
    );
    expect(
      shopAdminErrorText(400, { error: { code: "INVALID_ORDER" } })
    ).toBe("照片顺序不正确，请刷新后重试");
    expect(
      shopAdminErrorText(400, { error: { code: "UNSUPPORTED_FORMAT" } })
    ).toBe("仅支持 JPG / PNG / WebP 图片");
  });

  it("未映射时用服务端 message，再退回状态码", () => {
    expect(
      shopAdminErrorText(400, {
        error: { code: "SOMETHING_ELSE", message: "库存不对" },
      })
    ).toBe("库存不对");
    expect(shopAdminErrorText(500, null)).toBe("请求失败（500），请重试");
    expect(shopAdminErrorText(418, { error: { message: "   " } })).toBe(
      "请求失败（418），请重试"
    );
  });
});
