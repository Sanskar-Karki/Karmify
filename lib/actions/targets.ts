"use server";

import { db } from "@/lib/db";
import { requireTenant } from "@/lib/tenant";
import { cookies } from "next/headers";
import { guarded, UserError } from "@/lib/actions/result";
import { verifyOwnerToken } from "@/lib/ownerAccess";
import { OWNER_COOKIE } from "@/lib/ownerPaths";

// Order targets on the Orders page: how many orders the shop aims for in a
// date range. One per range (today, this week, a picked span of days), kept
// for the whole shop so every device shows the same target. Everyone sees them;
// only the owner (a device unlocked with the owner password) can set them.

const PRESET_KEYS = new Set(["today", "yesterday", "3days", "7days", "week", "30days", "month", "lastmonth"]);
const CUSTOM_KEY = /^custom:\d{4}-\d{2}-\d{2}:\d{4}-\d{2}-\d{2}$/;
/** Picked ranges kept at most; the oldest are dropped first. */
const MAX_CUSTOM = 100;

export type OrderTargets = Record<string, number>;

function cleanTargets(value: unknown): OrderTargets {
  const out: OrderTargets = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return out;
  for (const [key, n] of Object.entries(value)) {
    if ((PRESET_KEYS.has(key) || CUSTOM_KEY.test(key)) && Number.isInteger(n) && (n as number) > 0) out[key] = n as number;
  }
  return out;
}

export async function getOrderTargets() {
  return guarded("Could not load the order targets.", async () => {
    const tenant = await requireTenant();
    const store = await db.store.findUnique({ where: { id: tenant.storeId }, select: { orderTargets: true } });
    return cleanTargets(store?.orderTargets);
  });
}

/** Sets the target for one date range, or removes it when target is null. Returns all targets. */
export async function setOrderTarget(key: string, target: number | null) {
  return guarded("Could not save the target.", async () => {
    if (typeof key !== "string" || !(PRESET_KEYS.has(key) || CUSTOM_KEY.test(key))) throw new UserError("Pick a date range first.");
    if (target !== null && !(Number.isInteger(target) && target > 0 && target <= 1_000_000)) {
      throw new UserError("The target must be a whole number of orders, 1 or more.");
    }
    const tenant = await requireTenant();
    const jar = await cookies();
    if (!(await verifyOwnerToken(jar.get(OWNER_COOKIE)?.value))) {
      throw new UserError("Only the owner can set targets. Unlock Dashboard and Analytics on this device with the owner password first.");
    }
    return db.$transaction(async tx => {
      const store = await tx.store.findUnique({ where: { id: tenant.storeId }, select: { orderTargets: true } });
      const targets = cleanTargets(store?.orderTargets);
      delete targets[key];
      if (target !== null) targets[key] = target;
      // Keep the newest picked ranges only (newest are added last).
      const custom = Object.keys(targets).filter(k => k.startsWith("custom:"));
      for (const old of custom.slice(0, Math.max(0, custom.length - MAX_CUSTOM))) delete targets[old];
      await tx.store.update({ where: { id: tenant.storeId }, data: { orderTargets: targets } });
      return targets;
    });
  });
}
