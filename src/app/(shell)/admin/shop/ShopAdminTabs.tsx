"use client";

// 管理端商城 tab 条（V0.5 票 07）：奖品管理 / 兑换记录互相跳转，样式对齐原型 M1/M2。
export function ShopAdminTabs({
  active,
}: {
  active: "prizes" | "redemptions";
}) {
  const base =
    "rounded-full px-5 py-2 text-sm font-bold shadow-sm transition-colors";
  return (
    <nav className="mb-5 flex gap-2.5" aria-label="星星商城管理">
      <a
        href="/admin/shop"
        aria-current={active === "prizes" ? "page" : undefined}
        className={`${base} ${
          active === "prizes"
            ? "bg-violet-600 text-white"
            : "bg-white text-slate-600 hover:text-slate-800"
        }`}
      >
        奖品管理
      </a>
      <a
        href="/admin/shop/redemptions"
        aria-current={active === "redemptions" ? "page" : undefined}
        className={`${base} ${
          active === "redemptions"
            ? "bg-violet-600 text-white"
            : "bg-white text-slate-600 hover:text-slate-800"
        }`}
      >
        兑换记录
      </a>
    </nav>
  );
}
