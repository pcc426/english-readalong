"use client";

// ICP 备案号的客户端注入缝（V0.4.4）：
// 备案号在根布局（服务端组件）读环境变量，经本 provider 注入客户端树，
// 供壳 <main> 滚动区与登录页各自渲染的 SiteFooter 取值。保持备案号服务端读取，
// 不引入 NEXT_PUBLIC_*（延续 V0.4.3「备案号不进客户端 bundle」的取向）。
import { createContext, useContext, type ReactNode } from "react";

const IcpNumberContext = createContext<string | null>(null);

export function IcpProvider({
  value,
  children,
}: {
  value: string | null;
  children: ReactNode;
}) {
  return (
    <IcpNumberContext.Provider value={value}>
      {children}
    </IcpNumberContext.Provider>
  );
}

/** 当前站点的备案号；未配置为 null（页脚不渲染）。 */
export function useIcpNumber(): string | null {
  return useContext(IcpNumberContext);
}
