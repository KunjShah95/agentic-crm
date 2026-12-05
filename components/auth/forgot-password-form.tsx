"use client"

import { useState, useTransition } from "react"
import { LoaderCircle } from "lucide-react"

import { requestPasswordResetAction } from "@/lib/actions/auth"
import { Button } from "@/components/ui/button"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Alert } from "@/components/ui/alert"

export function ForgotPasswordForm() {
  const [error, setError] = useState<string | null>(null)
  const [sent, setSent] = useState(false)
  const [isPending, startTransition] = useTransition()

  function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError(null)
    const form = new FormData(event.currentTarget)
    startTransition(async () => {
      const result = await requestPasswordResetAction(form.get("email"))
      if (result.error) {
        setError(result.error.message)
        return
      }
      setSent(true)
    })
  }

  if (sent) {
    return (
      <Alert>
        If an account exists for that address, a reset link is on its way.
        Check your inbox and spam folder.
      </Alert>
    )
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-5">
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="email">Email address</FieldLabel>
          <Input
            id="email"
            name="email"
            type="email"
            placeholder="you@company.com"
            autoComplete="email"
            required
            className="focus-visible:ring-brand"
          />
        </Field>
      </FieldGroup>

      {error && <Alert variant="destructive">{error}</Alert>}

      <Button type="submit" variant="brand" disabled={isPending} className="w-full">
        {isPending && <LoaderCircle data-icon="inline-start" className="animate-spin" />}
        {isPending ? "Sending…" : "Send reset link"}
      </Button>
    </form>
  )
}
