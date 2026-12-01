"use client";

// 全站 ICP 备案页脚（V0.4.3 阶段二建，V0.4.4 改版）：
// 从 fixed 悬浮改为普通文档流，位于滚动内容最末尾——壳页面滚到底才见，
// 登录页贴首屏底边。备案号经 IcpProvider 注入（服务端读环境变量）。
// 未配置 READALONG_ICP_NUMBER 时不渲染。
import { useIcpNumber } from "./icp-context";
import { ICP_BEIAN_URL } from "./icp-config";

export default function SiteFooter() {
  const icpNumber = useIcpNumber();
  if (!icpNumber) return null;

  return (
    <footer className="flex justify-center px-4 pb-4 pt-6 text-xs text-slate-400">
      <a
        href={ICP_BEIAN_URL}
        target="_blank"
        rel="noopener noreferrer"
        className="hover:text-slate-600"
      >
        {icpNumber}
      </a>
    </footer>
  );
}
