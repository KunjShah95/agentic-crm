"use client"

import { useSyncExternalStore } from "react"
import dynamic from "next/dynamic"
import { cn } from "@/lib/utils"

/*
 * The marketing "stage": a slow amber mesh-gradient shader on deep ink.
 *
 * Used behind the home hero, the closing CTA and every subpage hero so the site
 * has one lit surface, not three different glows. Rules:
 *  - The shader is WebGL and client-only, so it is loaded lazily and the CSS
 *    `.stage-fallback` paints the same palette underneath. If WebGL fails, or
 *    before hydration, the visitor sees the static version of the same light.
 *  - Under `prefers-reduced-motion` the shader renders one still frame.
 *  - Colors are the brand hue (68) stepped through ink, so the accent stays the
 *    only hue on the page. No purple/blue "AI" mesh.
 */
const MeshGradient = dynamic(
  () => import("@paper-design/shaders-react").then((m) => m.MeshGradient),
  { ssr: false }
)

const STAGE_COLORS = ["#0b0d10", "#2a1806", "#9a5300", "#0f1114", "#c98431"]

const REDUCED = "(prefers-reduced-motion: reduce)"
function subscribeReducedMotion(cb: () => void) {
  const mq = window.matchMedia(REDUCED)
  mq.addEventListener("change", cb)
  return () => mq.removeEventListener("change", cb)
}
function getReducedMotion() {
  return window.matchMedia(REDUCED).matches
}

export function ShaderStage({
  className,
  intensity = "full",
}: {
  className?: string
  /** "full" for the home hero, "soft" for subpage heroes and the closing band. */
  intensity?: "full" | "soft"
}) {
  const still = useSyncExternalStore(subscribeReducedMotion, getReducedMotion, () => false)

  return (
    <div aria-hidden className={cn("pointer-events-none absolute inset-0 -z-10 overflow-hidden", className)}>
      <div className="stage-fallback absolute inset-0" />
      <MeshGradient
        className={cn("absolute inset-0 transition-opacity duration-1000", intensity === "soft" ? "opacity-55" : "opacity-80")}
        style={{ width: "100%", height: "100%" }}
        colors={STAGE_COLORS}
        distortion={0.85}
        swirl={0.35}
        grainMixer={0.18}
        grainOverlay={0.12}
        speed={still ? 0 : 0.22}
        maxPixelCount={1920 * 1080}
      />
      {/* Ink vignette: keeps type contrast steady wherever the light drifts. */}
      <div className="stage-vignette absolute inset-0" />
      <div className="stage-grid absolute inset-0" />
    </div>
  )
}
