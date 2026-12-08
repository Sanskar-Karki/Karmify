import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";

declare global {
  var prisma: PrismaClient | undefined;
}

// A plain Postgres connection (no Prisma engine binary), so it runs on Cloudflare Workers too.
function createClient() {
  return new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL, max: 1 }) });
}

export const db = globalThis.prisma || createClient();

if (process.env.NODE_ENV !== "production") {
  globalThis.prisma = db;
}
