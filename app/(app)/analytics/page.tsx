import { renderAnalytics, type AnalyticsParams } from "./analytics-view";

export const dynamic = "force-dynamic";

export default async function AnalyticsPage({ searchParams }: { searchParams: Promise<AnalyticsParams> }) {
  return renderAnalytics(await searchParams);
}
