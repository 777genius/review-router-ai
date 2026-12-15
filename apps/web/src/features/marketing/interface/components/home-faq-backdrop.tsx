"use client";

import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";

// Loaded only after the FAQ section nears the viewport, so the WebGL code and
// its chunk never touch the initial page load.
const LetterGlitch = dynamic(
  () =>
    import("../../../../../vendor/react-bits/letter-glitch").catch(() => ({
      default: () => null,
    })),
  { ssr: false },
);

const MOUNT_MARGIN = "700px 0px";
const CODE_CHARACTERS = "01{}[]()<>=+-*/;:#$&|^~0123456789abcdef";

function readLightTheme(): boolean {
  return document.documentElement.dataset.theme === "light";
}

/** Decorative effects are skipped on touch devices, small screens and weak hardware. */
function canRunEffect(): boolean {
  const weakCpu = (navigator.hardwareConcurrency ?? 8) <= 2;
  const memory = (navigator as Navigator & { deviceMemory?: number })
    .deviceMemory;
  const lowMemory = memory !== undefined && memory <= 2;
  const smallOrTouch = window.matchMedia(
    "(max-width: 639px), (pointer: coarse)",
  ).matches;
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  return !(weakCpu || lowMemory || smallOrTouch || reduced);
}

export function HomeFaqBackdrop(): React.ReactElement {
  const hostRef = useRef<HTMLDivElement>(null);
  const [allowed, setAllowed] = useState(false);
  const [near, setNear] = useState(false);
  const [lightMode, setLightMode] = useState(false);

  useEffect(() => {
    const sync = () => {
      setAllowed(canRunEffect());
      setLightMode(readLightTheme());
    };
    sync();
    const media = [
      window.matchMedia("(max-width: 639px), (pointer: coarse)"),
      window.matchMedia("(prefers-reduced-motion: reduce)"),
    ];
    media.forEach((m) => m.addEventListener("change", sync));
    const themeObserver = new MutationObserver(sync);
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });
    return () => {
      media.forEach((m) => m.removeEventListener("change", sync));
      themeObserver.disconnect();
    };
  }, []);

  useEffect(() => {
    const host = hostRef.current;
    if (!allowed || !host) {
      setNear(false);
      return undefined;
    }
    const observer = new IntersectionObserver(
      ([entry]) => setNear(entry?.isIntersecting ?? false),
      { rootMargin: MOUNT_MARGIN },
    );
    observer.observe(host);
    return () => observer.disconnect();
  }, [allowed]);

  return (
    <div ref={hostRef} aria-hidden="true" className="rr-home-faq-backdrop">
      {allowed && near && (
        <LetterGlitch
          characters={CODE_CHARACTERS}
          glitchColors={
            lightMode ? ["#12a3c9", "#6a9a1f"] : ["#4fd8f5", "#c9ff7d"]
          }
          baseColor={lightMode ? "#12a3c9" : "#4fd8f5"}
          lightMode={lightMode}
          fontSize={15}
          spacing={0.7}
          density={0.75}
          baseOpacity={0.1}
          glitchAmount={0.35}
          speed={0.55}
          flow={0.4}
          interactive={false}
          clickEffect="none"
          intro={false}
          dpr={1}
        />
      )}
    </div>
  );
}
