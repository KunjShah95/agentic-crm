/**
 * Comparison copy — the highest-intent SEO queries a buyer types the week
 * before switching tools ("crm for builders in india vs excel").
 *
 * Each row is a claim we can defend: "them" describes what the category
 * genuinely does, "us" names the mechanism that replaces it. No trash talk —
 * a builder reading this wants a decision framework, not a fight.
 */

export type ComparisonRow = {
  /** The build-order question a buyer would ask. */
  question: string
  them: string
  us: string
}

export type Comparison = {
  slug: string
  competitor: string
  /** H1-adjacent positioning line. */
  verdict: string
  intro: string
  rows: ComparisonRow[]
}

export const COMPARISONS: Comparison[] = [
  {
    slug: "excel",
    competitor: "Excel + WhatsApp",
    verdict: "Keeps the unit inventory. Loses the audit trail.",
    intro:
      "Most Indian builders start with an Excel inventory and a WhatsApp group per project. It works until two people sell the same unit in different edits of the file. These are the points where the spreadsheet stops being a tool and starts being a risk.",
    rows: [
      {
        question: "Who changed unit A-1204's HOLD status, and when?",
        them: "Nobody knows. The last editor's change wins and the history is gone.",
        us: "Every stage change is logged as an activity with author, unit and cost sheet attached.",
      },
      {
        question: "What did the cost sheet quote before the discount?",
        them: "Overwritten in place. No history.",
        us: "Every cost sheet and stage change is an activity on the contact and deal timeline.",
      },
      {
        question: "Which milestone is overdue on the Singh booking?",
        them: "Found by scanning a collections sheet monthly.",
        us: "CLP milestones open automatically at booking; overdue ones surface on the morning Next Best Action list.",
      },
      {
        question: "Can broker A see broker B's allocations?",
        them: "Yes — the same file goes around on WhatsApp.",
        us: "Channel partners see only their allocated units; commissions live in a separate ledger.",
      },
      {
        question: "Did the site visit actually happen?",
        them: "A typed note in the sheet. Could be anywhere.",
        us: "GPS check-in required within 200m of the site, works offline, syncs later.",
      },
    ],
  },
  {
    slug: "generic-crm",
    competitor: "a generic CRM",
    verdict: "Models a deal as an amount and a stage. Real estate is a unit, a cost sheet, a schedule and a RERA number.",
    intro:
      "Horizontal CRMs are built around contacts, deals and tasks. A residential project sale needs an inventory hierarchy, construction-linked payments and RERA-compliant documents attached to the same record. Here is the gap, row by row.",
    rows: [
      {
        question: "Is the deal tied to a specific unit?",
        them: "Units get bolted on with a custom field; no tower/floor/unit stock.",
        us: "Project → Tower → Floor → Unit inventory is the native data model, importable from CSV.",
      },
      {
        question: "Does it generate demand letters with the RERA number?",
        them: "Templates by hand, every time; the registration number is typed in per letter.",
        us: "Demand notices, allotment letters and receipts are generated from shortcodes with the RERA number carried automatically.",
      },
      {
        question: "Can a payment plan follow construction milestones?",
        them: "Recurring invoices, yes. CLP-linked milestones with UPI reconciliation, no.",
        us: "Booking opens eight CLP milestones plus demand letter #1; UPI webhook reconciles collections.",
      },
      {
        question: "WhatsApp in Gujarati, Hindi and English?",
        them: "English-first inbox; regional templates are workarounds.",
        us: "Templates, buyer documents and public project sites render in the chosen language.",
      },
      {
        question: "Broker-scoped access and commissions?",
        them: "Permission per record at best; commission math lives in a spreadsheet.",
        us: "Role-scoped broker views, allocation filters and a commission ledger and referral queue in-workspace.",
      },
    ],
  },
  {
    slug: "sell-do",
    competitor: "Sell.Do",
    verdict: "Built for launch day at scale. Estate360 is built for the day after, every day.",
    intro:
      "Sell.Do is a developer CRM built around project launches, a large channel-partner network and launch-day unit booking. If you sell inventory in bursts at launch, that is its home ground. Estate360 is built for the daily loop between launches — enquiries, site visits, bookings and collections, every morning.",
    rows: [
      {
        question: "What does a five-person team pay?",
        them: "Quote-based, priced per active user with a minimum of five users. There is no published rate card to check before the demo.",
        us: "Published pricing from ₹1,499 per workspace per month — not per seat — starting with a 14-day trial on your own project data.",
      },
      {
        question: "What happens the morning after launch day?",
        them: "The launch machinery is the point; beyond it, the daily enquiry-to-collection loop is the surrounding CRM.",
        us: "Every morning opens with a ranked list of what to do next: overdue follow-ups, expiring holds and CLP milestones due.",
      },
      {
        question: "Can a broker see only their allocated units?",
        them: "Channel partners get a portal and app; how deep the scoping goes depends on plan and configuration.",
        us: "Brokers see only the units allocated to them, with commission calculated in a ledger inside the same workspace.",
      },
      {
        question: "Does a booking open a payment schedule?",
        them: "Post-sales and demand letters are covered on larger setups; confirm what your quote includes.",
        us: "Confirming a booking opens eight construction-linked milestones and the first demand letter, with a UPI link in the message.",
      },
      {
        question: "How fast is a small team live?",
        them: "A rollout measured in weeks, organised around the launch process and partner onboarding.",
        us: "The same afternoon for a single team: import inventory from CSV, add leads, start. A multi-project broker rollout takes about a week.",
      },
    ],
  },
  {
    slug: "zoho-crm",
    competitor: "Zoho CRM",
    verdict: "A strong general CRM. Real estate inside it is a configuration project.",
    intro:
      "Zoho CRM Standard lists around ₹800 per user per month billed annually, and the platform can be shaped into almost anything. For real estate, that shaping is the work: units, towers, cost sheets and construction-linked payments are custom modules you design, permission and maintain.",
    rows: [
      {
        question: "Is a unit a native object?",
        them: "No. Tower, floor and unit stock are custom modules built on generic records.",
        us: "Project, tower, floor and unit is the native model, hold rules and live availability included.",
      },
      {
        question: "What does a booking become?",
        them: "A deal moves through stages; a payment schedule and demand letter are workflow you assemble yourself.",
        us: "Booking confirmation opens eight CLP milestones plus demand letter one, RERA number carried automatically.",
      },
      {
        question: "What does a small team pay?",
        them: "Standard lists around ₹800 per user per month on annual billing, before add-ons and admin time.",
        us: "₹1,499 per workspace per month on Builder and ₹3,999 on Team for up to six staff — priced per workspace, not per seat.",
      },
      {
        question: "WhatsApp in Gujarati and Hindi?",
        them: "WhatsApp connects through Zoho's own channels and third parties; regional-language templates are your own work.",
        us: "A two-way inbox with templates, buyer documents and public project sites in English, Gujarati and Hindi.",
      },
      {
        question: "Who maintains the setup?",
        them: "Your admin. Blueprints, custom modules and permissions are yours to keep correct as the team changes.",
        us: "The real-estate objects ship built. Roles, broker scoping and documents are configuration, not construction.",
      },
    ],
  },
  {
    slug: "leadsquared",
    competitor: "LeadSquared",
    verdict: "A routing engine for calling floors. Developer sales is more than routing.",
    intro:
      "LeadSquared is a sales execution platform with a real-estate offering, strongest where the problem is capturing and distributing very large lead volumes to a calling floor. Developers usually probe it on what comes after the lead: units, holds, cost sheets, channel-partner payouts and collections.",
    rows: [
      {
        question: "What is the pricing shape?",
        them: "Listings show around ₹2,500 per user per month for the real-estate offering, quote-based in practice.",
        us: "Published workspace pricing from ₹1,499 per month, a 14-day trial, and no card required.",
      },
      {
        question: "Is a deal tied to a specific unit?",
        them: "Unit-level inventory and hold depth are a common demo probe; confirm how far the stock model goes before buying.",
        us: "Every deal ties to a specific tower and unit, with HOLD to KYC to booking and the cost sheet on the same record.",
      },
      {
        question: "Is there proof a site visit happened?",
        them: "Field activity tracking is a strength; a GPS check-in tied to a set radius is configuration to confirm.",
        us: "GPS check-in required within 200m of the site, offline capture that syncs later, the visit logged on the contact timeline.",
      },
      {
        question: "Where do broker commissions live?",
        them: "Partner payouts sit outside the lead-routing core and depend on the plan; confirm before rollout.",
        us: "Commission calculation and the referral ledger live in the workspace, and brokers see only their own allocations.",
      },
      {
        question: "What happens after the booking?",
        them: "Post-booking finance is not the centre of the product; ask what a demand schedule looks like in your setup.",
        us: "Eight CLP milestones open at booking, demand letters carry the RERA number, and UPI webhooks reconcile collections.",
      },
    ],
  },
]

export const COMPARISON_BY_SLUG: Record<string, Comparison> = Object.fromEntries(
  COMPARISONS.map((c) => [c.slug, c])
)
