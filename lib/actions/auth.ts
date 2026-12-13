"use server"

import bcrypt from "bcryptjs"
import { cookies, headers } from "next/headers"
import { z } from "zod"

import { handleAction, type Result } from "@/lib/actions"
import { auth, ACTIVE_WORKSPACE_COOKIE, resolveAppUser } from "@/lib/auth"
import { db } from "@/lib/db"
import { assertSeatAvailable } from "@/modules/billing/quota"
import { AppError } from "@/lib/errors"
import { slugify } from "@/lib/format"
import { acceptInviteSchema, loginSchema, signupSchema } from "@/lib/validators"
import type { Role } from "@/lib/generated/prisma/client"
import { hitRateLimit, RateLimitedError } from "@/modules/web-contact/rate-limit"
import { createClient } from "@/utils/supabase/server"
import { DEFAULT_STAGES_GENERIC as DEFAULT_STAGES } from "@/lib/default-stages"

async function supabaseServer() {
  return createClient(await cookies())
}

async function clientIp() {
  const h = await headers()
  const fwd = h.get("x-forwarded-for")
  return fwd?.split(",")[0]?.trim() ?? h.get("x-real-ip") ?? "unknown"
}

async function uniqueSlug(base: string) {
  const slug = slugify(base) || "workspace"
  let candidate = slug
  let i = 2
  while (await db.workspace.findUnique({ where: { slug: candidate } })) {
    candidate = `${slug}-${i++}`
  }
  return candidate
}

/** Where to land after auth: the user's oldest workspace, or marketing. */
async function dashboardPath(userId: string) {
  const membership = await db.workspaceMember.findFirst({
    where: { userId },
    orderBy: { createdAt: "asc" },
    include: { workspace: { select: { slug: true } } },
  })
  return membership ? `/${membership.workspace.slug}/dashboard` : "/"
}

export async function loginAction(
  input: unknown
): Promise<Result<{ ok: true; redirectTo: string }>> {
  return handleAction(async () => {
    // Rate limit: 5 login attempts per minute per IP
    const rl = await hitRateLimit(`login:${await clientIp()}`, {
      windowMs: 60_000,
      max: 5,
    })
    if (!rl.ok) {
      throw new RateLimitedError(
        `Too many login attempts. Try again in ${rl.retryAfterSec}s.`,
        rl.retryAfterSec
      )
    }

    const parsed = loginSchema.safeParse(input)
    if (!parsed.success) {
      throw new AppError("VALIDATION", "Enter a valid email and password.")
    }

    const supabase = await supabaseServer()
    const { data, error } = await supabase.auth.signInWithPassword({
      email: parsed.data.email,
      password: parsed.data.password,
    })

    if (error) {
      /*
       * Legacy accounts predate Supabase Auth: their only credential is the
       * bcrypt hash in public.User. Verify it once, then create the matching
       * Supabase identity with the same password so the account keeps working
       * without a reset.
       */
      const legacy = await db.user.findUnique({ where: { email: parsed.data.email } })
      const valid = legacy?.passwordHash
        ? await bcrypt.compare(parsed.data.password, legacy.passwordHash)
        : false
      if (!legacy || !valid) {
        throw new AppError("INVALID_CREDENTIALS", "Invalid email or password.", 401)
      }

      const { data: created, error: createError } = await supabase.auth.signUp({
        email: parsed.data.email,
        password: parsed.data.password,
        options: { data: { name: legacy.name } },
      })
      if (createError || !created.user || created.user.identities?.length === 0) {
        throw new AppError("INVALID_CREDENTIALS", "Invalid email or password.", 401)
      }
      if (!created.session) {
        throw new AppError(
          "EMAIL_CONFIRM_REQUIRED",
          "Your account still needs email confirmation. Reset your password to finish signing in.",
          401
        )
      }
      await db.user.update({
        where: { id: legacy.id },
        data: { authUserId: created.user.id },
      })
      return { ok: true, redirectTo: await dashboardPath(legacy.id) }
    }

    if (!data.user) {
      throw new AppError("INVALID_CREDENTIALS", "Invalid email or password.", 401)
    }

    const appUser = await resolveAppUser(data.user)
    if (!appUser) {
      throw new AppError(
        "ACCOUNT_CONFLICT",
        "This email is already linked to a different account. Contact your administrator.",
        403
      )
    }

    return { ok: true, redirectTo: await dashboardPath(appUser.id) }
  })
}

export async function signupAction(
  input: unknown
): Promise<Result<{ ok: true; redirectTo: string }>> {
  return handleAction(async () => {
    // Rate limit: 3 signups per 5 minutes per IP
    const rl = await hitRateLimit(`signup:${await clientIp()}`, {
      windowMs: 300_000,
      max: 3,
    })
    if (!rl.ok) {
      throw new RateLimitedError(
        `Too many signup attempts. Try again in ${rl.retryAfterSec}s.`,
        rl.retryAfterSec
      )
    }

    const parsed = signupSchema.safeParse(input)
    if (!parsed.success) {
      const first = parsed.error.issues[0]
      throw new AppError("VALIDATION", first?.message ?? "Check your details.")
    }

    const existing = await db.user.findUnique({
      where: { email: parsed.data.email },
    })
    if (existing) {
      throw new AppError(
        "EMAIL_TAKEN",
        "An account with that email already exists. Log in instead."
      )
    }

    const invite = parsed.data.inviteToken
      ? await db.workspaceInvite.findUnique({
          where: { token: parsed.data.inviteToken },
          include: { workspace: true },
        })
      : null
    if (invite && (invite.accepted || invite.expiresAt < new Date())) {
      throw new AppError("INVITE_INVALID", "This invite is invalid or has expired.")
    }

    // Check the seat before creating the auth identity, so a full workspace
    // cannot leave an orphaned auth user behind. The transaction re-checks it
    // under the same lock when the membership is written.
    if (invite) {
      await db.$transaction(async (tx) => {
        await assertSeatAvailable(tx, invite.workspaceId, undefined, {
          acceptingInviteId: invite.id,
        })
      })
    }

    const slug = invite ? invite.workspace.slug : await uniqueSlug(parsed.data.workspaceName)

    const supabase = await supabaseServer()
    const { data: signUp, error: signUpError } = await supabase.auth.signUp({
      email: parsed.data.email,
      password: parsed.data.password,
      options: { data: { name: parsed.data.name } },
    })
    if (signUpError) {
      throw new AppError("SIGNUP_FAILED", signUpError.message)
    }
    // Supabase returns a fake user with no identities for an email that is
    // already registered, to avoid leaking account existence.
    if (signUp.user?.identities?.length === 0) {
      throw new AppError(
        "EMAIL_TAKEN",
        "An account with that email already exists. Log in instead."
      )
    }
    const authUser = signUp.user
    if (!authUser) {
      throw new AppError("SIGNUP_FAILED", "Could not create your account. Try again.")
    }

    if (invite) {
      await db.$transaction(async (tx) => {
        await assertSeatAvailable(tx, invite.workspaceId, undefined, {
          acceptingInviteId: invite.id,
        })
        const user = await tx.user.create({
          data: {
            email: parsed.data.email,
            name: parsed.data.name,
            authUserId: authUser.id,
          },
        })
        await tx.workspaceMember.create({
          data: {
            workspaceId: invite.workspaceId,
            userId: user.id,
            role: invite.role as Role,
          },
        })
        await tx.workspaceInvite.update({
          where: { id: invite.id },
          data: { accepted: true },
        })
      })
    } else {
      await db.$transaction(async (tx) => {
        const user = await tx.user.create({
          data: {
            email: parsed.data.email,
            name: parsed.data.name,
            authUserId: authUser.id,
          },
        })
        const workspace = await tx.workspace.create({
          data: {
            name: parsed.data.workspaceName,
            slug,
            stages: {
              create: DEFAULT_STAGES.map((s, i) => ({ ...s, order: i })),
            },
          },
        })
        await tx.workspaceMember.create({
          data: {
            workspaceId: workspace.id,
            userId: user.id,
            role: "OWNER",
          },
        })
      })
    }

    // Email confirmation on: the account and workspace exist, but there is no
    // session until the link is clicked.
    if (!signUp.session) {
      return {
        ok: true as const,
        redirectTo: `/login?checkEmail=${encodeURIComponent(parsed.data.email)}`,
      }
    }

    return { ok: true, redirectTo: `/${slug}/dashboard` }
  })
}

const resetRequestSchema = z.string().email()
const resetPasswordSchema = z
  .object({ password: z.string().min(8), confirm: z.string() })
  .refine((value) => value.password === value.confirm, {
    message: "Passwords do not match.",
    path: ["confirm"],
  })

/** Email a Supabase recovery link. The response never reveals whether the address exists. */
export async function requestPasswordResetAction(
  email: unknown
): Promise<Result<{ ok: true }>> {
  return handleAction(async () => {
    const rl = await hitRateLimit(`reset:${await clientIp()}`, {
      windowMs: 300_000,
      max: 3,
    })
    if (!rl.ok) {
      throw new RateLimitedError(
        `Too many reset requests. Try again in ${rl.retryAfterSec}s.`,
        rl.retryAfterSec
      )
    }

    const parsed = resetRequestSchema.safeParse(email)
    if (!parsed.success) throw new AppError("VALIDATION", "Enter a valid email.")

    const supabase = await supabaseServer()
    const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000"
    await supabase.auth.resetPasswordForEmail(parsed.data, {
      redirectTo: `${appUrl}/auth/callback?next=/reset-password`,
    })

    return { ok: true }
  })
}

/** Set a new password using the recovery session established by the email link. */
export async function updatePasswordAction(
  input: unknown
): Promise<Result<{ ok: true; redirectTo: string }>> {
  return handleAction(async () => {
    const parsed = resetPasswordSchema.safeParse(input)
    if (!parsed.success) {
      throw new AppError(
        "VALIDATION",
        parsed.error.issues[0]?.message ?? "Check your new password."
      )
    }

    const supabase = await supabaseServer()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) {
      throw new AppError(
        "UNAUTHENTICATED",
        "That reset link has expired. Request a new one.",
        401
      )
    }

    const { error } = await supabase.auth.updateUser({
      password: parsed.data.password,
    })
    if (error) throw new AppError("RESET_FAILED", error.message)

    return { ok: true, redirectTo: "/login" }
  })
}

export async function acceptInviteAction(
  token: string
): Promise<Result<{ redirectTo: string; workspaceId: string }>> {
  return handleAction(async () => {
    const session = await auth()
    if (!session?.user?.id) {
      throw new AppError("UNAUTHENTICATED", "You need to log in first.", 401)
    }
    const parsed = acceptInviteSchema.safeParse({ token })
    if (!parsed.success) throw new AppError("VALIDATION", "Invalid invite link.")

    const invite = await db.workspaceInvite.findUnique({
      where: { token: parsed.data.token },
      include: { workspace: { select: { slug: true, name: true } } },
    })
    if (!invite || invite.accepted || invite.expiresAt < new Date()) {
      throw new AppError(
        "INVITE_INVALID",
        "This invite is invalid or has expired."
      )
    }

    const userId = session.user.id
    await db.$transaction(async (tx) => {
      const already = await tx.workspaceMember.findUnique({
        where: { workspaceId_userId: { workspaceId: invite.workspaceId, userId } },
        select: { userId: true },
      })
      // Re-checked at acceptance: the plan may have shrunk since the invite
      // was sent. An existing member re-opening the link takes no new seat.
      if (!already) {
        await assertSeatAvailable(tx, invite.workspaceId, undefined, { acceptingInviteId: invite.id })
        await tx.workspaceMember.create({
          data: { workspaceId: invite.workspaceId, userId, role: invite.role as Role },
        })
      }
      await tx.workspaceInvite.update({
        where: { id: invite.id },
        data: { accepted: true },
      })
    })

    const cookieStore = await cookies()
    cookieStore.set(ACTIVE_WORKSPACE_COOKIE, invite.workspaceId, {
      path: "/",
      maxAge: 60 * 60 * 24 * 365,
      sameSite: "lax",
    })

    return {
      redirectTo: `/${invite.workspace.slug}/contacts`,
      workspaceId: invite.workspaceId,
    }
  })
}
