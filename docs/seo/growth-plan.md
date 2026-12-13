# Estate360 — SEO / AEO / GEO growth plan

Written 2026-12-05 against the production deployment
(`https://agentic-crm-henna.vercel.app`) and the `feat/broker-listings-lead-hub`
branch. This is the working plan, not a one-off audit: the audit findings are
in §1, the keyword map in §2, and the channel sequence in §4. Update the
checkboxes as items land.

## 0. Domain reality check

- The app's production origin is the Vercel app URL above. `estate360.in`
  serves a different (WordPress) site, so it cannot be the canonical without
  pointing it at this deployment first.
- Until a custom domain is attached to the Vercel project, the Vercel host
  **is** the canonical. That is fine — a consistent canonical on a
  `*.vercel.app` host beats an inconsistent one split across two domains.
- Decision needed (owner): attach a subdomain such as `app.estate360.in` or
  `crm.estate360.in` to the Vercel project, then set
  `NEXT_PUBLIC_SITE_URL` to it. One env var change; the whole absolute-URL
  surface follows because everything derives from `resolveBaseUrl()`.

## 1. Audit findings

### Fixed in this branch

- [x] **P0 — Production canonicals pointed at localhost.**
  `NEXT_PUBLIC_SITE_URL` was not set on the Vercel project, so `resolveBaseUrl()`
  fell back to `http://localhost:3000` in production. Verified live 2026-12-05:
  `<link rel="canonical">`, `og:url`, `sitemap.xml` and every `llms.txt` link
  addressed `localhost:3000`. Google cannot index a sitemap of localhost URLs;
  this alone zeroes organic discovery. Fixed three ways: the env var is now
  set on the Vercel project (production), `resolveBaseUrl()` falls back to
  Vercel's own `VERCEL_PROJECT_PRODUCTION_URL` / `VERCEL_URL` before localhost,
  and the checked-in `llms.txt` files were regenerated against the real origin.
- [x] **No machine-readable pricing.** Added `public/pricing.md` (plans,
  limits, inclusions as plain markdown) and linked it from `llms.txt` and
  allowed it for AI crawlers in `robots.ts`. AI agents comparing CRMs
  programmatically skip vendors whose pricing they cannot parse.
- [x] **Missing high-intent comparison pages.** Added `/compare/sell-do`,
  `/compare/zoho-crm`, `/compare/leadsquared` (data-driven, same pattern as
  the existing Excel/generic-CRM pages) with sitemap entries.
- [x] **Radius conformance failures** in the landing redesign (28 violations
  in `token-radius.test.ts`) mapped back onto the token scale (xs/sm/md).

### Must be verified before this branch merges

- [ ] **Vercel cron plan.** `vercel.json` declares four crons including
  `*/10 * * * *` (whatsapp-drain). An earlier commit on master
  ("drop Hobby-incompatible cron config blocking Vercel deploys") removed
  cron config because it blocked deploys on the Hobby plan. Confirm the
  project's plan supports sub-hourly crons, or the merge will break deploys.
  Fallback: drive the same routes from an external scheduler
  (`docs/operations/cron.md`).
- [ ] **Database migration.** This branch replaces `prisma/migrations/` with
  `supabase/migrations/` and rewrites auth (NextAuth → Supabase Auth).
  Apply the Supabase migrations to the production database and set the new
  env vars (see `docs/auth-supabase.md`) before merging — merging first
  deploys code against a schema and auth provider that no longer match.

### Already strong (keep)

- `robots.ts`: tenant surfaces blocked for everyone, AI answer engines
  (GPTBot, ClaudeBot, PerplexityBot, Google-Extended, …) explicitly allowed
  over the marketing surface.
- Sitemap built from the same `PAGES` spec as titles/descriptions, so a page
  cannot be indexed without a keyword decision.
- JSON-LD: `Organization`, priced `SoftwareApplication` (AggregateOffer in
  INR), `FAQPage` generated from the same array the page renders. No
  fabricated `aggregateRating` — correctly, since invented ratings are a
  manual-action risk.
- `llms.txt` + `llms-full.txt` generated at build (`prebuild`), kept current
  by `marketing-seo.test.ts`.
- English/Gujarati/Hindi positioning is real product surface (templates,
  documents, public sites), not keyword stuffing.

### Structural gaps

- 14 indexed pages, all product/marketing. No content hub, no templates, no
  glossary, no feature pages — one `/product` page carries at least five
  distinct intents (inventory, cost sheets, site visits, WhatsApp, RERA).
- No third-party presence at all (no G2/Capterra/SoftwareSuggest listings).
  AI answer engines cite third-party sources far more than vendor sites
  (brands are cited ~6.5× more via third parties), so Estate360 is currently
  nearly uncitable except by fetching its own homepage.
- No video. Google AI Overviews and Perplexity cite YouTube heavily for
  how-to queries.
- `/demo` exists but is not in `PAGES`/sitemap; a crawlable read-only demo
  would be the highest-converting indexable asset the product can offer.
- No `HowTo`/`Article` schema, no author attribution (no blog exists yet).

## 2. Niche keyword map

Strategy: do not fight Sell.Do/LeadSquared/Zoho for the head term
"real estate crm" (they out-authority a young domain on it). Own the wedges
that are (a) real product surface here and (b) thin in competitor content.

| # | Wedge | Head term | Long-tail / question terms | Page | Status |
|---|-------|-----------|----------------------------|------|--------|
| 1 | vs named competitors | `sell.do alternative`, `zoho crm alternative real estate`, `leadsquared alternative` | `estate360 vs sell.do`, `leadsquared pricing`, `zoho crm for real estate` | `/compare/*` | 3 live in this branch; more below |
| 2 | Broker / channel-partner first | `crm for property brokers india` | `channel partner management software`, `broker commission tracking software`, `broker app for builders india` | `/channel-partner-management` (to build), `/compare/excel` | to build |
| 3 | CLP collections | `construction linked payment plan software` | `clp payment schedule template`, `demand letter format rera`, `real estate payment schedule excel` | `/clp-collections` (to build) + template download | to build |
| 4 | Site-visit proof | `site visit tracking software` | `gps site visit app real estate`, `fake site visit reports builder` | `/site-visit-tracking` (to build) | to build |
| 5 | Excel migration | `builder crm vs excel` | `real estate inventory excel template`, `excel inventory management real estate alternative` | `/compare/excel` | live |
| 6 | WhatsApp in Indian languages | `whatsapp crm for real estate` | `whatsapp crm gujarati hindi`, `whatsapp demand letter payment link` | `/whatsapp-crm` (to build) | to build |
| 7 | Brokerage listings (new hub) | `property listing management software` | `crm for resale brokers`, `listing lead matching software india` | `/brokerage-listings` (to build, follow the listings feature) | to build |
| 8 | Gujarat / Ahmedabad | `real estate crm ahmedabad` | `builder crm gujarat`, `rera gujarat compliance software`, `crm for builders ahmedabad` | `/crm-for-builders-ahmedabad` (only with genuine local content: GujRERA specifics) | to build |
| 9 | Cost sheets | `cost sheet software real estate` | `real estate cost sheet format excel`, `cost sheet calculator builder` | template + `/product` section | to build |
| 10 | Best-of hub | `best real estate crm software india` | `real estate crm india with price`, `cheapest real estate crm india` | `/best-real-estate-crm-india` (to build; honest table, disclosed self-interest, verified prices with dates) | to build |

Rules that already govern this table (enforced by tests): one primary term
per page, titles ≤70 chars with brand, descriptions 110–165 chars, no
consultant-register voice, every claim tied to a checkable mechanism.

### Comparison pages still to add (pattern is now cheap: one data entry + one `PAGES` row)

`/compare/buildesk`, `/compare/daebuild`, `/compare/leadrat`,
`/compare/hubspot`, `/compare/salesforce`, `/compare/telecrm`,
`/compare/kylas`. "X alternative" phrasing can reuse the same slugs with
alternative-focused titles as separate specs later.
Keep the existing fairness rule: describe the competitor as the category
genuinely works, hedge unverifiable claims with "confirm in the demo", and
cite prices only from the vendor's own public pages with a read date.

### AEO question bank (next FAQ batch for `content/marketing.ts`)

Each answer ≤320 chars, leads with the substance, quotes verifiable numbers.
Candidates: "How much does a real estate CRM cost in India?", "What is a
construction-linked payment plan?", "How do builders track site visits?",
"Can a broker see another broker's leads in a CRM?", "Does a CRM generate
RERA demand letters?", "What is the difference between a builder CRM and
Zoho/HubSpot?", "How long does it take to migrate from Excel to a builder
CRM?", "Is WhatsApp messaging in a CRM compliant in India?".

## 3. AEO / GEO actions

1. **Freshness is tested, keep it that way.** FAQ/llms/schema all derive from
   one source; `marketing-seo.test.ts` fails CI on drift. Extend the same
   treatment to any new content type before publishing it.
2. **Third-party presence (highest leverage).** Create and complete:
   G2, Capterra, GetApp, SoftwareSuggest, Techjockey, FindThatSoftware,
   AlternativeTo. Fill pricing, features and screenshots from the same
   facts as `pricing.md`; ask every pilot customer for a review when they
   renew, never invent one.
3. **Get into the best-of lists buyers actually read.** The Indian
   real-estate CRM best-of SERP is dominated by vendor blogs (Sell.Do,
   AuraStack, Sthan, HomeLead, Realatic, …). Pitch inclusion with honest
   pricing/positioning; several of those are self-ranking advertorials that
   accept listings.
4. **Video.** Three screen recordings (import inventory from CSV → first
   booking → CLP demand letter on WhatsApp) cover the three highest-intent
   how-to queries and give AI Overviews a YouTube citation target.
5. **Templates as lead magnets.** CLP schedule template, cost-sheet format,
   site-visit report format — downloadable, indexable, and the exact
   long-tails in §2 rows 3/4/9. Gate the file behind email, keep the page
   content fully readable by crawlers.
6. **Monthly AI citation audit.** Run 20 queries (the §2 heads + "best real
   estate crm india" + brand vs) through Google AI Overviews, ChatGPT and
   Perplexity. Log: cited? which page? which competitor? Save the log next
   to this file (`docs/seo/ai-citation-log.md`) and diff month over month.
7. **Reddit/Quora/community.** Answer builder-operator questions where they
   are asked (r/RealEstateIndia-style communities, Quora "best CRM for
   builders"), leading with the mechanism, linking only when it is the
   honest answer. No astroturfing — it is detectable and fatal to trust.
8. **Associations.** CREDAI/GIPEC (Gujarat) chapter demos and the NAAR-style
   association pool are distribution, not just features: one association
   listing page is worth a quarter of blog posts.

## 4. Sequence

**30 days** — verify §1 merge blockers; submit sitemap in Google Search
Console + Bing Webmaster Tools; claim the five directory listings;
`/pricing.md` live; CLP template page; first AI citation audit baseline;
Product Hunt launch prep (tagline from `BRAND.tagline`, first comment from
a pilot user if one exists).

**60 days** — `/best-real-estate-crm-india` hub; feature pages for wedges
2, 4, 6; three comparison pages from the §2 list; two YouTube how-tos;
one association demo session in Gujarat.

**90 days** — city page for Ahmedabad (GujRERA-specific content);
glossary batch 1 (CLP, RERA, carpet vs super built-up, channel partner);
crawlable read-only demo at `/demo` added to `PAGES`; first customer case
study with numbers (site visits verified, collections days saved) — only
with a real customer and real figures.

## 5. Measurement

- GSC: impressions/clicks by §2 cluster, indexed page count, queries where
  Estate360 is in positions 4–20 (strike-distance list).
- Referrals: ChatGPT/Perplexity/AI Overview traffic (UTM `utm_source` on
  outbound trial links; check `llms.txt` fetches in server logs monthly).
- AI citation log (§3.6) reviewed monthly; a query moving from "competitor
  cited" to "Estate360 cited" is the AEO KPI.
- Organic-attributed trial signups, reviewed weekly against the same
  `PAGES` primary terms — a page that ranks but never starts a trial is
  rewritten or retired.
