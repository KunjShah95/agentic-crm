# Supabase Auth

The app authenticates with **Supabase Auth** and keeps its own domain data in
`public.*` via Prisma. This replaces the previous NextAuth v5 (Credentials)
setup.

## How identities map

- Supabase owns credentials in `auth.users`.
- `public.User` stays the identity every FK points at (memberships, contacts,
  billing). `User.authUserId` bridges to `auth.users.id`.
- `resolveAppUser()` (`lib/auth.ts`) links by `authUserId` first, then claims an
  existing row by email on first sign-in, and creates a profile for a new
  identity (e.g. first OAuth login) when no row exists.
- Accounts that predate the migration still have a bcrypt hash in
  `User.passwordHash`. On login, if Supabase rejects the password but bcrypt
  matches, the same password is used to create the Supabase identity. Once every
  legacy account has signed in, `passwordHash` and `bcryptjs` can be removed.

## Code map

| Piece | File |
| --- | --- |
| Server session shim (`auth()`) | `lib/auth.ts` |
| Shared session types | `lib/auth-types.ts` |
| Client shim (`useSession`, `update`, `signOut`, `SessionProvider`) | `lib/auth-client.tsx` |
| Session endpoint | `app/api/auth/session/route.ts` |
| OAuth / recovery code exchange | `app/auth/callback/route.ts` |
| Email-link (token hash) verification | `app/auth/confirm/route.ts` |
| Cookie refresh | `proxy.ts` (Next 16's rename of `middleware.ts`) |
| Login / signup / invite / reset actions | `lib/actions/auth.ts` |

Call sites still use `auth()` and `session.user.id` / `session.workspaces` /
`session.activeWorkspaceId`, so the rest of the app did not change. The active
workspace is a UI cookie (`active_workspace_id`), not a JWT claim.

## Supabase dashboard setup (required)

1. **Authentication → Providers → Email**: enable email/password.
2. **Confirm email**: decide what you want.
   - Off: signup returns a session immediately and lands in the dashboard.
   - On: signup redirects to `/login?checkEmail=…` until the link is clicked.
3. **URL Configuration**:
   - Site URL: your app origin (e.g. `http://localhost:3000` in dev).
   - Redirect URLs: `<origin>/auth/callback`, `<origin>/auth/confirm`.
4. **Google** (optional): enable the provider and add
   `<origin>/auth/callback` as a redirect.

## Env

```
DATABASE_URL=...                            # same Supabase project
NEXT_PUBLIC_SUPABASE_URL=https://<ref>.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
NEXT_PUBLIC_APP_URL=http://localhost:3000    # used in reset emails
```

`NEXT_PUBLIC_SUPABASE_URL` and `DATABASE_URL` must point at the **same**
project, or auth identities and app rows live in different databases.

## Follow-ups

- RLS: Prisma connects as the Postgres role, so policies do not apply to it.
  Moving tenant queries onto a Supabase client would allow `auth.uid()`-based
  policies.
- Clear `User.passwordHash` once legacy accounts have migrated.
- Verification email delivery needs SMTP configured in Supabase for production.
