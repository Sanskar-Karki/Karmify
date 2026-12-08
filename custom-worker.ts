// Cloudflare entry: the Next.js app (OpenNext) plus the daily jobs Vercel Cron used to run.
// @ts-expect-error: created by `opennextjs-cloudflare build`
import { default as handler } from "./.open-next/worker.js";

const JOBS: Record<string, string> = {
  "15 18 * * *": "/api/cron/future-orders",
  "30 18 * * *": "/api/cron/sheets-backup",
};

type Env = { CRON_SECRET?: string; [key: string]: unknown };

export default {
  fetch: handler.fetch,

  async scheduled(event: { cron: string }, env: Env, ctx: { waitUntil(p: Promise<unknown>): void }) {
    const path = JOBS[event.cron];
    if (!path || !env.CRON_SECRET) return;
    const request = new Request(new URL(path, "https://app.karmaluoriginals.com"), {
      headers: { authorization: `Bearer ${env.CRON_SECRET}` },
    });
    ctx.waitUntil(
      handler.fetch(request, env, ctx).then(async (res: Response) => console.log(`[cron] ${path} -> ${res.status} ${await res.text()}`)),
    );
  },
};

// Durable Objects OpenNext may use.
// @ts-expect-error: created by `opennextjs-cloudflare build`
export { DOQueueHandler, DOShardedTagCache, BucketCachePurge } from "./.open-next/worker.js";
