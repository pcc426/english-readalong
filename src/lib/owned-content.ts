// 按账号组装内容视图（票 10 归属隔离）。
// 内容视图层（src/lib/content/view.ts）的统计口径是全量的、且不在本票的文件
// 所有权内；归属覆盖逻辑收敛在这里，供单元详情路由/页面与单元列表路由共用，
// 避免补丁散落多处漂移。等视图层原生支持账号维度后可整体下沉。
import { openDb, dbPath } from "@/lib/db";
import {
  getContentDetail,
  getContentOverview,
  type ContentDetail,
  type ContentOverview,
} from "@/lib/content/view";
import { listContent } from "@/lib/content/loader";
import { bestAttemptsBySentence, completionDistribution } from "@/lib/domain/stats";
import { encouragementFor } from "@/lib/domain/encouragement";
import { beijingToday } from "@/lib/domain/beijing-date";
import { latestAwardedRunStars, weeklyRunsFor } from "@/lib/domain/star-ledger";
import { statSync } from "node:fs";
import { mediaUrl } from "@/lib/media-url";
import { videoAbsPath } from "@/lib/drafts/storage";

/**
 * 内部 /media/ 地址 → 鉴权媒体路由（票 01/05）：上传类内容（自定义与标准上传）
 * 改写为 /api/media/<accountId>/<file>；随代码内容的裸文件名改写为
 * /api/media/shipped/<file>。poster 与 video 同形，共用本改写。
 */
function authMediaUrl(source: string, ref: string): string {
  if (source === "custom-upload" || source === "standard-upload") {
    return mediaUrl(ref.replace(/^\/media\//, ""));
  }
  if (ref.startsWith("/media/")) {
    const name = ref.slice("/media/".length);
    return `/api/media/shipped/${encodeURIComponent(name)}`;
  }
  return ref;
}

/**
 * 封面地址（V0.4.4）：换封面是原地覆盖固定路径，上传类封面用文件 mtime 作
 * ?v= 破缓存（stat 失败按无版本处理）；其余沿用 authMediaUrl 改写。
 */
function authPosterUrl(source: string, ref: string): string {
  const url = authMediaUrl(source, ref);
  if (source !== "custom-upload" && source !== "standard-upload") return url;
  try {
    const mtime = statSync(videoAbsPath(ref.replace(/^\/media\//, ""))).mtimeMs;
    return `${url}?v=${Math.round(mtime)}`;
  } catch {
    return url;
  }
}

/**
 * 单元详情（按账号）：句子最好成绩只取本人练习记录。
 * 自定义内容的视频引用是 <accountId>/<file>（票 09 定稿契约），
 * 统一改写为鉴权媒体路由地址；标准内容保持公开静态路径。
 * 内容不可见（不存在/他人的自定义内容/关闭态下的标准内容）返回 null。
 * allowStandard（v0.3.6）：标准内容可见性开关关闭时，非管理员按不存在处理。
 */
export function ownedContentDetail(
  contentId: string,
  accountId: string,
  options: { allowStandard: boolean }
): ContentDetail | null {
  const unit = getContentDetail(contentId, { accountId });
  if (!unit) return null;
  if (unit.type === "standard" && !options.allowStandard) return null;

  const db = openDb(dbPath());
  try {
    const bestByIndex = bestAttemptsBySentence(db, unit.id, { owner: accountId });
    for (const s of unit.sentences) {
      const best = bestByIndex.get(s.index);
      s.bestScore = best?.score ?? null;
      s.bestAt = best?.createdAt ?? null;
    }
    unit.weeklyRuns = weeklyRunsFor(db, accountId, unit.id, beijingToday());
  } finally {
    db.close();
  }

  // 上传类内容（自定义与标准）的视频引用是 <accountId>/<file>（票 09/12 定稿契约），
  // 统一改写为鉴权媒体路由地址；随代码的标准内容（video 是文件名）同样不静态公开，
  // 走 /api/media/shipped/<文件名> 鉴权命名空间。封面（票 01）与视频同一套改写。
  unit.video = authMediaUrl(unit.source, unit.video);
  if (unit.poster) {
    unit.poster = authPosterUrl(unit.source, unit.poster);
  }
  return unit;
}

/**
 * 内容列表（按账号）：可见性走内容缝（标准全部 + 本账号自定义，
 * spec「内容列表接口」），完成度分布与鼓励语只按本人练习记录计算。
 * onlyStandard（V0.2 整改）：「教材内容」页只显示平台公开的标准内容
 * （spec 界面布局「教材内容=平台公开的沪教版标准内容」），
 * 本账号自定义内容改由「自定义内容」页经 /api/drafts 展示。
 */
export function ownedContentOverview(
  accountId: string,
  options: { onlyStandard?: boolean } = {}
): ContentOverview[] {
  const query = options.onlyStandard ? {} : { accountId };
  const units = getContentOverview(query);
  const packs = new Map(listContent(query).map((p) => [p.id, p] as const));
  const db = openDb(dbPath());
  try {
    const today = beijingToday();
    for (const u of units) {
      const pack = packs.get(u.id);
      if (!pack) continue;
      const dist = completionDistribution(db, pack, { owner: accountId });
      u.percentages = dist.percentages;
      u.encouragement = encouragementFor(dist);
      // 最近一次完整练习的入账星与本周入账次数（V0.4 账本口径）
      u.latestRunStars = latestAwardedRunStars(db, accountId, pack.id);
      u.weeklyRuns = weeklyRunsFor(db, accountId, pack.id, today);
      // 封面（票 05 网格卡）：列表行的 /media/ 内部地址同样改写为鉴权路由
      // （V0.4.4 换封面原地覆盖，上传类带 mtime 版本破缓存）
      if (u.poster) {
        u.poster = authPosterUrl(u.source, u.poster);
      }
    }
  } finally {
    db.close();
  }
  return units;
}
