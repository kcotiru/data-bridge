"use client";

import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import { ChartContainer, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart";
import { type Day, formatDay, series, seriesKeys } from "./logic";

/**
 * The stacked bars only: loaded with next/dynamic so Recharts stays out of the route's initial JS. The parent
 * gives it the `role="img"` name, the legend and the daily table, so the chart itself is not a tab stop.
 */
export default function ActivityPlot({ activity }: { activity: Day[] }) {
  return (
    <ChartContainer config={series} className="aspect-auto h-64 w-full md:h-72">
      <BarChart data={activity} accessibilityLayer={false} margin={{ top: 4, right: 0, bottom: 0, left: 0 }}>
        <CartesianGrid vertical={false} />
        <XAxis dataKey="date" tickFormatter={formatDay} tickLine={false} axisLine={false} interval="preserveStartEnd" minTickGap={24} />
        <YAxis allowDecimals={false} tickLine={false} axisLine={false} width={32} />
        <ChartTooltip
          cursor={{ fill: "var(--muted)" }}
          // Date plus only the series with imports that day (design-system section 8).
          content={({ active, payload }) => (
            <ChartTooltipContent active={active} payload={payload?.filter((i) => i.value)} labelFormatter={(_, items) => formatDay(items[0]?.payload.date)} />
          )}
        />
        {seriesKeys.map((key) => (
          <Bar key={key} dataKey={key} stackId="day" fill={`var(--color-${key})`} stroke="var(--background)" strokeWidth={1} isAnimationActive={false} />
        ))}
      </BarChart>
    </ChartContainer>
  );
}
