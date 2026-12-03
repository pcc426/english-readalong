"use client";

// 管理端商城两页共用门禁（V0.5 票 07）：非管理员的加载/无权限卡与 /admin 页保持一致。
// access 由 ../standard/types 的 useAdminAccess 提供，不新造权限判定。
import type { ReactNode } from "react";
import type { AccessState } from "../standard/types";

export function AdminGate({
  access,
  children,
}: {
  access: AccessState;
  children: ReactNode;
}) {
  if (access === "loading") {
    return (
      <div className="flex min-h-full items-center justify-center px-5 py-10">
        <p className="text-lg text-slate-400">加载中…</p>
      </div>
    );
  }
  if (access === "denied") {
    return (
      <div className="flex min-h-full items-center justify-center px-5 py-10">
        <div className="w-full max-w-sm rounded-3xl bg-white p-8 text-center shadow-md ring-1 ring-slate-100">
          <h1 className="text-2xl font-bold tracking-tight">无权限</h1>
          <p className="mt-3 text-lg text-slate-500">
            此页面仅管理员可见，请用管理员账号登录。
          </p>
        </div>
      </div>
    );
  }
  return <>{children}</>;
}
