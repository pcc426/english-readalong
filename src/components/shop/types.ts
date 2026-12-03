// 家庭端商城（V0.5 票 06）组件间共享的响应类型。
// 与 GET /api/shop、POST /api/shop/redeem、GET /api/shop/redemptions 的字段一一对应，
// 壳只走 HTTP，不从 src/lib 引服务端类型。

export interface ShopPrize {
  id: string;
  name: string;
  starCost: number;
  /** 售罄（库存 0）：家庭端仍返回，卡片置灰 + 邮戳 + 禁用 */
  soldOut: boolean;
  /** 已鉴权的 /api/media/shop/... 地址，按首图排序 */
  photos: string[];
}

export interface RedemptionRecord {
  id: string;
  prizeId: string;
  /** 兑换时的奖品名快照 */
  prizeName: string;
  stars: number;
  /** SQLite 的 UTC "YYYY-MM-DD HH:MM:SS" */
  createdAt: string;
}

export interface Paged<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface ShopListResponse {
  availableStars: number;
  prizes: Paged<ShopPrize>;
}

export interface RedeemResponse {
  starsSpent: number;
  remainingStars: number;
  redemption: RedemptionRecord;
}

/** 撒花 + toast 的一次触发（id 变化即重播） */
export interface Celebration {
  id: number;
  message: string;
}
