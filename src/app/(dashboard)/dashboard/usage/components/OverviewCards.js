"use client";

import PropTypes from "prop-types";
import Card from "@/shared/components/Card";
import AnimatedNumber from "@/shared/components/AnimatedNumber";

const fmt = (n) => new Intl.NumberFormat().format(n || 0);
const fmtCost = (n) => `$${(n || 0).toFixed(2)}`;
const fmtApproxCost = (n) => `~${fmtCost(n)}`;

export default function OverviewCards({ stats }) {
  return (
    <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-5 sm:gap-4">
      <Card className="flex min-w-0 flex-col items-center text-center gap-1 px-3 py-3 sm:px-4">
        <span className="text-text-muted text-xs uppercase font-semibold sm:text-sm">Total Requests</span>
        <AnimatedNumber className="w-full truncate text-lg font-bold text-text-main tabular-nums xl:text-xl" title={fmt(stats.totalRequests)} value={stats.totalRequests || 0} format={fmt} />
      </Card>
      <Card className="flex min-w-0 flex-col items-center text-center gap-1 px-3 py-3 sm:px-4">
        <span className="text-text-muted text-xs uppercase font-semibold sm:text-sm">Total Input Tokens</span>
        <AnimatedNumber className="w-full truncate text-lg font-bold text-primary tabular-nums xl:text-xl" title={fmt(stats.totalPromptTokens)} value={stats.totalPromptTokens || 0} format={fmt} />
      </Card>
      <Card className="flex min-w-0 flex-col items-center text-center gap-1 px-3 py-3 sm:px-4">
        <span className="text-text-muted text-xs uppercase font-semibold sm:text-sm">Cached Tokens</span>
        <AnimatedNumber className="w-full truncate text-lg font-bold text-info tabular-nums xl:text-xl" title={fmt(stats.totalCachedTokens)} value={stats.totalCachedTokens || 0} format={fmt} />
      </Card>
      <Card className="flex min-w-0 flex-col items-center text-center gap-1 px-3 py-3 sm:px-4">
        <span className="text-text-muted text-xs uppercase font-semibold sm:text-sm">Output Tokens</span>
        <AnimatedNumber className="w-full truncate text-lg font-bold text-success tabular-nums xl:text-xl" title={fmt(stats.totalCompletionTokens)} value={stats.totalCompletionTokens || 0} format={fmt} />
      </Card>
      <Card className="flex min-w-0 flex-col items-center text-center gap-1 px-3 py-3 sm:px-4">
        <span className="text-text-muted text-xs uppercase font-semibold sm:text-sm">Est. Cost</span>
        <AnimatedNumber className="w-full truncate text-lg font-bold text-warning tabular-nums xl:text-xl" title={fmtApproxCost(stats.totalCost)} value={stats.totalCost || 0} format={fmtApproxCost} />
        <span className="text-[10px] text-text-muted">Estimated, not actual billing</span>
      </Card>
    </div>
  );
}

OverviewCards.propTypes = {
  stats: PropTypes.object.isRequired,
};
