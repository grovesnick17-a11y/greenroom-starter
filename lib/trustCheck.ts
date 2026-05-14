/**
 * Settlement Trust Check — deterministic risk analyzer.
 *
 * The job: surface things Mariana would otherwise discover at 2am with the
 * tour manager across the table, or the next morning when the agent emails
 * pushback. Reads the same data the settlement page already loads, plus a
 * small cross-show signal (the agent's prior disputed recoups).
 *
 * Rules are deliberately conservative — high-precision, lower-recall — so a
 * flag never fires on a clean deal. A noisy panel is worse than no panel
 * for a tired booker.
 *
 * DEFENSIVE: every input field is treated as possibly null / wrong-typed /
 * malformed. Per-rule errors are caught so one bad row never blanks the
 * whole panel. The whole function is wrapped so the page never crashes
 * even on degenerate data.
 */

import type { Deal, Expense, Settlement, Recoup, Agent } from "@/db/schema";

export type RiskSeverity = "high" | "medium" | "low";

export type Evidence = {
  label: string;
  source: string;
  value?: string;
};

export type RiskFlag = {
  id: string;
  title: string;
  severity: RiskSeverity;
  explanation: string;
  evidence: Evidence[];
  recommendedAction: string;
};

export type AgentRecoupHistorySample = {
  showDate: string;
  artistName: string;
  recoupCategory: Recoup["category"];
  recoupLabel: string;
  amount: number;
};

export interface TrustCheckInput {
  deal: Deal | null | undefined;
  expenses: Expense[] | null | undefined;
  settlement: Settlement | null | undefined;
  recoups: Recoup[] | null | undefined;
  agent: Agent | null | undefined;
  /** Recoups disputed on OTHER shows by the same agent's roster. */
  agentRecoupHistory?: AgentRecoupHistorySample[] | null;
}

// ---------- safe primitives ----------

function safeString(x: unknown): string {
  if (typeof x === "string") return x;
  if (x == null) return "";
  try {
    return String(x);
  } catch {
    return "";
  }
}

function safeNumber(x: unknown): number {
  if (typeof x === "number" && Number.isFinite(x)) return x;
  if (typeof x === "string") {
    const n = parseFloat(x);
    return Number.isFinite(n) ? n : 0;
  }
  return 0;
}

function safeArray<T>(x: unknown): T[] {
  return Array.isArray(x) ? (x as T[]) : [];
}

function safeParseJSON(s: unknown): unknown {
  if (typeof s !== "string" || s.length === 0) return null;
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}

// ---------- patterns ----------

const POSITIVE_SIGNOFF_PATTERNS: RegExp[] = [
  /^\s*(👍|✅|ok\.?|yep\.?|sure)\s*$/i,
  /\bsign(?:ed)?\s+off\b/i,
  /looks (good|right|fine)/i,
  /\bgood night\b/i,
  /\bwire (monday|tuesday|wednesday|thursday|friday)?\s*$/i,
  /\bok wire\b/i,
  /thumbs[- ]?up/i,
  /all good/i,
];

const RESOLVED_LANGUAGE_PATTERNS: RegExp[] = [
  /resolved/i,
  /additional \$[\d,]+/i,
  /concession/i,
  /final agreed/i,
  /going forward/i,
  /authorized.*(wire|payment|additional)/i,
  /made it right/i,
];

const RECOUP_CLARIFIER_PATTERNS: RegExp[] = [
  /inside\s+(the\s+)?(expense\s+)?cap/i,
  /outside\s+(the\s+)?(expense\s+)?cap/i,
  /in addition to\s+(the\s+)?(expense\s+)?cap/i,
  /separate from\s+(the\s+)?(expense\s+)?cap/i,
  /(included|excluded)\s+(in|from)\s+(the\s+)?(expense\s+)?cap/i,
  /within\s+(the\s+)?(expense\s+)?cap/i,
  /counts toward\s+(the\s+)?(expense\s+)?cap/i,
];

const BONUS_PROSE_KEYWORDS = /walkout|ratchet|escalator|sellout|bonus/i;

// ---------- normalized internal shape ----------

interface NormalizedInput {
  deal: Deal | null;
  prose: string;
  expenses: Expense[];
  settlement: Settlement | null;
  signoffText: string;
  notes: string;
  recoups: Recoup[];
  agent: Agent | null;
  agentName: string;
  history: AgentRecoupHistorySample[];
}

function normalize(input: TrustCheckInput | null | undefined): NormalizedInput {
  const safeRecoups = safeArray<unknown>(input?.recoups)
    .filter((r): r is Recoup => !!r && typeof r === "object")
    .map((r) => ({
      id: safeString((r as Recoup).id),
      category: ((r as Recoup).category ?? "other") as Recoup["category"],
      label: safeString((r as Recoup).label),
      amount: safeNumber((r as Recoup).amount),
      status: ((r as Recoup).status ?? "agreed") as Recoup["status"],
    }));

  const safeExpenses = safeArray<unknown>(input?.expenses)
    .filter((e): e is Expense => !!e && typeof e === "object")
    .map((e) => ({
      ...(e as Expense),
      amount: safeNumber((e as Expense).amount),
    }));

  const safeHistory = safeArray<unknown>(input?.agentRecoupHistory)
    .filter((h): h is AgentRecoupHistorySample => !!h && typeof h === "object")
    .map((h) => {
      const s = h as Partial<AgentRecoupHistorySample>;
      return {
        showDate: safeString(s.showDate),
        artistName: safeString(s.artistName) || "Unknown",
        recoupCategory: (s.recoupCategory ?? "other") as Recoup["category"],
        recoupLabel: safeString(s.recoupLabel),
        amount: safeNumber(s.amount),
      };
    });

  return {
    deal: input?.deal ?? null,
    prose: safeString(input?.deal?.dealNotesFreetext),
    expenses: safeExpenses,
    settlement: input?.settlement ?? null,
    signoffText: safeString(input?.settlement?.signoffText),
    notes: safeString(input?.settlement?.notes),
    recoups: safeRecoups,
    agent: input?.agent ?? null,
    agentName: safeString(input?.agent?.name),
    history: safeHistory,
  };
}

// ---------- analyzer ----------

type Rule = (n: NormalizedInput, flags: RiskFlag[]) => void;

const RULES: Rule[] = [
  flagSignoffMismatch,
  flagStaleDisputeStatus,
  flagOrphanedDisputedRecoups,
  flagAmbiguousMarketingRecoup,
  flagAgentRecoupPattern,
  flagHospitalityOverCap,
  flagExpenseCapExceeded,
  flagProseOnlyBonus,
];

export function analyzeTrust(
  input: TrustCheckInput | null | undefined,
): RiskFlag[] {
  const flags: RiskFlag[] = [];
  try {
    const n = normalize(input);
    if (!n.deal) return [];
    for (const rule of RULES) {
      try {
        rule(n, flags);
      } catch {
        // One rule failing must not blank the whole panel.
      }
    }
    return flags.sort(bySeverity);
  } catch {
    return [];
  }
}

function bySeverity(a: RiskFlag, b: RiskFlag): number {
  const order: Record<RiskSeverity, number> = { high: 0, medium: 1, low: 2 };
  return order[a.severity] - order[b.severity];
}

// ---------- individual rules ----------

function flagSignoffMismatch(n: NormalizedInput, flags: RiskFlag[]) {
  const s = n.settlement;
  if (!s) return;
  const inDispute = s.status === "disputed" || s.status === "revised";
  if (!inDispute) return;
  if (!n.signoffText) return;
  if (!POSITIVE_SIGNOFF_PATTERNS.some((p) => p.test(n.signoffText))) return;

  flags.push({
    id: "status_signoff_mismatch",
    title: "Signed off in the room, disputed by email",
    severity: "high",
    explanation:
      "The tour manager signed off positively at the table, but the settlement is now in dispute. The pushback didn't come from the room — it came from the agent after they read the statement.",
    evidence: [
      {
        label: "Sign-off (in the room)",
        source: "settlements.signoff_text",
        value: `“${n.signoffText}”`,
      },
      {
        label: "Current status",
        source: "settlements.status",
        value: safeString(s.status),
      },
    ],
    recommendedAction:
      "Reply to the agent's email with the TM's sign-off text and the specific line item under dispute. If the math is right, push back with the receipts; if it's a deal-term read, loop in Marcus.",
  });
}

function flagStaleDisputeStatus(n: NormalizedInput, flags: RiskFlag[]) {
  const s = n.settlement;
  if (!s) return;
  if (s.status !== "disputed") return;
  if (!n.notes) return;
  if (!RESOLVED_LANGUAGE_PATTERNS.some((p) => p.test(n.notes))) return;

  const excerpt =
    n.notes.length > 200 ? n.notes.slice(0, 200) + "…" : n.notes;

  flags.push({
    id: "stale_dispute_status",
    title: "Dispute resolved in notes, status not updated",
    severity: "medium",
    explanation:
      "The settlement is still marked Disputed but the notes describe a resolution. The state machine hasn't been moved forward — meaning every report, every dashboard, every future show with this artist still shows an open dispute.",
    evidence: [
      {
        label: "Status",
        source: "settlements.status",
        value: safeString(s.status),
      },
      {
        label: "Notes excerpt",
        source: "settlements.notes",
        value: excerpt,
      },
    ],
    recommendedAction:
      "Move the settlement to Revised → Finalized and log the agreed amount. If a revision still owes the artist money, kick off the revised statement now.",
  });
}

function flagOrphanedDisputedRecoups(n: NormalizedInput, flags: RiskFlag[]) {
  const s = n.settlement;
  if (!s) return;
  const settled = ["paid", "finalized", "signed"].includes(safeString(s.status));
  if (!settled) return;
  const disputed = n.recoups.filter((r) => r.status === "disputed");
  if (disputed.length === 0) return;

  flags.push({
    id: "orphaned_disputed_recoups",
    title: "Settlement is closed but recoup line items still say disputed",
    severity: "medium",
    explanation:
      "The overall settlement moved to a closed status but specific recoups are still flagged disputed. Either the line item resolution was forgotten, or money moved without these being agreed.",
    evidence: [
      {
        label: "Settlement status",
        source: "settlements.status",
        value: safeString(s.status),
      },
      ...disputed.slice(0, 3).map((r) => ({
        label: "Disputed line",
        source: "settlements.recoups_json",
        value: `${r.label || "(no label)"} · $${r.amount}`,
      })),
    ],
    recommendedAction:
      "Update each line to agreed or withdrawn. If anything is still in dispute, the settlement status should reflect that — not the other way around.",
  });
}

function flagAmbiguousMarketingRecoup(n: NormalizedInput, flags: RiskFlag[]) {
  const d = n.deal;
  if (!d) return;
  const proseMentionsMarketingRecoup = /marketing recoup/i.test(n.prose);
  const hasMarketingRecoupLine = n.recoups.some(
    (r) => r.category === "marketing",
  );
  const hasExpenseCap =
    d.expenseCap != null || /expenses?[^.]{0,30}cap/i.test(n.prose);
  const hasClarifier = RECOUP_CLARIFIER_PATTERNS.some((p) => p.test(n.prose));

  if (
    !(proseMentionsMarketingRecoup || hasMarketingRecoupLine) ||
    !hasExpenseCap ||
    hasClarifier
  ) {
    return;
  }

  const marketingRecoups = n.recoups.filter((r) => r.category === "marketing");

  flags.push({
    id: "ambiguous_marketing_recoup",
    title:
      "Marketing recoup language doesn't say whether it's inside or outside the expense cap",
    severity: "high",
    explanation:
      "The deal has both a marketing recoup and an expense cap, but the email doesn't make clear whether the recoup counts toward the cap. This is the exact ambiguity that drove the Coastal Spell dispute in March 2025 — $720 concession plus two days of email.",
    evidence: [
      {
        label: "Deal prose",
        source: "deals.deal_notes_freetext",
        value: n.prose,
      },
      ...(d.expenseCap != null
        ? [
            {
              label: "Expense cap (structured)",
              source: "deals.expense_cap",
              value: `$${safeNumber(d.expenseCap)}`,
            },
          ]
        : []),
      ...marketingRecoups.map((r) => ({
        label: "Marketing recoup",
        source: "settlements.recoups_json",
        value: `${r.label || "(no label)"} · $${r.amount}`,
      })),
    ],
    recommendedAction:
      "Before sitting down with the TM, email the agent one sentence: “Confirming the $X marketing recoup is [inside / outside] the $Y expense cap.” Two minutes Wednesday saves the 2am argument.",
  });
}

function flagAgentRecoupPattern(n: NormalizedInput, flags: RiskFlag[]) {
  if (!n.agent || !n.agentName) return;
  if (n.history.length === 0 || n.recoups.length === 0) return;

  const byCategory = new Map<string, AgentRecoupHistorySample[]>();
  for (const h of n.history) {
    const list = byCategory.get(h.recoupCategory) ?? [];
    list.push(h);
    byCategory.set(h.recoupCategory, list);
  }

  const seen = new Set<string>();
  for (const recoup of n.recoups) {
    if (recoup.status === "withdrawn") continue;
    if (seen.has(recoup.category)) continue;
    const priors = byCategory.get(recoup.category) ?? [];
    if (priors.length < 2) continue;
    seen.add(recoup.category);

    const friendly = safeString(recoup.category).replace(/_/g, " ");
    flags.push({
      id: `agent_pattern_${recoup.category}`,
      title: `${n.agentName} has disputed ${friendly} recoups ${priors.length} times before`,
      severity: "medium",
      explanation: `${priors.length} prior ${friendly} recoup${priors.length === 1 ? "" : "s"} from ${n.agentName}'s roster have been disputed at this venue. This category is a recurring fight with this agent — they will likely push back again.`,
      evidence: priors.slice(0, 3).map((p) => ({
        label: `${p.showDate || "(unknown date)"} · ${p.artistName}`,
        source: "settlements.recoups_json (cross-show)",
        value: `$${p.amount} · ${p.recoupLabel || "(no label)"}`,
      })),
      recommendedAction: `Pre-confirm this ${friendly} recoup with ${n.agentName} in writing before settlement. If it's not defensible in two sentences, drop it before it costs a relationship.`,
    });
  }
}

function flagHospitalityOverCap(n: NormalizedInput, flags: RiskFlag[]) {
  const d = n.deal;
  if (!d) return;
  const hospExpenses = n.expenses.filter((e) => e.category === "hospitality");
  if (hospExpenses.length === 0) return;

  const passedThrough = hospExpenses
    .filter((e) => !e.absorbedByVenue)
    .reduce((s, e) => s + safeNumber(e.amount), 0);
  const absorbed = hospExpenses
    .filter((e) => e.absorbedByVenue)
    .reduce((s, e) => s + safeNumber(e.amount), 0);
  const total = passedThrough + absorbed;

  let cap = d.hospitalityCap != null ? safeNumber(d.hospitalityCap) : null;
  let capSource = "deals.hospitality_cap";
  if (cap == null) {
    const m = n.prose.match(/hospitality cap[^$]*\$([\d,]+)/i);
    if (m && m[1]) {
      const parsed = parseFloat(m[1].replace(/,/g, ""));
      if (Number.isFinite(parsed)) {
        cap = parsed;
        capSource = "deals.deal_notes_freetext (parsed)";
      }
    }
  }
  if (cap == null || total <= cap) return;

  const over = Math.round(total - cap);
  flags.push({
    id: "hospitality_over_cap",
    title: `Hospitality ran $${over} over the rider cap`,
    severity: over > 100 ? "medium" : "low",
    explanation:
      absorbed > 0
        ? `Actual hospitality was $${Math.round(total)} against a cap of $${cap}. $${Math.round(absorbed)} is already marked absorbed by the venue, so the TM may not see it on the statement — but they may have seen the bar tab.`
        : `Actual hospitality was $${Math.round(total)} against a cap of $${cap}. Nothing is currently absorbed — the overage will show up on the statement and the TM will flag it.`,
    evidence: [
      {
        label: "Hospitality cap",
        source: capSource,
        value: `$${cap}`,
      },
      {
        label: "Actual hospitality",
        source: "expenses (category=hospitality)",
        value: `$${Math.round(total)} (${hospExpenses.length} line${hospExpenses.length === 1 ? "" : "s"})`,
      },
      ...(absorbed > 0
        ? [
            {
              label: "Already absorbed",
              source: "expenses.absorbed_by_venue",
              value: `$${Math.round(absorbed)}`,
            },
          ]
        : []),
    ],
    recommendedAction:
      absorbed > 0
        ? "Walk the TM through the absorbed portion explicitly — don't let them find out from the next-day email."
        : "Decide before settlement whether you're absorbing this or passing it through. If passing through, have the receipts ready.",
  });
}

function flagExpenseCapExceeded(n: NormalizedInput, flags: RiskFlag[]) {
  const d = n.deal;
  if (!d || d.expenseCap == null) return;
  const cap = safeNumber(d.expenseCap);
  const passedThrough = n.expenses
    .filter((e) => !e.absorbedByVenue)
    .reduce((s, e) => s + safeNumber(e.amount), 0);
  if (passedThrough <= cap) return;
  const over = Math.round(passedThrough - cap);

  flags.push({
    id: "expense_cap_exceeded",
    title: `Pass-through expenses exceed the $${cap} cap by $${over}`,
    severity: "medium",
    explanation:
      "More expenses are loaded against this show than the deal allows. The TM will cap this at the deal value; the difference will be absorbed by the venue whether you flag it or not.",
    evidence: [
      {
        label: "Expense cap",
        source: "deals.expense_cap",
        value: `$${cap}`,
      },
      {
        label: "Pass-through expenses",
        source: "expenses (absorbed_by_venue=false)",
        value: `$${Math.round(passedThrough)}`,
      },
    ],
    recommendedAction:
      `Cap pass-through at $${cap} in the worksheet and explicitly mark the rest absorbed before sitting down with the TM.`,
  });
}

function flagProseOnlyBonus(n: NormalizedInput, flags: RiskFlag[]) {
  const d = n.deal;
  if (!d) return;
  if (!n.prose || !BONUS_PROSE_KEYWORDS.test(n.prose)) return;

  const structured = safeArray<unknown>(safeParseJSON(d.bonusesJson));
  if (structured.length > 0) return;

  flags.push({
    id: "prose_only_bonus",
    title: "Deal mentions a bonus the calculator can't see",
    severity: "medium",
    explanation:
      "The deal notes reference a bonus, walkout pot, sellout, or ratchet — but the structured bonus field is empty, so the in-app math won't include it. If you forget to add it manually, the TM will catch it.",
    evidence: [
      {
        label: "Deal prose excerpt",
        source: "deals.deal_notes_freetext",
        value: extractBonusContext(n.prose),
      },
      {
        label: "Structured bonuses",
        source: "deals.bonuses_json",
        value: "empty",
      },
    ],
    recommendedAction:
      "Calculate the bonus value in your spreadsheet and reference it as a separate line when you walk the TM through. Don't trust the in-app total alone.",
  });
}

function extractBonusContext(prose: string): string {
  if (!prose) return "";
  const sentences = prose.split(/(?<=[.!?])\s+/);
  const hit = sentences.find((s) => BONUS_PROSE_KEYWORDS.test(s));
  if (hit) return hit.trim();
  return prose.length > 180 ? prose.slice(0, 180) + "…" : prose;
}
