"use client";

// 撒花庆祝（V0.5 票 06，spec 第六节 / 原型 fireConfetti）：
// 三层叠加——canvas 双下角彩纸炮 + 中心爆发、emoji 上浮层、成功 toast。
// 零第三方依赖；prefers-reduced-motion: reduce 时跳过两层动画，只保留 toast。
import { useEffect, useRef, useState } from "react";
import { isReducedMotion, shouldCelebrateAnimated } from "./shop-utils";
import type { Celebration } from "./types";

const CONFETTI_MS = 2200;
const EMOJI_MS = 2800;
const TOAST_MS = 2800;

const COLORS = [
  "#fbbf24",
  "#8b5cf6",
  "#10b981",
  "#f43f5e",
  "#0284c7",
  "#f97316",
  "#ec4899",
];
const EMOJIS = ["🎉", "🎊", "⭐", "✨", "🎁"];

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  rot: number;
  vr: number;
  shape: "rect" | "circle";
}

interface EmojiParticle {
  key: string;
  char: string;
  left: number;
  size: number;
  duration: number;
  delay: number;
}

function buildParticles(width: number, height: number): Particle[] {
  const particles: Particle[] = [];
  const born = (x: number, y: number, count: number, spread: number) => {
    for (let index = 0; index < count; index += 1) {
      particles.push({
        x,
        y,
        vx: (Math.random() - 0.5) * spread,
        vy: -Math.random() * 11 - 5,
        size: Math.random() * 9 + 5,
        color: COLORS[Math.floor(Math.random() * COLORS.length)],
        rot: Math.random() * Math.PI,
        vr: (Math.random() - 0.5) * 0.4,
        shape: Math.random() > 0.5 ? "rect" : "circle",
      });
    }
  };
  born(60, height, 110, 14); // 左下炮
  born(width - 60, height, 110, 14); // 右下炮
  born(width / 2, height * 0.4, 90, 16); // 中心爆发
  return particles;
}

function buildEmojis(): EmojiParticle[] {
  const seed = Date.now();
  return Array.from({ length: 22 }, (_, index) => ({
    key: `${seed}-${index}`,
    char: EMOJIS[Math.floor(Math.random() * EMOJIS.length)],
    left: Math.random() * 96,
    size: 22 + Math.random() * 22,
    duration: 1.9 + Math.random() * 1.1,
    delay: Math.random() * 0.35,
  }));
}

export function Confetti({ celebration }: { celebration: Celebration | null }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [canvasOn, setCanvasOn] = useState(false);
  const [emojis, setEmojis] = useState<EmojiParticle[]>([]);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    if (!celebration) return;

    setToast(celebration.message);
    const toastTimer = window.setTimeout(() => setToast(null), TOAST_MS);

    const query =
      typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-reduced-motion: reduce)")
        : null;
    // 减少动态效果：不只跳过动画，连 emoji / canvas 都不挂载
    if (!shouldCelebrateAnimated(isReducedMotion(query))) {
      return () => window.clearTimeout(toastTimer);
    }

    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d") ?? null;
    let width = 0;
    let height = 0;
    let frameId = 0;

    if (canvas && context) {
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = width;
      canvas.height = height;
      setCanvasOn(true);

      const particles = buildParticles(width, height);
      const started = performance.now();
      const frame = (now: number) => {
        context.clearRect(0, 0, width, height);
        for (const particle of particles) {
          particle.vy += 0.32;
          particle.x += particle.vx;
          particle.y += particle.vy;
          particle.rot += particle.vr;
          context.save();
          context.translate(particle.x, particle.y);
          context.rotate(particle.rot);
          context.fillStyle = particle.color;
          if (particle.shape === "rect") {
            context.fillRect(
              -particle.size / 2,
              -particle.size / 2,
              particle.size,
              particle.size * 0.62
            );
          } else {
            context.beginPath();
            context.arc(0, 0, particle.size / 2, 0, Math.PI * 2);
            context.fill();
          }
          context.restore();
        }
        if (now - started < CONFETTI_MS) {
          frameId = requestAnimationFrame(frame);
        } else {
          context.clearRect(0, 0, width, height);
          setCanvasOn(false);
        }
      };
      frameId = requestAnimationFrame(frame);
    }

    setEmojis(buildEmojis());
    const emojiTimer = window.setTimeout(() => setEmojis([]), EMOJI_MS);

    return () => {
      window.clearTimeout(toastTimer);
      window.clearTimeout(emojiTimer);
      if (frameId) cancelAnimationFrame(frameId);
      if (context && width > 0 && height > 0) {
        context.clearRect(0, 0, width, height);
      }
      setCanvasOn(false);
      setEmojis([]);
    };
  }, [celebration]);

  return (
    <>
      <style>{`
        @keyframes shop-float-up {
          0% { transform: translateY(0) rotate(0deg) scale(0.6); opacity: 0; }
          12% { opacity: 1; }
          100% { transform: translateY(-110vh) rotate(540deg) scale(1.25); opacity: 0.95; }
        }
      `}</style>

      <canvas
        ref={canvasRef}
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-[60]"
        style={{ display: canvasOn ? "block" : "none" }}
      />

      {emojis.length > 0 && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-[61] overflow-hidden"
        >
          {emojis.map((emoji) => (
            <span
              key={emoji.key}
              className="absolute"
              style={{
                left: `${emoji.left}vw`,
                bottom: "-60px",
                fontSize: `${emoji.size}px`,
                animationName: "shop-float-up",
                animationDuration: `${emoji.duration}s`,
                animationDelay: `${emoji.delay}s`,
                animationTimingFunction: "ease-out",
                animationFillMode: "forwards",
              }}
            >
              {emoji.char}
            </span>
          ))}
        </div>
      )}

      <div
        role="status"
        aria-live="polite"
        className={`pointer-events-none fixed left-1/2 top-7 z-[70] -translate-x-1/2 whitespace-nowrap rounded-2xl bg-emerald-600 px-6 py-3.5 font-bold text-white shadow-[0_8px_24px_rgba(5,150,105,0.35)] transition-all duration-300 ${
          toast ? "translate-y-0 opacity-100" : "-translate-y-5 opacity-0"
        }`}
      >
        {toast ?? ""}
      </div>
    </>
  );
}
