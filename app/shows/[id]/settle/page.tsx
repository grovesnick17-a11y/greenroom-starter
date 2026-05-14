import Link from "next/link";
import { notFound } from "next/navigation";
import {
  ArrowLeft,
  FileWarning,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronRight,
  AlertTriangle,
  Mail,
  Pencil,
  XCircle,
  Wallet,
  TrendingUp,
  ShieldCheck,
  ShieldAlert,
  Receipt,
  Database,
  FileText,
} from "lucide-react";
import { getShowById, getAgentRecoupHistory } from "@/lib/queries";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
  Field,
} from "@/components/ui/card";
import { StatusBadge, DealTypeBadge, PlainBadge } from "@/components/ui/badge";
import { calculateSettlement } from "@/lib/dealMath";
import { analyzeTrust, type RiskFlag } from "@/lib/trustCheck";
import {
  formatMoney,
  formatShowDateFull,
} from "@/lib/format";
import type { Deal, Expense, Settlement, Recoup, TicketSale } from "@/db/schema";
import { Logomark } from "@/components/brand/logo";

const RECOUP_LABELS: Record<Recoup["category"], string> = {
  marketing: "Marketing",
  hospitality_overage: "Hospitality overage",
  production_overage: "Production overage",
  prior_advance: "Prior advance",
  damages: "Damages",
  other: "Other",
};

export default async function SettlePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const data = await getShowById(id);
  if (!data) notFound();

  const { show, artist, deal, ticketSales, expenses, settlement, recoups } =
    data;

  if (!deal) {
    return (
      <div className="px-12 py-10 max-w-4xl">
        <BackLink showId={show.id} />
        <div className="text-[13px] text-ink-400">
          No deal entered for this show. Settlement can&apos;t run yet.
        </div>
      </div>
    );
  }

  const calc = calculateSettlement({
    deal,
    ticketSales,
    expenses,
    venueCapacity: data.venue?.capacity ?? undefined,
  });
  const grossSoFar = ticketSales.reduce((sum, t) => sum + t.gross, 0);
  const totalFees = ticketSales.reduce((sum, t) => sum + t.fees, 0);
  const totalExpenses = expenses
    .filter((e) => !e.absorbedByVenue)
    .reduce((sum, e) => sum + e.amount, 0);

  const disputedRecoups = recoups.filter((r) => r.status === "disputed");
  const isDisputed = settlement?.status === "disputed" || settlement?.status === "revised" || !!settlement?.disputedAt;
  const disputedRecoupValue = disputedRecoups.reduce((s, r) => s + r.amount, 0);

  let agentRecoupHistory: Awaited<
    ReturnType<typeof getAgentRecoupHistory>
  > = [];
  try {
    if (data.agent?.id) {
      agentRecoupHistory = await getAgentRecoupHistory(data.agent.id, show.id);
    }
  } catch {
    agentRecoupHistory = [];
  }

  let trustFlags: RiskFlag[] = [];
  let analyzerOk = true;
  try {
    trustFlags = analyzeTrust({
      deal,
      expenses,
      settlement: settlement ?? null,
      recoups,
      agent: data.agent ?? null,
      agentRecoupHistory,
    });
  } catch {
    trustFlags = [];
    analyzerOk = false;
  }

  return (
    <div className={`px-12 py-10 max-w-7xl ${isDisputed ? "bg-gradient-to-b from-rose-50/30 via-canvas to-canvas" : ""}`}>
      <BackLink showId={show.id} />

      <div className="mb-20">
        <div className="flex items-center gap-1.5 mb-4">
          <StatusBadge status={show.status} />
          <DealTypeBadge type={deal.dealType} />
          {settlement?.status === "disputed" && (
            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[10.5px] font-medium ring-1 ring-inset bg-rose-50 text-rose-800 ring-rose-200/80">
              <span className="relative flex h-1.5 w-1.5">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-400 opacity-75" />
                <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-rose-500" />
              </span>
              Disputed
            </span>
          )}
          {settlement?.status === "voided" && (
            <PlainBadge variant="default">Voided</PlainBadge>
          )}
        </div>
        <h1 className="font-display text-[48px] font-medium text-ink-900 leading-[1.05]" style={{ letterSpacing: "-0.02em", fontOpticalSizing: "auto" }}>
          Settlement · {artist?.name}
        </h1>
        <div className="text-[14px] text-ink-400 mt-3">
          {formatShowDateFull(show.date)}
        </div>
      </div>

      {/* Disputed callout */}
      {isDisputed && disputedRecoupValue > 0 && (
        <div className="mb-8 rounded-lg border border-rose-200/60 bg-rose-50/40 p-5 flex gap-3">
          <AlertTriangle className="h-4 w-4 text-rose-700 mt-0.5 shrink-0" />
          <div>
            <div className="text-[13px] font-semibold text-rose-800">
              {disputedRecoups.length} recoup{disputedRecoups.length === 1 ? "" : "s"} in dispute · {formatMoney(disputedRecoupValue)} contested
            </div>
            <p className="text-[12.5px] text-ink-600 mt-1 leading-relaxed">
              The artist team has flagged recoup line items. This settlement cannot be finalized until the dispute is resolved.
            </p>
          </div>
        </div>
      )}

      {settlement && (
        <LifecycleBar settlement={settlement} disputedRecoups={disputedRecoups.length} />
      )}

      <div className="space-y-6 mt-6">
        <TrustCheckPanel flags={trustFlags} analyzerOk={analyzerOk} />

        {!calc.supported ? (
          <UnsupportedDeal
            dealType={calc.dealType}
            deal={deal}
            existingSettlement={settlement}
            grossSoFar={grossSoFar}
            totalFees={totalFees}
            totalExpenses={totalExpenses}
            ticketCount={ticketSales.reduce((s, t) => s + (t.qty ?? 0), 0)}
            expenseRowCount={expenses.length}
          />
        ) : (
          <SupportedSettlement calc={calc} existingSettlement={settlement} />
        )}

        <ShowYourWork
          deal={deal}
          ticketSales={ticketSales}
          expenses={expenses}
          recoups={recoups}
          calcSupported={calc.supported}
        />

        {recoups.length > 0 && <RecoupsSection recoups={recoups} />}

        {settlement && (settlement.signoffText || settlement.notes) && (
          <SignoffSection settlement={settlement} />
        )}
      </div>

      <div className="mt-16 pt-10 border-t border-ink-200/60">
        <div className="flex gap-4 items-start max-w-3xl">
          <Logomark size={40} className="shrink-0" />
          <div>
            <h2 className="font-display text-[20px] font-medium text-ink-900 mb-2" style={{ letterSpacing: "-0.02em" }}>
              You&apos;re looking at the seam this case study is about.
            </h2>
            <p className="text-[13px] text-ink-500 leading-relaxed">
              Greenroom&apos;s in-app settlement tool was built early in the
              company&apos;s history, when most deals were flat guarantees.
              About 18% of customers actively use it; the other 82% — including
              most of the larger venues — default to spreadsheets. The CEO has
              flagged this as the company&apos;s biggest craft gap.{" "}
              <Link
                href="/context"
                className="text-brand-700 font-medium hover:text-brand-800 hover:underline inline-flex items-center gap-0.5"
              >
                Where to start <ArrowRight className="h-3 w-3" />
              </Link>
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

function BackLink({ showId }: { showId: string }) {
  return (
    <Link
      href={`/shows/${showId}`}
      className="inline-flex items-center gap-1 text-[12px] text-ink-400 hover:text-ink-900 mb-8 transition-colors"
    >
      <ArrowLeft className="h-3.5 w-3.5" /> Back to show
    </Link>
  );
}

type Stage = {
  key: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  timestamp?: Date | null;
};

function LifecycleBar({
  settlement,
  disputedRecoups,
}: {
  settlement: Settlement;
  disputedRecoups: number;
}) {
  if (settlement.status === "voided") {
    return (
      <div className="rounded-lg border border-ink-200/80 bg-white px-5 py-4 flex items-center gap-3">
        <XCircle className="h-4 w-4 text-ink-400" />
        <div>
          <div className="text-[13px] font-medium text-ink-900">
            Settlement voided
          </div>
          <div className="text-[11.5px] text-ink-400 mt-0.5">
            The show was cancelled or the settlement was scrapped.
          </div>
        </div>
      </div>
    );
  }

  const stages: Stage[] = [
    {
      key: "draft",
      label: "Drafted",
      icon: Pencil,
      timestamp: settlement.draftedAt,
    },
    {
      key: "submitted",
      label: "Submitted",
      icon: Mail,
      timestamp: settlement.submittedAt,
    },
    {
      key: "review",
      label: "Reviewed",
      icon: TrendingUp,
      timestamp: settlement.reviewStartedAt,
    },
    {
      key: "signed",
      label: settlement.disputedAt ? "Finalized" : "Signed",
      icon: Check,
      timestamp: settlement.finalizedAt ?? settlement.signedAt,
    },
    {
      key: "paid",
      label: "Paid",
      icon: Wallet,
      timestamp: settlement.paidAt,
    },
  ];

  const currentIndex = (() => {
    switch (settlement.status) {
      case "draft":
        return 0;
      case "submitted":
        return 1;
      case "in_review":
        return 2;
      case "disputed":
      case "signed":
      case "revised":
      case "finalized":
        return 3;
      case "paid":
        return 4;
      default:
        return 0;
    }
  })();

  const isDisputed =
    settlement.status === "disputed" ||
    settlement.status === "revised" ||
    !!settlement.disputedAt;

  return (
    <Card>
      <CardContent className="py-5">
        <div className="flex items-center justify-between mb-4">
          <div className="eyebrow text-[10px] text-ink-400">
            Settlement lifecycle
          </div>
          {isDisputed && (
            <div className="flex items-center gap-1.5 text-[11px] font-medium text-rose-700">
              <AlertTriangle className="h-3 w-3" />
              {settlement.status === "disputed"
                ? "In dispute"
                : settlement.status === "revised"
                  ? "Revision sent"
                  : "Resolved after dispute"}
              {disputedRecoups > 0 && (
                <span className="text-rose-600">
                  · {disputedRecoups} disputed recoup
                  {disputedRecoups === 1 ? "" : "s"}
                </span>
              )}
            </div>
          )}
        </div>

        <div className="grid grid-cols-5 gap-1 relative">
          <div className="absolute top-3.5 left-[10%] right-[10%] h-px bg-ink-200/60" />

          {stages.map((stage, i) => {
            const isComplete = i < currentIndex;
            const isCurrent = i === currentIndex;
            const isFuture = i > currentIndex;
            const Icon = stage.icon;

            const stageDot = (() => {
              if (isComplete) {
                return "bg-brand-700 ring-brand-700 text-white";
              }
              if (isCurrent) {
                return isDisputed
                  ? "bg-rose-50 ring-rose-500 text-rose-700"
                  : "bg-brand-50 ring-brand-700 text-brand-700";
              }
              return "bg-white ring-ink-200/80 text-ink-300";
            })();

            return (
              <div
                key={stage.key}
                className="flex flex-col items-center text-center"
              >
                <div
                  className={`relative z-10 w-7 h-7 rounded-full ring-2 flex items-center justify-center ${stageDot}`}
                >
                  <Icon className="h-3.5 w-3.5" />
                </div>
                <div
                  className={`mt-2.5 text-[11px] font-medium leading-tight ${
                    isFuture ? "text-ink-300" : "text-ink-900"
                  }`}
                >
                  {stage.label}
                </div>
                <div className="text-[10px] text-ink-400 mt-0.5 font-mono tabular leading-tight min-h-[12px]">
                  {stage.timestamp
                    ? new Date(stage.timestamp).toLocaleDateString("en-US", {
                        month: "short",
                        day: "numeric",
                      })
                    : ""}
                </div>
              </div>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}

function UnsupportedDeal({
  dealType,
  deal,
  existingSettlement,
  grossSoFar,
  totalFees,
  totalExpenses,
  ticketCount,
  expenseRowCount,
}: {
  dealType: string;
  deal: NonNullable<Awaited<ReturnType<typeof getShowById>>>["deal"];
  existingSettlement: NonNullable<
    Awaited<ReturnType<typeof getShowById>>
  >["settlement"];
  grossSoFar: number;
  totalFees: number;
  totalExpenses: number;
  ticketCount: number;
  expenseRowCount: number;
}) {
  const friendly: Record<string, string> = {
    flat: "flat guarantee",
    percentage_of_gross: "percentage of gross",
    percentage_of_net: "percentage of net",
    vs: "vs deal",
    door: "door deal",
  };

  return (
    <>
      <Card accent="amber">
        <CardContent className="py-12 text-center">
          <div className="inline-flex h-12 w-12 items-center justify-center rounded-full bg-amber-50 ring-1 ring-amber-200/80 mb-5">
            <FileWarning className="h-5 w-5 text-amber-700" />
          </div>
          <h2 className="font-display text-[22px] font-medium text-ink-900 mb-2" style={{ letterSpacing: "-0.02em" }}>
            The in-app tool can&apos;t settle a {friendly[dealType] ?? dealType} yet.
          </h2>
          <p className="text-[13px] text-ink-500 max-w-md mx-auto leading-relaxed">
            Mariana would do this on a Google Sheet at 2am tonight. The inputs
            are below — but the math doesn&apos;t happen here.
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div>
            <CardTitle>What the system has</CardTitle>
            <CardDescription>
              The inputs Mariana would pull together to settle this show.
              They&apos;re here — but disconnected from the deal terms.
            </CardDescription>
          </div>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-5">
            <Field
              label="Gross box office"
              mono
              value={formatMoney(grossSoFar)}
            />
            <Field label="Fees" mono value={formatMoney(totalFees)} />
            <Field
              label="Net box office"
              mono
              value={formatMoney(grossSoFar - totalFees)}
            />
          </div>

          <div className="mt-6 grid grid-cols-1 sm:grid-cols-3 gap-5">
            <Field label="Tickets sold" mono value={String(ticketCount)} />
            <Field
              label="Expenses (line items)"
              mono
              value={String(expenseRowCount)}
            />
            <Field
              label="Expenses (passed through)"
              mono
              value={formatMoney(totalExpenses)}
            />
          </div>

          {deal?.dealNotesFreetext && (
            <div className="mt-6">
              <div className="eyebrow text-[10px] text-ink-500 mb-2">
                Deal notes (free text — what Mariana actually trusts)
              </div>
              <div className="text-[12.5px] text-ink-800 bg-canvas-soft rounded-lg p-4 ring-1 ring-ink-200/60 leading-relaxed">
                {deal.dealNotesFreetext}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {existingSettlement?.totalToArtist != null && (
        <Card
          accent={existingSettlement.status === "disputed" ? "rose" : "brand"}
        >
          <CardHeader>
            <div>
              <CardTitle>Actually settled (off-platform)</CardTitle>
              <CardDescription>
                Mariana ran this in a spreadsheet. Here&apos;s the result that
                was logged back into Greenroom afterward.
              </CardDescription>
            </div>
            {existingSettlement.status === "disputed" ? (
              <PlainBadge variant="rose">Disputed</PlainBadge>
            ) : (
              <PlainBadge variant="brand">Signed</PlainBadge>
            )}
          </CardHeader>
          <CardContent>
            <div className="flex items-baseline justify-between py-2">
              <span className="text-[13px] text-ink-600">Total to artist</span>
              <span className="text-[32px] font-mono tabular font-semibold text-ink-900" style={{ letterSpacing: "-0.02em" }}>
                {formatMoney(existingSettlement.totalToArtist)}
              </span>
            </div>
          </CardContent>
        </Card>
      )}
    </>
  );
}

function SupportedSettlement({
  calc,
  existingSettlement,
}: {
  calc: Extract<
    ReturnType<typeof calculateSettlement>,
    { supported: true }
  >;
  existingSettlement: NonNullable<
    Awaited<ReturnType<typeof getShowById>>
  >["settlement"];
}) {
  return (
    <>
      {/* Hero number */}
      <div className="text-center py-10 mb-2">
        <div className="eyebrow text-[10px] text-ink-400 mb-3">Total to artist</div>
        <div
          className="text-[72px] font-mono tabular font-bold text-ink-900 leading-none"
          style={{ letterSpacing: "-0.03em" }}
        >
          {formatMoney(calc.totalToArtist)}
        </div>
        {existingSettlement && (
          <div className="mt-3">
            {existingSettlement.status === "paid" ? (
              <PlainBadge variant="brand">Paid</PlainBadge>
            ) : existingSettlement.status === "signed" ||
              existingSettlement.status === "finalized" ? (
              <PlainBadge variant="brand">Signed</PlainBadge>
            ) : existingSettlement.status === "disputed" ? (
              <PlainBadge variant="rose">Disputed</PlainBadge>
            ) : null}
          </div>
        )}
        {existingSettlement?.totalToArtist != null &&
          existingSettlement.totalToArtist !== calc.totalToArtist && (
          <div className="text-[12px] text-ink-400 mt-2">
            Originally settled at{" "}
            <span className="font-mono tabular text-ink-600">
              {formatMoney(existingSettlement.totalToArtist)}
            </span>
          </div>
        )}
      </div>

      {/* Worksheet breakdown */}
      <Card accent="brand">
        <CardHeader>
          <div>
            <CardTitle>Settlement worksheet</CardTitle>
            <CardDescription className="font-mono">
              {calc.finalFormula}
            </CardDescription>
          </div>
        </CardHeader>
        <CardContent className="divide-y divide-ink-100/80">
          <Row
            label="Gross box office"
            value={formatMoney(calc.grossBoxOffice)}
          />
          <Row label="Net box office" value={formatMoney(calc.netBoxOffice)} />
          <Row
            label="Total expenses (passed through)"
            value={formatMoney(calc.totalExpenses)}
          />
          <div className="pt-3" />
          {calc.steps.map((step, i) => (
            <Row
              key={i}
              label={step.label}
              value={formatMoney(step.value)}
              note={step.note}
            />
          ))}
          <div className="pt-3" />
          <div className="flex items-baseline justify-between py-3 font-semibold">
            <span className="text-[13px] text-ink-900">Total to artist</span>
            <span className="text-[18px] font-mono tabular text-ink-900">
              {formatMoney(calc.totalToArtist)}
            </span>
          </div>
        </CardContent>
      </Card>

      {calc.bonusesNotTriggered.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Bonuses not triggered</CardTitle>
            <CardDescription>
              Structured bonuses on this deal that didn&apos;t hit. Shown for
              transparency — useful when the agent asks &quot;what about that
              gross threshold bonus?&quot;
            </CardDescription>
          </CardHeader>
          <CardContent className="divide-y divide-ink-100/80">
            {calc.bonusesNotTriggered.map((b, i) => (
              <div
                key={i}
                className="py-3 flex items-baseline justify-between gap-4"
              >
                <div className="min-w-0">
                  <div className="text-[13px] text-ink-600">{b.label}</div>
                  <div className="text-[11.5px] text-ink-400 mt-0.5">
                    {b.reason}
                  </div>
                </div>
                <div className="text-[12.5px] text-ink-300 font-mono tabular line-through">
                  {formatMoney(b.amount)}
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </>
  );
}

function RecoupsSection({ recoups }: { recoups: Recoup[] }) {
  const total = recoups.reduce((s, r) => s + r.amount, 0);
  const disputedTotal = recoups
    .filter((r) => r.status === "disputed")
    .reduce((s, r) => s + r.amount, 0);
  const hasDisputed = disputedTotal > 0;

  return (
    <Card accent={hasDisputed ? "rose" : undefined}>
      <CardHeader>
        <div>
          <CardTitle>Recoups</CardTitle>
          <CardDescription>
            Venue costs taken off the top before artist payment. Often the
            disputed line items in a settlement.
          </CardDescription>
        </div>
        <PlainBadge variant={hasDisputed ? "rose" : "default"}>
          {formatMoney(total)} total
        </PlainBadge>
      </CardHeader>
      <CardContent className="divide-y divide-ink-100/80">
        {recoups.map((r) => (
          <div
            key={r.id}
            className="py-3.5 grid grid-cols-[1fr_auto_auto] items-center gap-3"
          >
            <div className="min-w-0">
              <div className="text-[13px] text-ink-900 leading-tight">
                {r.label}
              </div>
              <div className="text-[11.5px] text-ink-400 mt-0.5">
                {RECOUP_LABELS[r.category]}
              </div>
            </div>
            <div>
              {r.status === "disputed" ? (
                <PlainBadge variant="rose">Disputed</PlainBadge>
              ) : r.status === "withdrawn" ? (
                <PlainBadge variant="default">Withdrawn</PlainBadge>
              ) : (
                <PlainBadge variant="brand">Agreed</PlainBadge>
              )}
            </div>
            <div className="text-[13.5px] font-mono tabular text-ink-900 text-right min-w-[80px]">
              {formatMoney(r.amount)}
            </div>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

function SignoffSection({ settlement }: { settlement: Settlement }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Sign-off & notes</CardTitle>
      </CardHeader>
      <CardContent className="space-y-5">
        {settlement.signoffText && (
          <div>
            <div className="eyebrow text-[10px] text-ink-500 mb-2">
              From the artist team
            </div>
            <div className="text-[13px] text-ink-800 bg-canvas-soft rounded-lg p-4 ring-1 ring-ink-200/60 leading-relaxed">
              &ldquo;{settlement.signoffText}&rdquo;
            </div>
          </div>
        )}
        {settlement.notes && (
          <div>
            <div className="eyebrow text-[10px] text-ink-500 mb-2">
              Mariana&apos;s settlement notes
            </div>
            <div className="text-[12.5px] text-ink-800 bg-canvas-soft rounded-lg p-4 ring-1 ring-ink-200/60 leading-relaxed">
              {settlement.notes}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function Row({
  label,
  value,
  note,
}: {
  label: string;
  value: string;
  note?: string;
}) {
  return (
    <div className="flex items-baseline justify-between py-2.5">
      <div>
        <div className="text-[13px] text-ink-600">{label}</div>
        {note && (
          <div className="text-[11.5px] text-ink-400 mt-0.5 max-w-md leading-snug">
            {note}
          </div>
        )}
      </div>
      <div className="text-[13.5px] text-ink-900 font-mono tabular">
        {value}
      </div>
    </div>
  );
}

// ---------------- Settlement Trust Check ----------------

// Severity → visual treatment. Color is signal, never decoration.
// "bar" is the 4px left-edge stripe on each FlagRow; "chip" is the small label.
const SEVERITY_STYLE: Record<
  RiskFlag["severity"],
  {
    bar: string;
    chip: string;
    chipLabel: string;
    cardAccent: "rose" | "amber" | "sky";
  }
> = {
  high: {
    bar: "bg-rose-700",
    chip: "bg-rose-50 text-rose-800 ring-rose-200/80",
    chipLabel: "High",
    cardAccent: "rose",
  },
  medium: {
    bar: "bg-amber-700",
    chip: "bg-amber-50 text-amber-800 ring-amber-200/80",
    chipLabel: "Medium",
    cardAccent: "amber",
  },
  low: {
    bar: "bg-sky-700",
    chip: "bg-sky-50 text-sky-800 ring-sky-200/80",
    chipLabel: "Low",
    cardAccent: "sky",
  },
};

// One-glance header treatments. The bold statement is what the eye lands on.
type HeaderTone = "rose" | "amber" | "sky" | "brand";
const HEADER_TONES: Record<
  HeaderTone,
  { bg: string; border: string; heading: string; sub: string }
> = {
  rose: {
    bg: "bg-rose-50",
    border: "border-rose-200/80",
    heading: "text-rose-900",
    sub: "text-rose-800/80",
  },
  amber: {
    bg: "bg-amber-50",
    border: "border-amber-200/80",
    heading: "text-amber-900",
    sub: "text-amber-800/80",
  },
  sky: {
    bg: "bg-sky-50",
    border: "border-sky-200/80",
    heading: "text-sky-900",
    sub: "text-sky-800/80",
  },
  brand: {
    bg: "bg-brand-50",
    border: "border-brand-200/80",
    heading: "text-brand-900",
    sub: "text-brand-800/80",
  },
};

const REVIEW_SUBHEAD =
  "Checks this settlement for ambiguity, unresolved dispute signals, and missing proof before it is sent out.";

function TrustCheckPanel({
  flags,
  analyzerOk,
}: {
  flags: RiskFlag[];
  analyzerOk: boolean;
}) {
  if (!analyzerOk) {
    return (
      <Card>
        <PanelHeaderTint
          tone="amber"
          icon={<ShieldAlert className="h-5 w-5" />}
          heading="Settlement Review unavailable"
          sub="The review couldn't run against this settlement. The numbers and statuses on the page are unaffected — run through it manually before sending."
        />
      </Card>
    );
  }

  const counts = flags.reduce<Record<string, number>>((acc, f) => {
    acc[f.severity] = (acc[f.severity] ?? 0) + 1;
    return acc;
  }, {});

  if (flags.length === 0) {
    return <CleanEmptyState />;
  }

  const tone: HeaderTone = counts.high
    ? "rose"
    : counts.medium
      ? "amber"
      : "sky";

  const headline = counts.high
    ? "Needs review before sign-off"
    : counts.medium
      ? "Worth a look before sign-off"
      : "Minor items to check";

  return (
    <Card accent={SEVERITY_STYLE[flags[0].severity].cardAccent}>
      <PanelHeaderTint
        tone={tone}
        icon={<ShieldAlert className="h-5 w-5" />}
        heading={headline}
        sub={REVIEW_SUBHEAD}
        counts={counts}
      />
      <CardContent className="px-0 py-0 divide-y divide-ink-100/60">
        {flags.map((flag) => (
          <FlagRow key={flag.id} flag={flag} />
        ))}
      </CardContent>
    </Card>
  );
}

function PanelHeaderTint({
  tone,
  icon,
  heading,
  sub,
  counts,
}: {
  tone: HeaderTone;
  icon: React.ReactNode;
  heading: string;
  sub: string;
  counts?: Record<string, number>;
}) {
  const t = HEADER_TONES[tone];
  return (
    <div className={`px-6 py-5 border-b ${t.bg} ${t.border}`}>
      <div className="flex items-start justify-between gap-4">
        <div className="flex items-start gap-3 min-w-0">
          <span className={`${t.heading} shrink-0 mt-0.5`}>{icon}</span>
          <div className="min-w-0">
            <h2
              className={`font-display text-[24px] font-semibold leading-tight ${t.heading}`}
              style={{ letterSpacing: "-0.02em" }}
            >
              {heading}
            </h2>
            <p
              className={`text-[12.5px] mt-1.5 leading-relaxed ${t.sub} max-w-2xl`}
            >
              {sub}
            </p>
          </div>
        </div>
        {counts && (
          <div className="flex items-center gap-1 shrink-0 mt-1">
            {counts.high ? (
              <SeverityCount n={counts.high} label="high" tone="rose" />
            ) : null}
            {counts.medium ? (
              <SeverityCount n={counts.medium} label="medium" tone="amber" />
            ) : null}
            {counts.low ? (
              <SeverityCount n={counts.low} label="low" tone="sky" />
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}

function SeverityCount({
  n,
  label,
  tone,
}: {
  n: number;
  label: string;
  tone: "rose" | "amber" | "sky";
}) {
  const dot =
    tone === "rose"
      ? "bg-rose-700"
      : tone === "amber"
        ? "bg-amber-700"
        : "bg-sky-700";
  return (
    <span className="inline-flex items-center gap-1.5 px-2 py-1 rounded text-[10.5px] font-medium text-ink-700 bg-white/70">
      <span className={`w-1.5 h-1.5 rounded-full ${dot}`} aria-hidden />
      {n} {label}
    </span>
  );
}

function CleanEmptyState() {
  return (
    <Card>
      <CardContent className="py-12 px-6 text-center">
        <div className="inline-flex h-14 w-14 items-center justify-center rounded-full bg-brand-50 ring-1 ring-brand-200/80 mb-5">
          <CheckCircle2 className="h-7 w-7 text-brand-700" />
        </div>
        <h2
          className="font-display text-[26px] font-semibold text-ink-900 leading-tight"
          style={{ letterSpacing: "-0.02em" }}
        >
          Looks clean.
        </h2>
        <p className="text-[13.5px] text-ink-600 mt-3 max-w-md mx-auto leading-relaxed">
          No ambiguity or unresolved dispute signals detected. Walk in
          confident.
        </p>
        <p className="text-[11.5px] text-ink-400 italic mt-6 max-w-md mx-auto leading-relaxed">
          Settlement Review does not guarantee correctness. It surfaces
          patterns from past disputes.
        </p>
      </CardContent>
    </Card>
  );
}

function FlagRow({ flag }: { flag: RiskFlag }) {
  const style = SEVERITY_STYLE[flag.severity];
  const evidenceCount = flag.evidence.length;

  return (
    <div className="relative pl-6 pr-6 py-6">
      <span
        className={`absolute left-0 top-0 bottom-0 w-1 ${style.bar}`}
        aria-hidden
      />

      <div className="flex items-baseline gap-2 flex-wrap mb-3">
        <h3 className="font-display text-[17px] font-semibold text-ink-900 leading-snug">
          {flag.title}
        </h3>
        <span
          className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium ring-1 ring-inset uppercase tracking-wide ${style.chip}`}
        >
          {style.chipLabel}
        </span>
      </div>

      {/* Action-first callout: what Mariana needs to do, in a bordered box. */}
      <div className="flex items-start gap-2.5 rounded-md border border-ink-200/80 bg-canvas-soft px-3.5 py-3 mb-3">
        <ArrowRight className="h-4 w-4 mt-0.5 text-brand-700 shrink-0" />
        <p className="text-[13.5px] text-ink-900 leading-relaxed font-medium">
          {flag.recommendedAction}
        </p>
      </div>

      <p className="text-[12.5px] text-ink-500 leading-relaxed max-w-3xl">
        {flag.explanation}
      </p>

      {evidenceCount > 0 && (
        <details className="group mt-3">
          <summary className="cursor-pointer list-none inline-flex items-center gap-1 text-[11.5px] font-medium text-ink-500 hover:text-ink-800 transition-colors">
            <ChevronRight className="h-3 w-3 transition-transform group-open:rotate-90" />
            Why this fired ({evidenceCount} data point
            {evidenceCount === 1 ? "" : "s"})
          </summary>
          <div className="mt-2.5 rounded-md bg-canvas-soft ring-1 ring-ink-200/60 px-3.5 py-3 space-y-2">
            {flag.evidence.map((e, i) => (
              <div
                key={i}
                className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-[11.5px] leading-snug"
              >
                <div className="text-ink-500 whitespace-nowrap">{e.label}</div>
                <div className="text-ink-900 break-words">{e.value ?? ""}</div>
                <div className="col-start-2 text-[10px] text-ink-400 font-mono">
                  source: {e.source}
                </div>
              </div>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}

// ---------------- Show Your Work ----------------

function ShowYourWork({
  deal,
  ticketSales,
  expenses,
  recoups,
  calcSupported,
}: {
  deal: Deal;
  ticketSales: TicketSale[] | null | undefined;
  expenses: Expense[] | null | undefined;
  recoups: Recoup[] | null | undefined;
  calcSupported: boolean;
}) {
  const safeTicketSales = Array.isArray(ticketSales) ? ticketSales : [];
  const safeExpenses = Array.isArray(expenses) ? expenses : [];
  const safeRecoups = Array.isArray(recoups) ? recoups : [];

  const num = (x: unknown): number =>
    typeof x === "number" && Number.isFinite(x) ? x : 0;

  const gross = safeTicketSales.reduce((s, t) => s + num(t?.gross), 0);
  const fees = safeTicketSales.reduce((s, t) => s + num(t?.fees), 0);
  const ticketCount = safeTicketSales.reduce(
    (s, t) => s + num(t?.qty),
    0,
  );

  const expensesByCategory = new Map<
    string,
    { passed: number; absorbed: number; count: number }
  >();
  for (const e of safeExpenses) {
    if (!e || typeof e !== "object") continue;
    const cat = typeof e.category === "string" ? e.category : "other";
    const cur = expensesByCategory.get(cat) ?? {
      passed: 0,
      absorbed: 0,
      count: 0,
    };
    cur.count++;
    if (e.absorbedByVenue) cur.absorbed += num(e.amount);
    else cur.passed += num(e.amount);
    expensesByCategory.set(cat, cur);
  }

  const totalPassed = Array.from(expensesByCategory.values()).reduce(
    (s, v) => s + v.passed,
    0,
  );
  const totalAbsorbed = Array.from(expensesByCategory.values()).reduce(
    (s, v) => s + v.absorbed,
    0,
  );

  const agreedRecoups = safeRecoups.filter((r) => r?.status === "agreed");
  const disputedRecoups = safeRecoups.filter((r) => r?.status === "disputed");
  const agreedRecoupTotal = agreedRecoups.reduce(
    (s, r) => s + num(r?.amount),
    0,
  );
  const disputedRecoupTotal = disputedRecoups.reduce(
    (s, r) => s + num(r?.amount),
    0,
  );

  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>Show your work</CardTitle>
          <p className="text-[12px] text-ink-500 italic mt-1 leading-relaxed">
            Every number on this page, sourced.
          </p>
        </div>
      </CardHeader>
      <CardContent className="space-y-8">
        <WorkSection
          icon={Receipt}
          label="Ticket sales"
          source="From: POS at door close"
          accent="sky"
        >
          <WorkLine
            left="Gross box office"
            right={formatMoney(gross)}
            sub={`${ticketCount} tickets across ${safeTicketSales.length} captured snapshot${safeTicketSales.length === 1 ? "" : "s"}`}
          />
          <WorkLine
            left="CC + platform fees"
            right={`− ${formatMoney(fees)}`}
            sub="Already deducted from net by the box-office system"
          />
          <WorkLine
            left="Net box office"
            right={formatMoney(gross - fees)}
            bold
          />
        </WorkSection>

        <WorkSection
          icon={Database}
          label="Expenses"
          source={`From: ${safeExpenses.length} expense receipt${safeExpenses.length === 1 ? "" : "s"} logged`}
          accent="stone"
        >
          {Array.from(expensesByCategory.entries()).map(([cat, v]) => (
            <WorkLine
              key={cat}
              left={
                <span className="capitalize">{cat.replace(/_/g, " ")}</span>
              }
              right={formatMoney(v.passed + v.absorbed)}
              sub={
                v.absorbed > 0
                  ? `${v.count} line${v.count === 1 ? "" : "s"} · ${formatMoney(v.absorbed)} absorbed by venue`
                  : `${v.count} line${v.count === 1 ? "" : "s"} · passed through`
              }
            />
          ))}
          {safeExpenses.length > 0 && (
            <WorkLine
              left="Pass-through total"
              right={formatMoney(totalPassed)}
              sub={
                totalAbsorbed > 0
                  ? `${formatMoney(totalAbsorbed)} absorbed by venue (off the statement)`
                  : undefined
              }
              bold
            />
          )}
          {safeExpenses.length === 0 && (
            <div className="text-[12px] text-ink-400 italic">
              No expenses logged yet.
            </div>
          )}
        </WorkSection>

        {safeRecoups.length > 0 && (
          <WorkSection
            icon={ShieldAlert}
            label="Recoups"
            source="From: deal-approved recoups"
            accent="rose"
          >
            {safeRecoups.map((r) => (
              <WorkLine
                key={r?.id ?? Math.random().toString(36)}
                left={r?.label ?? "(no label)"}
                right={
                  r?.status === "disputed"
                    ? `(disputed) ${formatMoney(num(r?.amount))}`
                    : r?.status === "withdrawn"
                      ? `(withdrawn) ${formatMoney(num(r?.amount))}`
                      : formatMoney(num(r?.amount))
                }
                sub={`category: ${(r?.category ?? "other").replace(/_/g, " ")} · status: ${r?.status ?? "unknown"}`}
                muted={r?.status === "withdrawn"}
                warn={r?.status === "disputed"}
              />
            ))}
            <WorkLine
              left="Agreed recoups"
              right={formatMoney(agreedRecoupTotal)}
              bold
            />
            {disputedRecoupTotal > 0 && (
              <WorkLine
                left="Disputed (not yet applied)"
                right={formatMoney(disputedRecoupTotal)}
                warn
              />
            )}
          </WorkSection>
        )}

        <WorkSection
          icon={FileText}
          label="Deal terms"
          source="From: deal email and structured terms"
          accent="amber"
        >
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-3 pt-1">
            <Field
              label="Type"
              mono
              value={(deal.dealType ?? "—").replace(/_/g, " ")}
            />
            {deal.guaranteeAmount != null && (
              <Field
                label="Guarantee"
                mono
                value={formatMoney(deal.guaranteeAmount)}
              />
            )}
            {deal.percentage != null && (
              <Field
                label={`Percentage${deal.percentageBasis ? ` (${deal.percentageBasis})` : ""}`}
                mono
                value={`${(deal.percentage * 100).toFixed(0)}%`}
              />
            )}
            {deal.expenseCap != null && (
              <Field
                label="Expense cap"
                mono
                value={formatMoney(deal.expenseCap)}
              />
            )}
            {deal.hospitalityCap != null && (
              <Field
                label="Hospitality cap"
                mono
                value={formatMoney(deal.hospitalityCap)}
              />
            )}
          </div>
          {deal.dealNotesFreetext && (
            <div>
              <div className="text-[10.5px] uppercase tracking-wide text-ink-500 mb-1.5">
                Free-text deal notes
                <span className="ml-2 font-mono normal-case tracking-normal text-ink-400">
                  From: deal email
                </span>
              </div>
              <div className="text-[12.5px] text-ink-800 bg-canvas-soft rounded-md p-3 ring-1 ring-ink-200/60 leading-relaxed">
                {deal.dealNotesFreetext}
              </div>
            </div>
          )}
        </WorkSection>
      </CardContent>
    </Card>
  );
}

function WorkSection({
  icon: Icon,
  label,
  source,
  accent,
  children,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  source: string;
  accent: "sky" | "stone" | "rose" | "amber";
  children: React.ReactNode;
}) {
  // 2px coloured underline beneath each block header — helps the eye
  // chunk the card into four readable sections without raising the
  // visual volume of the section itself.
  const accentBar =
    accent === "sky"
      ? "bg-sky-200"
      : accent === "rose"
        ? "bg-rose-200"
        : accent === "amber"
          ? "bg-amber-200"
          : "bg-ink-200";

  return (
    <div>
      <div className="flex items-baseline gap-2 mb-1">
        <Icon className="h-3.5 w-3.5 text-ink-500 self-center" />
        <span className="text-[12px] font-semibold uppercase tracking-wide text-ink-800">
          {label}
        </span>
        <span className="text-[10.5px] text-ink-400 font-mono">{source}</span>
      </div>
      <div className={`h-[2px] ${accentBar} mb-2.5`} aria-hidden />
      <div className="divide-y divide-ink-100/80">{children}</div>
    </div>
  );
}

function WorkLine({
  left,
  right,
  sub,
  bold,
  muted,
  warn,
}: {
  left: React.ReactNode;
  right: React.ReactNode;
  sub?: string;
  bold?: boolean;
  muted?: boolean;
  warn?: boolean;
}) {
  // Disputed lines in Show Your Work pick up the same rose left-edge
  // signal used by high-severity flags in the Settlement Review panel,
  // so the eye spots them the same way in either card.
  const containerClasses = warn
    ? "relative pl-3 pr-0 py-2 border-l-2 border-rose-300 bg-rose-50/40 -ml-3"
    : "py-2 px-0";
  return (
    <div
      className={`flex items-baseline justify-between gap-4 ${containerClasses}`}
    >
      <div className="min-w-0">
        <div
          className={`text-[12.5px] ${bold ? "text-ink-900 font-semibold" : muted ? "text-ink-400" : warn ? "text-rose-800 font-medium" : "text-ink-700"}`}
        >
          {left}
        </div>
        {sub && (
          <div className="text-[10.5px] text-ink-400 mt-0.5 leading-snug">
            {sub}
          </div>
        )}
      </div>
      <div
        className={`text-[12.5px] font-mono tabular shrink-0 ${
          bold
            ? "text-ink-900 font-semibold"
            : warn
              ? "text-rose-700 font-medium"
              : muted
                ? "text-ink-400 line-through"
                : "text-ink-900"
        }`}
      >
        {right}
      </div>
    </div>
  );
}
