"use client";

import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";

// WebGL background: keep it out of the server render and the critical bundle.
const Lightfall = dynamic(
  () => import("../../../../../vendor/react-bits/lightfall"),
  { ssr: false },
);

interface Look {
  readonly lightMode: boolean;
  readonly colors: string[];
  readonly glowColor: string;
  /** A single still frame: reduced motion, touch or weak hardware. */
  readonly still: boolean;
}

function readLook(host: HTMLElement): Look {
  const styles = getComputedStyle(host);
  const token = (name: string) => styles.getPropertyValue(name).trim();
  const memory = (navigator as Navigator & { deviceMemory?: number })
    .deviceMemory;
  return {
    lightMode: document.documentElement.dataset.theme === "light",
    colors: [token("--rr-home-cyan"), token("--rr-home-lime")],
    glowColor: token("--rr-home-cyan"),
    still:
      window.matchMedia(
        "(prefers-reduced-motion: reduce), (max-width: 639px), (pointer: coarse)",
      ).matches ||
      (navigator.hardwareConcurrency ?? 8) <= 2 ||
      (memory !== undefined && memory <= 2),
  };
}

export function HomeHeroBackdrop(): React.ReactElement {
  const hostRef = useRef<HTMLDivElement>(null);
  const [look, setLook] = useState<Look | null>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return undefined;
    const sync = () => setLook(readLook(host));
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });
    return () => observer.disconnect();
  }, []);

  return (
    <div ref={hostRef} aria-hidden="true" className="rr-home-hero__lightfall">
      {look && (
        <Lightfall
          colors={look.colors}
          backgroundColor={look.glowColor}
          lightMode={look.lightMode}
          opacity={look.lightMode ? 0.75 : 0.7}
          glow={look.lightMode ? 2 : 1}
          streakWidth={look.lightMode ? 1.1 : 0.8}
          backgroundGlow={0.06}
          speed={0.35}
          streakCount={2}
          dpr={1}
          paused={look.still}
          intro={!look.still}
          mouseInteraction={!look.still}
          holdToWarp={false}
        />
      )}
    </div>
  );
}
