# Scheduled jobs

The maintenance jobs are plain GET routes under `app/api/cron/*`, guarded by
`lib/cron-auth.ts` (bearer `CRON_SECRET`, fail-closed in production). They do
not depend on the scheduler, so any cron works.

| Route | Purpose | Suggested schedule |
| --- | --- | --- |
| `/api/cron/whatsapp-drain` | Retry parked WhatsApp webhook batches | every 10 min |
| `/api/cron/hold-expiry` | Release expired unit holds back to AVAILABLE | hourly |
| `/api/cron/payments-overdue` | Persist `OVERDUE` on unpaid milestones past due date | daily |
| `/api/cron/follow-up-escalation` | Escalate overdue follow-up tasks to the workspace owner | hourly |

## Vercel

`vercel.json` at the repo root declares all four. Vercel Cron issues a `GET`
and, when `CRON_SECRET` is set in the project environment, sends
`Authorization: Bearer $CRON_SECRET` automatically.

## Anything else (OCI, Railway, a VPS, systemd)

Set `CRON_SECRET` in the app's environment and call each URL with the header:

```bash
curl -fsS -H "Authorization: Bearer $CRON_SECRET" \
  https://your-app.example.com/api/cron/payments-overdue
```

Without `CRON_SECRET`, the routes refuse in production (401) and are open only
in development.
