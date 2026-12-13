import crypto from "crypto"

/**
 * Shared bearer-token check for cron endpoints.
 *
 * Fails closed in production when `CRON_SECRET` is unset: without it, anyone
 * who finds the URL could trigger the job. Outside production the check is
 * skipped so a local `curl` works without configuration.
 */
export function cronAuthorized(req: Request): boolean {
  const secret = process.env.CRON_SECRET
  if (!secret) return process.env.NODE_ENV !== "production"
  const header = req.headers.get("authorization") ?? ""
  const token = header.replace(/^Bearer\s+/i, "")
  const a = Buffer.from(token)
  const b = Buffer.from(secret)
  return a.length === b.length && crypto.timingSafeEqual(a, b)
}
