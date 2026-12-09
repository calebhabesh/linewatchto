"use client";

import { useEffect, useRef } from "react";

type ConstellationBackgroundProps = {
  isDark?: boolean;
};

type Node = {
  x: number;
  y: number;
  radius: number;
};

const NODE_SPACING = 78;
const CONNECTION_DISTANCE = 125;
const MOBILE_BREAKPOINT = 768;
const MOBILE_NODE_SPACING = 108;
const MOBILE_CONNECTION_DISTANCE = 104;

/**
 * The dotted constellation behind the app, drawn once and redrawn only when
 * the window resizes, the theme changes or the page resumes. It never
 * animates: a drifting, pointer-following version redrew the full window 20
 * times a second for as long as the page was open (map-renderer-parity.md
 * rule 6).
 */
export function ConstellationBackground({ isDark = true }: ConstellationBackgroundProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const context = canvas.getContext("2d");
    if (!context) return;

    let width = 0;
    let height = 0;
    let nodes: Node[] = [];
    let isMobile = false;
    let foreground = document.visibilityState !== "hidden";

    const createNodes = () => {
      const nodeSpacing = isMobile ? MOBILE_NODE_SPACING : NODE_SPACING;
      const count = Math.max(isMobile ? 12 : 24, Math.min(isMobile ? 42 : 110, Math.round((width * height) / (nodeSpacing * nodeSpacing))));
      nodes = Array.from({ length: count }, () => ({
        x: Math.random() * width,
        y: Math.random() * height,
        radius: (isMobile ? 0.65 : 0.8) + Math.random() * (isMobile ? 0.7 : 1.25),
      }));
    };

    const resetCanvas = () => {
      const nextWidth = window.innerWidth;
      const nextHeight = window.innerHeight;
      const dimensionsChanged = nextWidth !== width || nextHeight !== height;
      width = nextWidth;
      height = nextHeight;
      isMobile = width < MOBILE_BREAKPOINT || window.matchMedia("(pointer: coarse)").matches;
      const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
      // Assigning both backing dimensions deliberately clears and reallocates
      // the canvas surface. Mobile WebKit can discard or retain stale canvas
      // tiles while a standalone PWA is suspended, so a resume must not keep
      // the pre-suspension backing store.
      canvas.width = Math.round(width * pixelRatio);
      canvas.height = Math.round(height * pixelRatio);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
      if (dimensionsChanged || nodes.length === 0) createNodes();
    };

    const draw = () => {
      if (!foreground) return;
      resetCanvas();
      const connectionDistance = isMobile ? MOBILE_CONNECTION_DISTANCE : CONNECTION_DISTANCE;
      for (let index = 0; index < nodes.length; index += 1) {
        const node = nodes[index];
        for (let peerIndex = index + 1; peerIndex < nodes.length; peerIndex += 1) {
          const peer = nodes[peerIndex];
          const dx = node.x - peer.x;
          const dy = node.y - peer.y;
          const distanceSquared = dx * dx + dy * dy;
          if (distanceSquared >= connectionDistance * connectionDistance) continue;
          const distance = Math.sqrt(distanceSquared);

          const opacity = (1 - distance / connectionDistance)
            * (isMobile ? (isDark ? 0.09 : 0.07) : (isDark ? 0.18 : 0.16));
          context.beginPath();
          context.moveTo(node.x, node.y);
          context.lineTo(peer.x, peer.y);
          context.strokeStyle = isDark
            ? `rgba(129, 201, 255, ${opacity})`
            : `rgba(30, 64, 95, ${opacity})`;
          context.lineWidth = 0.7;
          context.stroke();
        }

        context.beginPath();
        context.arc(node.x, node.y, node.radius, 0, Math.PI * 2);
        context.fillStyle = isMobile
          ? (isDark ? "rgba(196, 225, 247, 0.32)" : "rgba(30, 64, 95, 0.21)")
          : (isDark ? "rgba(196, 225, 247, 0.6)" : "rgba(30, 64, 95, 0.38)");
        context.fill();
      }
    };

    const resume = () => {
      // pageshow/focus can precede visibilityState becoming "visible" in an
      // iOS standalone PWA, so treat those lifecycle events as authoritative.
      foreground = true;
      draw();
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        foreground = false;
        return;
      }
      resume();
    };

    const handlePageHide = () => {
      foreground = false;
    };

    draw();
    window.addEventListener("resize", draw);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    document.addEventListener("resume", resume);
    window.addEventListener("pagehide", handlePageHide);
    window.addEventListener("pageshow", resume);
    window.addEventListener("focus", resume);

    return () => {
      window.removeEventListener("resize", draw);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      document.removeEventListener("resume", resume);
      window.removeEventListener("pagehide", handlePageHide);
      window.removeEventListener("pageshow", resume);
      window.removeEventListener("focus", resume);
    };
  }, [isDark]);

  return <canvas ref={canvasRef} className="constellation-background-canvas" />;
}
