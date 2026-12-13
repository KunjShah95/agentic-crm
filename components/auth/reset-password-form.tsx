"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { LoaderCircle } from "lucide-react"

import { updatePasswordAction } from "@/lib/actions/auth"
import { Button } from "@/components/ui/button"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { PasswordInput } from "@/components/ui/password-input"
import { Alert } from "@/components/ui/alert"

export function ResetPasswordForm() {
  const router = useRouter()
  const [error, setError] = useState<string | null>(null)
  const [isPending, startTransition] = useTransition()

  function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError(null)
    const form = new FormData(event.currentTarget)
    startTransition(async () => {
      const result = await updatePasswordAction({
        password: form.get("password"),
        confirm: form.get("confirm"),
      })
      if (result.error) {
        setError(result.error.message)
        return
      }
      router.push(result.data?.redirectTo ?? "/login")
      router.refresh()
    })
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-5">
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="password">New password</FieldLabel>
          <PasswordInput
            id="password"
            name="password"
            placeholder="At least 8 characters"
            autoComplete="new-password"
            minLength={8}
            required
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="confirm">Confirm new password</FieldLabel>
          <PasswordInput
            id="confirm"
            name="confirm"
            placeholder="Repeat the password"
            autoComplete="new-password"
            minLength={8}
            required
          />
        </Field>
      </FieldGroup>

      {error && <Alert variant="destructive">{error}</Alert>}

      <Button type="submit" variant="brand" disabled={isPending} className="w-full">
        {isPending && <LoaderCircle data-icon="inline-start" className="animate-spin" />}
        {isPending ? "Saving…" : "Set new password"}
      </Button>
    </form>
  )
}
