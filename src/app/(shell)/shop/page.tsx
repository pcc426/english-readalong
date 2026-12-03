// 星星商城（V0.5 票 06）：壳内页面。数据与交互全部在客户端 ShopView，
// 未登录访问由 (shell)/layout.tsx 统一重定向到登录页。
import { ShopView } from "@/components/shop/ShopView";

export default function ShopPage() {
  return <ShopView />;
}
