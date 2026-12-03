"use client";

// 奖品新建/编辑弹框（V0.5 票 07）：宽弹框 + 照片即时管理。
// - 编辑：照片上传/删除/排序/设首图都直接调票 05 的管理端点，结果立即生效；
// - 新建：照片先存本地预览（服务端要求奖品行先存在），保存时先建奖品再按当前顺序逐张上传；
//   任一张上传失败会补偿删除刚建的奖品并保留表单，避免留下 0 照片或半套照片的孤儿行。
// UI 不做自动化测试，走手工验收清单。
import { useEffect, useRef, useState } from "react";
import { Modal } from "@/components/shared/Modal";
import { shopAdminErrorText, type AdminPrizeRow } from "./shop-admin";

const MAX_PHOTOS = 3;
const MAX_PHOTO_BYTES = 2 * 1024 * 1024;
const ACCEPT = "image/jpeg,image/png,image/webp";

/** 本地待上传照片 + 已上传照片的统一形状 */
interface PhotoItem {
  key: string;
  url: string;
  /** 服务端照片 id；新建弹框里本地待上传的为空 */
  photoId?: string;
  file?: File;
}

function validatePhoto(file: File): string | null {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
    return "仅支持 JPG / PNG / WebP 图片";
  }
  if (file.size > MAX_PHOTO_BYTES) {
    return "单张图片不能超过 2MB";
  }
  return null;
}

export function PrizeDialog({
  open,
  prize,
  onClose,
  onSaved,
}: {
  open: boolean;
  /** null = 新建 */
  prize: AdminPrizeRow | null;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const [name, setName] = useState("");
  const [costText, setCostText] = useState("");
  const [stockText, setStockText] = useState("");
  const [enabled, setEnabled] = useState(true);
  const [photos, setPhotos] = useState<PhotoItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"upload" | "photo" | "order" | null>(null);
  const [saving, setSaving] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const objectUrls = useRef<string[]>([]);

  // 打开/切换奖品时重置表单（父组件在弹框打开期间保持 prize 引用稳定）
  useEffect(() => {
    if (!open) return;
    setName(prize?.name ?? "");
    setCostText(prize ? String(prize.starCost) : "");
    setStockText(prize ? String(prize.stock) : "");
    setEnabled(prize ? prize.enabled : true);
    setPhotos(
      prize
        ? prize.photos.map((photo) => ({
            key: photo.id,
            photoId: photo.id,
            url: photo.url,
          }))
        : []
    );
    setError(null);
    setBusy(null);
    setSaving(false);
  }, [open, prize]);

  // 关闭时回收本地预览的 object URL
  useEffect(() => {
    if (!open) return;
    return () => {
      for (const url of objectUrls.current) URL.revokeObjectURL(url);
      objectUrls.current = [];
    };
  }, [open]);

  function close() {
    if (saving) return;
    onClose();
  }

  async function readError(res: Response): Promise<unknown> {
    return res.json().catch(() => null);
  }

  async function handleFile(file: File) {
    setError(null);
    if (photos.length >= MAX_PHOTOS) {
      setError(`每个奖品最多 ${MAX_PHOTOS} 张照片`);
      return;
    }
    const invalid = validatePhoto(file);
    if (invalid) {
      setError(invalid);
      return;
    }

    // 新建：先本地预览，保存时统一上传（端点要求 prizeId 先存在）
    if (!prize) {
      const url = URL.createObjectURL(file);
      objectUrls.current.push(url);
      setPhotos((prev) => [
        ...prev,
        {
          key: `local-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          url,
          file,
        },
      ]);
      return;
    }

    setBusy("upload");
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch(`/api/admin/shop/prizes/${prize.id}/photos`, {
        method: "POST",
        body: form,
      });
      const body = (await readError(res)) as {
        photo?: { id: string; url: string };
      } | null;
      if (!res.ok || !body?.photo) {
        setError(shopAdminErrorText(res.status, body));
        return;
      }
      setPhotos((prev) => [
        ...prev,
        { key: body.photo!.id, photoId: body.photo!.id, url: body.photo!.url },
      ]);
    } catch {
      setError("网络开小差了，请重试");
    } finally {
      setBusy(null);
    }
  }

  async function removePhoto(index: number) {
    if (busy || saving) return;
    if (photos.length <= 1) return; // 最后一张禁用，提示常驻在照片区下方
    const photo = photos[index];
    setError(null);

    // 本地预览图直接移除
    if (!photo.photoId || !prize) {
      if (photo.file) {
        URL.revokeObjectURL(photo.url);
        objectUrls.current = objectUrls.current.filter((u) => u !== photo.url);
      }
      setPhotos((prev) => prev.filter((_, i) => i !== index));
      return;
    }

    setBusy("photo");
    try {
      const res = await fetch(
        `/api/admin/shop/prizes/${prize.id}/photos/${photo.photoId}`,
        { method: "DELETE" }
      );
      const body = await readError(res);
      if (!res.ok) {
        setError(shopAdminErrorText(res.status, body));
        return;
      }
      setPhotos((prev) => prev.filter((_, i) => i !== index));
    } catch {
      setError("网络开小差了，请重试");
    } finally {
      setBusy(null);
    }
  }

  /** 编辑态下把新顺序同步到服务端；失败回滚到 previous */
  async function persistOrder(next: PhotoItem[], previous: PhotoItem[]) {
    if (!prize) return;
    const ids = next.map((item) => item.photoId);
    if (ids.some((id) => !id)) return;
    setBusy("order");
    setError(null);
    try {
      const res = await fetch(`/api/admin/shop/prizes/${prize.id}/photos/order`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ids }),
      });
      const body = await readError(res);
      if (!res.ok) {
        setPhotos(previous);
        setError(shopAdminErrorText(res.status, body));
      }
    } catch {
      setPhotos(previous);
      setError("网络开小差了，请重试");
    } finally {
      setBusy(null);
    }
  }

  function movePhoto(index: number, delta: number) {
    if (busy || saving) return;
    const target = index + delta;
    if (target < 0 || target >= photos.length) return;
    const previous = photos;
    const next = photos.slice();
    [next[index], next[target]] = [next[target], next[index]];
    setPhotos(next);
    void persistOrder(next, previous);
  }

  function makeFirst(index: number) {
    if (busy || saving || index === 0) return;
    const previous = photos;
    const next = [photos[index], ...photos.filter((_, i) => i !== index)];
    setPhotos(next);
    void persistOrder(next, previous);
  }

  async function discardCreated(id: string) {
    try {
      await fetch(`/api/admin/shop/prizes/${id}`, { method: "DELETE" });
    } catch {
      // 补偿失败时不掩盖原始错误；列表刷新后管理员仍可手动删除
    }
  }

  async function save() {
    if (saving || busy) return;
    setError(null);

    const trimmed = name.trim();
    const cost = Number(costText);
    const stock = Number(stockText);
    if (!trimmed) {
      setError("请填写奖品名称");
      return;
    }
    if (costText.trim() === "" || !Number.isInteger(cost) || cost < 1) {
      setError("兑换星数必须是大于 0 的整数");
      return;
    }
    if (stockText.trim() === "" || !Number.isInteger(stock) || stock < 0) {
      setError("库存必须是不小于 0 的整数");
      return;
    }
    if (photos.length < 1) {
      setError("请至少上传 1 张照片");
      return;
    }
    if (photos.length > MAX_PHOTOS) {
      setError(`每个奖品最多 ${MAX_PHOTOS} 张照片`);
      return;
    }

    const payload = {
      name: trimmed,
      starCost: cost,
      stock,
      enabled,
    };
    setSaving(true);
    try {
      if (prize) {
        const res = await fetch(`/api/admin/shop/prizes/${prize.id}`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(payload),
        });
        const body = await readError(res);
        if (!res.ok) {
          setError(shopAdminErrorText(res.status, body));
          return;
        }
        onSaved("奖品已更新");
        onClose();
        return;
      }

      // 新建：先建奖品行，再按当前顺序上传本地照片
      const res = await fetch("/api/admin/shop/prizes", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = (await readError(res)) as {
        prize?: { id: string };
      } | null;
      if (!res.ok || !body?.prize?.id) {
        setError(shopAdminErrorText(res.status, body));
        return;
      }
      const createdId = body.prize.id;

      for (const photo of photos) {
        if (!photo.file) continue;
        const form = new FormData();
        form.append("file", photo.file);
        const upload = await fetch(
          `/api/admin/shop/prizes/${createdId}/photos`,
          { method: "POST", body: form }
        );
        const uploadBody = await readError(upload);
        if (!upload.ok) {
          // 整笔回滚：删掉刚建的奖品（连同已上传照片），保留表单供重试
          await discardCreated(createdId);
          setError(
            `照片上传失败：${shopAdminErrorText(
              upload.status,
              uploadBody
            )}。奖品未保存，请重试。`
          );
          return;
        }
      }

      onSaved("奖品已创建");
      onClose();
    } catch {
      setError("网络开小差了，请重试");
    } finally {
      setSaving(false);
    }
  }

  const controlsDisabled = busy !== null || saving;

  return (
    <Modal
      open={open}
      onClose={close}
      title={prize ? "编辑奖品" : "新建奖品"}
      wide
      primaryLabel={saving ? "保存中…" : "保存"}
      onPrimary={() => void save()}
      primaryDisabled={saving || busy !== null}
      secondaryLabel="取消"
      onSecondary={close}
    >
      <div className="mt-4 text-left">
        <label className="block text-sm font-bold text-slate-600">
          奖品名称
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="如：周末电影夜"
            disabled={saving}
            className="mt-1.5 w-full rounded-xl border border-slate-200 px-3 py-2 text-base font-normal text-slate-800 outline-none focus:border-violet-400"
          />
        </label>

        <div className="mt-3 grid grid-cols-2 gap-3">
          <label className="block text-sm font-bold text-slate-600">
            兑换星数
            <input
              type="number"
              inputMode="numeric"
              min={1}
              step={1}
              value={costText}
              onChange={(event) => setCostText(event.target.value)}
              placeholder="80"
              disabled={saving}
              className="mt-1.5 w-full rounded-xl border border-slate-200 px-3 py-2 text-base font-normal text-slate-800 outline-none focus:border-violet-400"
            />
          </label>
          <label className="block text-sm font-bold text-slate-600">
            库存个数
            <input
              type="number"
              inputMode="numeric"
              min={0}
              step={1}
              value={stockText}
              onChange={(event) => setStockText(event.target.value)}
              placeholder="5"
              disabled={saving}
              className="mt-1.5 w-full rounded-xl border border-slate-200 px-3 py-2 text-base font-normal text-slate-800 outline-none focus:border-violet-400"
            />
          </label>
        </div>

        <div className="mt-4">
          <div className="flex items-center justify-between">
            <span className="text-sm font-bold text-slate-600">奖品照片</span>
            <span className="text-xs text-slate-400">
              {photos.length}/{MAX_PHOTOS} 张
            </span>
          </div>

          <div className="mt-2 flex flex-wrap gap-2.5">
            {photos.map((photo, index) => (
              <div
                key={photo.key}
                className="w-28 overflow-hidden rounded-xl border border-slate-200 bg-white"
              >
                <div className="relative h-28 bg-slate-50">
                  {/* eslint-disable-next-line @next/next/no-img-element -- 鉴权媒体路由的动态路径 */}
                  <img
                    src={photo.url}
                    alt={`奖品照片 ${index + 1}`}
                    className="h-full w-full object-cover"
                  />
                  <button
                    type="button"
                    onClick={() => void removePhoto(index)}
                    disabled={photos.length <= 1 || controlsDisabled}
                    title={
                      photos.length <= 1
                        ? "至少保留一张照片"
                        : "删除这张照片"
                    }
                    aria-label={`删除第 ${index + 1} 张照片`}
                    className="absolute right-1 top-1 flex h-6 w-6 items-center justify-center rounded-full bg-black/55 text-base font-bold leading-none text-white disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    ×
                  </button>
                  {index === 0 && (
                    <span className="absolute bottom-1 left-1 rounded-full bg-violet-600 px-1.5 py-0.5 text-[10px] font-bold text-white">
                      首图
                    </span>
                  )}
                </div>
                <div className="flex items-center justify-between gap-1 px-1 py-1">
                  <button
                    type="button"
                    onClick={() => movePhoto(index, -1)}
                    disabled={index === 0 || controlsDisabled}
                    aria-label="前移一位"
                    className="flex h-6 w-6 items-center justify-center rounded-md text-sm font-bold text-slate-600 disabled:text-slate-300"
                  >
                    ‹
                  </button>
                  {index === 0 ? (
                    <span className="text-[10px] font-bold text-violet-600">
                      首图
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => makeFirst(index)}
                      disabled={controlsDisabled}
                      className="rounded-md px-1 text-[10px] font-bold text-violet-600 disabled:text-slate-300"
                    >
                      设为首图
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => movePhoto(index, 1)}
                    disabled={index === photos.length - 1 || controlsDisabled}
                    aria-label="后移一位"
                    className="flex h-6 w-6 items-center justify-center rounded-md text-sm font-bold text-slate-600 disabled:text-slate-300"
                  >
                    ›
                  </button>
                </div>
              </div>
            ))}

            {photos.length < MAX_PHOTOS && (
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                disabled={controlsDisabled}
                className="flex h-[152px] w-28 flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-300 bg-slate-50 text-slate-400 disabled:opacity-60"
              >
                <span className="text-2xl leading-none">＋</span>
                <span className="mt-1 text-[11px] font-semibold">
                  {busy === "upload" ? "上传中…" : "上传照片"}
                </span>
              </button>
            )}
          </div>

          <input
            ref={fileRef}
            type="file"
            accept={ACCEPT}
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) void handleFile(file);
            }}
          />

          <p className="mt-2 text-xs text-slate-400">
            JPG / PNG / WebP，单张 ≤2MB，最多 {MAX_PHOTOS} 张；第一张为首图，
            左右按钮调整顺序。
          </p>
          {photos.length === 1 && (
            <p className="mt-1 text-xs font-semibold text-amber-600">
              至少保留一张照片，最后一张不能删除。
            </p>
          )}
          {photos.length >= MAX_PHOTOS && (
            <p className="mt-1 text-xs font-semibold text-amber-600">
              已达到 3 张上限，删除一张后才能继续上传。
            </p>
          )}
        </div>

        <label className="mt-4 flex items-center gap-2 text-sm font-semibold text-slate-600">
          <input
            type="checkbox"
            checked={enabled}
            onChange={(event) => setEnabled(event.target.checked)}
            disabled={saving}
            className="h-5 w-5 accent-emerald-500"
          />
          上架（下架后家庭端商城立即不显示）
        </label>

        {error && (
          <p role="alert" className="mt-3 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-600">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}
