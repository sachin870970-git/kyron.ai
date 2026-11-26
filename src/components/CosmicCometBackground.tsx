import React, { useEffect, useRef, useState } from 'react';
import { KyronLogo } from './KyronLogo';
import { ArrowRight, Zap, Compass, Shield } from 'lucide-react';

interface CosmicCometBackgroundProps {
  showIntroSplash?: boolean;
  onEnterApp?: () => void;
  className?: string;
  children?: React.ReactNode;
}

interface Comet {
  x: number;
  y: number;
  length: number;
  speed: number;
  angle: number;
  size: number;
  opacity: number;
  color: string;
}

interface Star {
  x: number;
  y: number;
  radius: number;
  alpha: number;
  twinkleSpeed: number;
  twinkleDirection: number;
}

export const CosmicCometBackground: React.FC<CosmicCometBackgroundProps> = ({
  showIntroSplash = false,
  onEnterApp,
  className = '',
  children,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [isIntroDismissed, setIsIntroDismissed] = useState(!showIntroSplash);
  const [introProgress, setIntroProgress] = useState(0);

  useEffect(() => {
    if (!showIntroSplash || isIntroDismissed) return;

    const interval = setInterval(() => {
      setIntroProgress((prev) => {
        if (prev >= 100) {
          clearInterval(interval);
          setTimeout(() => {
            setIsIntroDismissed(true);
            onEnterApp?.();
          }, 150);
          return 100;
        }
        return prev + 10;
      });
    }, 45);

    return () => clearInterval(interval);
  }, [showIntroSplash, isIntroDismissed, onEnterApp]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let animationFrameId: number;
    let width = (canvas.width = window.innerWidth);
    let height = (canvas.height = window.innerHeight);

    let stars: Star[] = [];
    const initStars = () => {
      stars = [];
      const count = Math.floor((width * height) / 4200);
      for (let i = 0; i < count; i++) {
        stars.push({
          x: Math.random() * width,
          y: Math.random() * height,
          radius: Math.random() * 1.4 + 0.3,
          alpha: Math.random() * 0.8 + 0.2,
          twinkleSpeed: Math.random() * 0.015 + 0.005,
          twinkleDirection: Math.random() > 0.5 ? 1 : -1,
        });
      }
    };
    initStars();

    const handleResize = () => {
      if (!canvas) return;
      width = canvas.width = window.innerWidth;
      height = canvas.height = window.innerHeight;
      initStars();
    };
    window.addEventListener('resize', handleResize);

    const cometColors = [
      'rgba(34, 211, 238,', // Cyan #22D3EE
      'rgba(124, 58, 237,', // Deep Electric Violet #7C3AED
      'rgba(167, 139, 250,', // Soft Violet
    ];

    const comets: Comet[] = [];
    const spawnComet = () => {
      const startFromTop = Math.random() > 0.4;
      comets.push({
        x: startFromTop ? Math.random() * width * 0.85 : 0,
        y: startFromTop ? 0 : Math.random() * height * 0.7,
        length: Math.random() * 140 + 110,
        speed: Math.random() * 7 + 8,
        angle: Math.PI / 4 + (Math.random() - 0.5) * 0.2,
        size: Math.random() * 2 + 1.2,
        opacity: Math.random() * 0.4 + 0.6,
        color: cometColors[Math.floor(Math.random() * cometColors.length)],
      });
    };
    if (!prefersReducedMotion) spawnComet();

    let lastSpawnTime = Date.now();

    const render = () => {
      ctx.clearRect(0, 0, width, height);

      const gradient = ctx.createRadialGradient(
        width * 0.5,
        height * 0.4,
        width * 0.05,
        width * 0.5,
        height * 0.5,
        width * 0.9
      );
      gradient.addColorStop(0, 'rgba(24, 15, 48, 0.5)');
      gradient.addColorStop(0.55, 'rgba(9, 11, 28, 0.85)');
      gradient.addColorStop(1, 'rgba(2, 6, 23, 0.99)');
      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, width, height);

      for (const star of stars) {
        if (!prefersReducedMotion) {
          star.alpha += star.twinkleSpeed * star.twinkleDirection;
          if (star.alpha >= 0.95) {
            star.alpha = 0.95;
            star.twinkleDirection = -1;
          } else if (star.alpha <= 0.15) {
            star.alpha = 0.15;
            star.twinkleDirection = 1;
          }
        }
        ctx.beginPath();
        ctx.arc(star.x, star.y, star.radius, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(255, 255, 255, ${star.alpha})`;
        ctx.fill();
      }

      if (!prefersReducedMotion) {
        const now = Date.now();
        if (now - lastSpawnTime > 1500 && comets.length < 4) {
          spawnComet();
          lastSpawnTime = now;
        }

        for (let i = comets.length - 1; i >= 0; i--) {
          const c = comets[i];
          c.x += Math.cos(c.angle) * c.speed;
          c.y += Math.sin(c.angle) * c.speed;

          const tailX = c.x - Math.cos(c.angle) * c.length;
          const tailY = c.y - Math.sin(c.angle) * c.length;
          const cometGrad = ctx.createLinearGradient(c.x, c.y, tailX, tailY);
          cometGrad.addColorStop(0, '#FFFFFF');
          cometGrad.addColorStop(0.2, `${c.color} 0.9)`);
          cometGrad.addColorStop(1, `${c.color} 0)`);

          ctx.beginPath();
          ctx.moveTo(c.x, c.y);
          ctx.lineTo(tailX, tailY);
          ctx.strokeStyle = cometGrad;
          ctx.lineWidth = c.size * 2;
          ctx.lineCap = 'round';
          ctx.stroke();

          ctx.beginPath();
          ctx.arc(c.x, c.y, c.size * 1.6, 0, Math.PI * 2);
          ctx.fillStyle = '#FFFFFF';
          ctx.fill();

          if (c.x > width + 200 || c.y > height + 200) {
            comets.splice(i, 1);
          }
        }
        animationFrameId = requestAnimationFrame(render);
      }
    };

    render();

    return () => {
      window.removeEventListener('resize', handleResize);
      if (animationFrameId) cancelAnimationFrame(animationFrameId);
    };
  }, []);

  return (
    <div className={`relative min-h-screen w-full overflow-hidden bg-slate-950 ${className}`}>
      <canvas ref={canvasRef} className="fixed inset-0 pointer-events-none z-0 w-full h-full" />

      {/* Subtle Violet & Cyan ambient glow */}
      <div className="fixed inset-0 pointer-events-none z-0">
        <div className="absolute -top-40 -left-40 w-96 h-96 rounded-full bg-violet-600/15 blur-[130px]" />
        <div className="absolute top-1/3 -right-32 w-[28rem] h-[28rem] rounded-full bg-cyan-500/10 blur-[150px]" />
      </div>

      {!isIntroDismissed && (
        <div className="fixed inset-0 z-50 flex flex-col items-center justify-center p-6 bg-slate-950/90 backdrop-blur-2xl">
          <div className="max-w-md w-full flex flex-col items-center text-center">
            <div className="relative mb-6">
              <div className="relative p-3 rounded-3xl bg-slate-900/90 border border-violet-500/40 shadow-2xl shadow-violet-600/20">
                <KyronLogo size="xl" variant="icon" animated={true} />
              </div>
            </div>

            <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-white mb-2">
              KYRON AI
            </h1>

            <p className="text-xs sm:text-sm text-cyan-200/80 font-mono tracking-widest uppercase mb-6">
              Geometric Neural Intelligence
            </p>

            <div className="grid grid-cols-3 gap-2.5 w-full mb-8 text-[11px] font-mono">
              <div className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800 text-slate-300 flex flex-col items-center gap-1">
                <Zap className="w-4 h-4 text-cyan-400" />
                <span>Fast Stream</span>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800 text-slate-300 flex flex-col items-center gap-1">
                <Compass className="w-4 h-4 text-violet-400" />
                <span>Compass</span>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800 text-slate-300 flex flex-col items-center gap-1">
                <Shield className="w-4 h-4 text-emerald-400" />
                <span>Transparent</span>
              </div>
            </div>

            <div className="w-full space-y-3">
              <div className="w-full bg-slate-900 rounded-full h-1.5 overflow-hidden border border-slate-800">
                <div
                  className="h-full bg-gradient-to-r from-violet-500 to-cyan-400 transition-all duration-100 ease-out"
                  style={{ width: `${introProgress}%` }}
                />
              </div>

              <div className="flex items-center justify-between text-[11px] font-mono text-slate-400 px-1">
                <span>Initializing Workspace...</span>
                <span className="text-cyan-400 font-bold tabular-nums">{introProgress}%</span>
              </div>

              <button
                type="button"
                onClick={() => {
                  setIsIntroDismissed(true);
                  onEnterApp?.();
                }}
                className="w-full py-3 px-4 rounded-xl bg-gradient-to-r from-violet-600 to-cyan-600 hover:from-violet-500 hover:to-cyan-500 text-white font-semibold text-xs tracking-wider uppercase transition-all shadow-lg flex items-center justify-center gap-2 cursor-pointer mt-2"
              >
                <span>Enter KYRON AI</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="relative z-10 w-full min-h-screen">{children}</div>
    </div>
  );
};
