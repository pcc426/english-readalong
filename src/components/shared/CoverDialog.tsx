"use client";

// 换封面弹框（V0.4.4）：竖向单列（原型 C，用户确认）。
// 四张备选：当前封面 / 0:05 帧 / 0:10 帧 / 上传自定义图；点选高亮，
// 「确认替换」提交，「取消」不动原封面。缩略图按 3:4 居中裁切，
// 与列表卡片的 object-cover 显示一致（所见即列表所得）。
// UI 不做自动化测试，走手工验收清单（spec · Testing Decisions）。
import { useCallback, useEffect, useRef, useState } from "react";
import { Modal } from "./Modal";

type Source = "current" | "frame-05" | "frame-10" | "upload";

interface PosterOptions {
  current: string | null;
  frame05: string | null;
  frame10: string | null;
}

export function CoverDialog(props: {
  open: boolean;
  draftId: string | null;
  title: string;
  onClose: () => void;
  /** 替换成功后回调（列表页据此重取） */
  onReplaced: () => void;
}) {
  const { open, draftId, onClose } = props;
  const [options, setOptions] = useState<PosterOptions | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [selected, setSelected] = useState<Source>("current");
  const [uploadedUrl, setUploadedUrl] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // 打开时重置并现抽候选帧（服务端 ffmpeg）；关闭不动原封面
  useEffect(() => {
    if (!open || !draftId) return;
    let cancelled = false;
    setOptions(null);
    setLoadFailed(false);
    setError(null);
    setSelected("current");
    setUploadedUrl(null);
    setLoading(true);
    (async () => {
      try {
        const res = await fetch(`/api/drafts/${draftId}/poster-options`);
        if (cancelled) return;
        if (!res.ok) {
          setLoadFailed(true);
          return;
        }
        const body = (await res.json()) as { poster?: PosterOptions };
        if (!cancelled) setOptions(body.poster ?? { current: null, frame05: null, frame10: null });
      } catch {
        if (!cancelled) setLoadFailed(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, draftId]);

  const handleUpload = useCallback(
    async (file: File) => {
      if (!draftId) return;
      setUploading(true);
      setError(null);
      try {
        const form = new FormData();
        form.append("file", file);
        const res = await fetch(`/api/drafts/${draftId}/poster-upload`, {
          method: "POST",
          body: form,
        });
        const body = (await res.json().catch(() => null)) as {
          poster?: { url?: string };
          error?: { message?: string };
        } | null;
        if (!res.ok || !body?.poster?.url) {
          setError(body?.error?.message ?? "上传失败，请换一张试试");
          return;
        }
        setUploadedUrl(body.poster.url);
        setSelected("upload");
      } catch {
        setError("网络开小差了，请重试");
      } finally {
        setUploading(false);
      }
    },
    [draftId]
  );

  async function handleConfirm() {
    if (!draftId || submitting) return;
    // 选回「当前封面」＝不改，直接关掉
    if (selected === "current") {
      onClose();
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch(`/api/drafts/${draftId}/poster`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ source: selected }),
      });
      const body = (await res.json().catch(() => null)) as {
        error?: { message?: string };
      } | null;
      if (!res.ok) {
        setError(body?.error?.message ?? "替换失败，请重试");
        return;
      }
      props.onReplaced();
      onClose();
    } catch {
      setError("网络开小差了，请重试");
    } finally {
      setSubmitting(false);
    }
  }

  const frameRows: Array<{ source: Source; label: string; desc: string; url: string | null }> = [
    {
      source: "frame-05",
      label: "第 0:05 帧",
      desc: "视频 5 秒处的画面",
      url: options?.frame05 ?? null,
    },
    {
      source: "frame-10",
      label: "第 0:10 帧",
      desc: "视频 10 秒处的画面",
      url: options?.frame10 ?? null,
    },
  ];

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`换封面「${props.title}」`}
      primaryLabel={submitting ? "替换中…" : "确认替换"}
      onPrimary={() => void handleConfirm()}
      secondaryLabel="取消"
      onSecondary={onClose}
    >
      <div className="mt-4 text-left">
        <Row
          label="当前封面"
          desc="正在使用的封面"
          url={options?.current ?? null}
          selected={selected === "current"}
          onSelect={() => setSelected("current")}
        />

        {loading ? (
          <p className="mt-4 text-base text-slate-400" role="status">
            正在截取备选画面…
          </p>
        ) : loadFailed ? (
          <p className="mt-4 text-base text-red-600" role="alert">
            备选画面读取失败，只能上传自定义图
          </p>
        ) : (
          frameRows.map((row) =>
            row.url ? (
              <Row
                key={row.source}
                label={row.label}
                desc={row.desc}
                url={row.url}
                selected={selected === row.source}
                onSelect={() => setSelected(row.source)}
              />
            ) : (
              <div
                key={row.source}
                className="mt-2 flex items-center gap-3 rounded-2xl px-2.5 py-2 opacity-50"
              >
                <div className="aspect-[3/4] w-14 shrink-0 rounded-xl bg-slate-100" />
                <div className="flex-1">
                  <p className="text-base font-semibold text-slate-400">{row.label}</p>
                  <p className="text-xs text-slate-400">没截到这一帧</p>
                </div>
              </div>
            )
          )
        )}

        {/* 上传自定义图：点了才选文件；选完自动选中并预览 */}
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          disabled={uploading}
          className={`mt-2 flex w-full items-center gap-3 rounded-2xl px-2.5 py-2 text-left ${
            selected === "upload" ? "shadow-[0_0_0_2px_#8b5cf6]" : "hover:bg-slate-50"
          } disabled:opacity-60`}
        >
          {uploadedUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- 鉴权媒体路由的动态路径
            <img
              src={uploadedUrl}
              alt=""
              className="aspect-[3/4] w-14 shrink-0 rounded-xl bg-slate-100 object-cover"
            />
          ) : (
            <span className="flex aspect-[3/4] w-14 shrink-0 items-center justify-center rounded-xl border-2 border-dashed border-slate-200 bg-slate-50 text-xl text-slate-400">
              ＋
            </span>
          )}
          <span className="flex-1">
            <span className="block text-base font-semibold">
              {uploading ? "上传中…" : "上传自定义图"}
            </span>
            <span className="block text-xs text-slate-400">JPG / PNG / WebP，≤ 10MB</span>
          </span>
          <Radio on={selected === "upload"} />
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) void handleUpload(file);
          }}
        />
      </div>

      {error && (
        <p role="alert" className="mt-3 text-base text-red-600">
          {error}
        </p>
      )}
    </Modal>
  );
}

/** 备选行（原型 C · 竖向单列）：小图 + 说明 + 单选圈 */
function Row(props: {
  label: string;
  desc: string;
  url: string | null;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      onClick={props.onSelect}
      className={`mt-2 flex w-full items-center gap-3 rounded-2xl px-2.5 py-2 text-left ${
        props.selected ? "shadow-[0_0_0_2px_#8b5cf6]" : "hover:bg-slate-50"
      }`}
    >
      {props.url ? (
        // eslint-disable-next-line @next/next/no-img-element -- 鉴权媒体路由的动态路径
        <img
          src={props.url}
          alt=""
          className="aspect-[3/4] w-14 shrink-0 rounded-xl bg-slate-100 object-cover"
        />
      ) : (
        <span className="aspect-[3/4] w-14 shrink-0 rounded-xl bg-slate-100" />
      )}
      <span className="flex-1">
        <span className="block text-base font-semibold">{props.label}</span>
        <span className="block text-xs text-slate-400">{props.desc}</span>
      </span>
      <Radio on={props.selected} />
    </button>
  );
}

function Radio(props: { on: boolean }) {
  return (
    <span
      className={`h-5 w-5 shrink-0 rounded-full ${
        props.on ? "shadow-[inset_0_0_0_6px_#7c3aed]" : "shadow-[inset_0_0_0_2px_#e2e8f0]"
      }`}
    />
  );
}
