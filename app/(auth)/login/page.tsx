import type { Metadata } from "next"
import Link from "next/link"

import { LoginForm } from "@/components/auth/login-form"
import { Alert } from "@/components/ui/alert"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"

export const metadata: Metadata = {
  title: "Sign in",
  description: "Sign in to your Estate360 workspace — contacts, deals, inventory, bookings, and AI on loop.",
  robots: { index: false, follow: true },
  alternates: { canonical: "/login" },
}

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ checkEmail?: string; error?: string }>
}) {
  const { checkEmail, error } = await searchParams

  return (
    <Card>
      <CardHeader>
        <CardTitle>Welcome back</CardTitle>
        <CardDescription>Sign in to continue to your workspace.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        {checkEmail && (
          <Alert>
            Account created. Check <strong>{checkEmail}</strong> for a confirmation
            link, then sign in.
          </Alert>
        )}
        {error === "auth" && (
          <Alert variant="destructive">
            That link is invalid or has expired. Try signing in again.
          </Alert>
        )}
        <LoginForm />
        <p className="text-center text-sm text-muted-foreground">
          New here?{" "}
          <Link
            href="/signup"
            className="tap-target font-medium text-foreground underline-offset-4 hover:underline"
          >
            Create an account
          </Link>
        </p>
      </CardContent>
    </Card>
  )
}
