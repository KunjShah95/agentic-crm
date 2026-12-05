import Link from "next/link"
import { Button } from "@/components/ui/button"
import { ArrowRight } from "lucide-react"
import { ShaderStage } from "@/components/landing/shader-stage"

type Props = {
  eyebrow?: string
  title: React.ReactNode
  description: string
  primaryCta?: { href: string; label: string }
  secondaryCta?: { href: string; label: string }
}

/**
 * Above-the-fold hero for the marketing subpages (/product, /pricing, /contact…).
 *
 * Sits on the same `ShaderStage` as the home hero (softer intensity), so every
 * marketing page opens on one lit ink surface and the floating header always
 * has a dark ground under it at scroll 0. `.dark` on the section scopes the
 * dark token set, so the stage reads the same in either theme.
 */
export function PageHero({ eyebrow, title, description, primaryCta, secondaryCta }: Props) {
  return (
    <section className="dark stage relative isolate overflow-hidden">
      <ShaderStage intensity="soft" />

      <div className="relative mx-auto max-w-[920px] px-6 pb-20 pt-36 text-center lg:pb-28 lg:pt-44">
        {eyebrow ? (
          /* 11px text on the light canvas — needs `--brand-solid` for AA, see
             the note on the same eyebrow in section-header.tsx. */
          <p className="glass mx-auto inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 text-[12px] font-medium text-foreground/80">
            <span className="size-1.5 rounded-full bg-brand shadow-[0_0_8px_oklch(0.68_0.16_68)]" aria-hidden />
            {eyebrow}
          </p>
        ) : null}

        <h1 className="text-stage-gradient mt-6 font-display text-[40px] font-semibold leading-[1.02] tracking-[-0.04em] text-balance sm:text-[56px] lg:text-[64px]">
          {title}
        </h1>

        <p className="mx-auto mt-6 max-w-[56ch] text-[17px] leading-8 text-pretty text-foreground/70">
          {description}
        </p>

        {(primaryCta || secondaryCta) && (
          <div className="mt-10 flex flex-wrap items-center justify-center gap-3">
            {primaryCta ? (
              <Button
                variant="brand"
                size="lg"
                className="group h-12 gap-2 rounded-md px-7 shadow-[inset_0_1px_0_oklch(1_0_0/0.3),0_10px_30px_-10px_oklch(0.68_0.16_68/0.8)] active:scale-[0.98]"
                render={<Link href={primaryCta.href} />}
              >
                {primaryCta.label}
                {/* ArrowRight, not ArrowUpRight: every caller passes an internal
                    href (`/signup`, `/{slug}/dashboard`, `#contact-form`), and the
                    "leaves the site" glyph was asserting otherwise. The nudge is
                    horizontal only — the old diagonal also moved the glyph up,
                    which reads as a bounce rather than a direction. */}
                <ArrowRight
                  className="size-4 transition-transform group-hover:translate-x-0.5"
                  aria-hidden
                />
              </Button>
            ) : null}
            {secondaryCta ? (
              <Button
                size="lg"
                variant="ghost"
                className="glass h-12 rounded-md px-6 text-foreground hover:bg-white/10 active:scale-[0.98]"
                render={<Link href={secondaryCta.href} />}
              >
                {secondaryCta.label}
              </Button>
            ) : null}
          </div>
        )}
      </div>
    </section>
  )
}
