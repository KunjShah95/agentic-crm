"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { Button } from "@/components/ui/button"
import { ModeToggle } from "@/components/shell/mode-toggle"
import { ArrowRight, Layers, Menu, X } from "lucide-react"
import { NAV_LINKS } from "@/components/landing/site-config"
import { cn } from "@/lib/utils"
import { GTM_EVENTS, trackEvent } from "@/lib/analytics"

type Props = {
  isAuthed: boolean
  workspaceSlug?: string | null
  compact?: boolean
}

/**
 * Floating glass header.
 *
 * Sticky, but with a negative bottom margin equal to its own height, so the
 * first section of every marketing page (always a dark `.stage`) slides up
 * underneath it. Over the stage the pill is transparent ink; once the page
 * scrolls past ~24px it becomes the frosted `.nav-pill`, which reads on both
 * the stage and the light sections below.
 */
export function SiteHeader({ isAuthed, workspaceSlug, compact }: Props) {
  const [mobileOpen, setMobileOpen] = useState(false)
  const [scrolled, setScrolled] = useState(false)
  const pathname = usePathname()
  const primaryHref = isAuthed && workspaceSlug ? `/${workspaceSlug}/dashboard` : "/signup"

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24)
    onScroll()
    window.addEventListener("scroll", onScroll, { passive: true })
    return () => window.removeEventListener("scroll", onScroll)
  }, [])

  // Over the stage (top of page, menu closed) the header uses the stage's dark
  // tokens so its text is light in both themes.
  const onStage = !scrolled && !mobileOpen

  return (
    <header className="sticky top-0 z-40 -mb-[80px] h-[80px] px-3 pt-3 sm:px-4">
      <div
        className={cn(
          "relative mx-auto flex w-full max-w-[1200px] items-center justify-between rounded-md px-3 pl-4 text-foreground transition-[background-color,box-shadow,backdrop-filter] duration-300",
          compact ? "h-12" : "h-14",
          onStage ? "dark bg-transparent" : "nav-pill"
        )}
      >
        <Link href="/" className="group flex items-center gap-2.5" aria-label="Estate360 home">
          <span className="flex size-8 items-center justify-center rounded-md bg-gradient-to-b from-[oklch(0.72_0.15_70)] to-brand-solid shadow-[inset_0_1px_0_oklch(1_0_0/0.35),0_4px_12px_-4px_oklch(0.58_0.16_68/0.7)] transition-transform duration-300 group-hover:-rotate-6">
            <Layers className="size-4 text-brand-foreground" aria-hidden />
          </span>
          <span className="text-[13px] font-semibold tracking-[0.18em]">ESTATE360</span>
        </Link>

        <nav
          className="absolute left-1/2 hidden -translate-x-1/2 items-center gap-1 text-[13px] font-medium md:flex"
          aria-label="Primary"
        >
          {NAV_LINKS.map((link) => {
            const active = pathname === link.href || pathname.startsWith(`${link.href}/`)
            return (
              <Link
                key={link.href}
                href={link.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "rounded-md px-3 py-2 transition-colors duration-200",
                  active
                    ? "bg-foreground/[0.07] text-foreground"
                    : "text-muted-foreground hover:bg-foreground/[0.05] hover:text-foreground"
                )}
              >
                {link.label}
              </Link>
            )
          })}
        </nav>

        <div className="hidden items-center gap-1.5 md:flex">
          <ModeToggle />
          {!isAuthed ? (
            <>
              <Button variant="ghost" size="sm" className="rounded-md text-[13px]" render={<Link href="/login" />}>
                Sign in
              </Button>
              <Button
                variant="brand"
                size="sm"
                className="group gap-1.5 rounded-md px-3.5 text-[13px] shadow-[inset_0_1px_0_oklch(1_0_0/0.25)]"
                render={
                  <Link
                    href="/signup"
                    onClick={() => trackEvent(GTM_EVENTS.headerStartFree, { location: "header" })}
                  />
                }
              >
                Start free
                <ArrowRight className="size-3.5 transition-transform duration-200 group-hover:translate-x-0.5" aria-hidden />
              </Button>
            </>
          ) : (
            <Button size="sm" className="gap-1.5 rounded-md" render={<Link href={primaryHref} />}>
              Go to workspace <ArrowRight className="size-3.5" aria-hidden />
            </Button>
          )}
        </div>

        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={mobileOpen ? "Close menu" : "Open menu"}
          aria-expanded={mobileOpen}
          onClick={() => setMobileOpen((v) => !v)}
          className="rounded-md md:hidden"
        >
          {mobileOpen ? <X className="size-4" aria-hidden /> : <Menu className="size-4" aria-hidden />}
        </Button>
      </div>

      {mobileOpen && (
        <div className="nav-pill animate-in fade-in slide-in-from-top-2 mx-auto mt-2 max-w-[1200px] rounded-md px-4 py-4 md:hidden">
          <nav className="flex flex-col gap-1 text-sm font-medium" aria-label="Mobile">
            {NAV_LINKS.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                onClick={() => setMobileOpen(false)}
                className="rounded-md px-3 py-2.5 hover:bg-muted"
              >
                {link.label}
              </Link>
            ))}
            <Button
              variant="brand"
              className="mt-3 rounded-md"
              render={<Link href={primaryHref} onClick={() => setMobileOpen(false)} />}
            >
              {isAuthed ? "Open workspace" : "Start free"}
            </Button>
            {!isAuthed && (
              <Button
                variant="outline"
                className="mt-2 rounded-md"
                render={<Link href="/login" onClick={() => setMobileOpen(false)} />}
              >
                Sign in
              </Button>
            )}
          </nav>
        </div>
      )}
    </header>
  )
}
