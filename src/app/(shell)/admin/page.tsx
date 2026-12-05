"use client";

// 管理页：两列看板（V0.5.1，原型 .scratch/v05.1/prototype-admin-layout.html 方案 A）。
// 一级入口：教材内容制作 → /admin/standard；奖品管理 → /admin/shop（兑换记录在其 tab 内）。
// 后续新增一级入口继续在下方两列排布。
//
// 教材内容可见性（v0.3.6 / V0.5.1 整改）：本页只读展示当前状态，**不提供开关**。
// 打开标准内容对家庭账号可见是强监管功能，切换必须由运维在服务器执行
// scripts/set-content-visibility.ts（见 docs/deploy.md「教材内容可见性」），
// 页面不渲染任何可切换控件，PUT /api/admin/content-visibility 已移除。
//
// 账号管理界面已下线（V0.4.4，ADR-0006）；账号开通与密码重置见 docs/deploy.md「账号运维」。
// V0.2.5（票 01）从 (shell) 外移入壳内；URL 仍为 /admin。加载时经 /api/auth/me 判定权限。
// UI 不做自动化测试，走手工验收清单。
import { useEffect, useState } from "react";

type AccessState = "loading" | "allowed" | "denied";

interface KanbanItem {
  href: string;
  icon: string;
  iconBg: string;
  title: string;
  description: string;
  /** 箭头颜色 */
  tone: "emerald" | "violet";
}

const KANBAN_ITEMS: KanbanItem[] = [
  {
    href: "/admin/standard",
    icon: "📚",
    iconBg: "bg-emerald-50",
    title: "教材内容制作",
    description: "上传 → 校对 → 定稿，制作沪教版教材内容。",
    tone: "emerald",
  },
  {
    href: "/admin/shop",
    icon: "🎁",
    iconBg: "bg-violet-50",
    title: "奖品管理",
    description: "配置星星商城的奖品、库存与兑换记录。",
    tone: "violet",
  },
];

/** 只读状态行：教材内容可见性。开关不在界面，切换须走服务器脚本。 */
function VisibilityStatus() {
  const [isPublic, setIsPublic] = useState<boolean | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/admin/content-visibility")
      .then(async (res) => {
        if (!res.ok) return null;
        return (await res.json()) as { standardContentPublic?: boolean } | null;
      })
      .then((body) => {
        if (!cancelled && body) setIsPublic(body.standardContentPublic === true);
      })
      .catch(() => {
        // 读取失败保持未知，不阻断页面
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div
      className="mt-6 flex items-center gap-3 rounded-[18px] bg-slate-100 px-5 py-3.5 text-sm text-slate-500"
      role="status"
    >
      <span className="text-base" aria-hidden>
        🔒
      </span>
      <span>
        教材内容可见性：
        <b className="text-slate-600">
          {isPublic === null
            ? "读取中…"
            : isPublic
              ? "对家庭账号开放"
              : "仅管理员可见"}
        </b>
        {isPublic !== null && isPublic && "（如需收紧请执行服务器脚本）"}
        {isPublic !== null && !isPublic && " · 调整需在服务器执行脚本"}
      </span>
    </div>
  );
}

export default function AdminPage() {
  const [access, setAccess] = useState<AccessState>("loading");

  useEffect(() => {
    let cancelled = false;
    fetch("/api/auth/me")
      .then(async (res) => {
        if (!res.ok) return null;
        return (await res.json()) as { account?: { isAdmin?: boolean } } | null;
      })
      .then((body) => {
        if (!cancelled) setAccess(body?.account?.isAdmin ? "allowed" : "denied");
      })
      .catch(() => {
        if (!cancelled) setAccess("denied");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <>
      {access === "loading" && (
        <div className="flex min-h-full items-center justify-center px-5 py-10">
          <p className="text-lg text-slate-400">加载中…</p>
        </div>
      )}
      {access === "denied" && (
        <div className="flex min-h-full items-center justify-center px-5 py-10">
          <div className="w-full max-w-sm rounded-3xl bg-white p-8 text-center shadow-md ring-1 ring-slate-100">
            <h1 className="text-2xl font-bold tracking-tight">无权限</h1>
            <p className="mt-3 text-lg text-slate-500">
              此页面仅管理员可见，请用管理员账号登录。
            </p>
          </div>
        </div>
      )}
      {access === "allowed" && (
        <div className="mx-auto max-w-5xl px-6 py-8">
          <h1 className="text-3xl font-bold tracking-tight">管理</h1>

          {/* 一级入口看板：两列网格，后续新入口继续向下排 */}
          <div className="mt-8 grid grid-cols-1 gap-6 md:grid-cols-2">
            {KANBAN_ITEMS.map((item) => (
              <a
                key={item.href}
                href={item.href}
                className="flex flex-col gap-3.5 rounded-[28px] border border-slate-100 bg-white px-7 py-7 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md active:bg-slate-50"
              >
                <span
                  className={`flex h-16 w-16 items-center justify-center rounded-[20px] text-3xl ${item.iconBg}`}
                  aria-hidden
                >
                  {item.icon}
                </span>
                <span className="text-[22px] font-bold tracking-tight">
                  {item.title}
                </span>
                <span className="flex-1 text-[15px] leading-relaxed text-slate-500">
                  {item.description}
                </span>
                <span
                  className={`text-[15px] font-bold ${
                    item.tone === "emerald"
                      ? "text-emerald-600"
                      : "text-violet-600"
                  }`}
                >
                  进入 →
                </span>
              </a>
            ))}
          </div>

          <VisibilityStatus />
        </div>
      )}
    </>
  );
}
