import { Router } from "express";
import { randomInt } from "node:crypto";
import { db, investmentsTable, usersTable } from "@workspace/db";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { requireAdmin } from "../middlewares/auth.js";
import { createNotification, notifyAdmins, notifyUserPush, notifyUserEmail } from "../lib/notifications.js";

const router = Router();

router.get("/admin/investments", requireAdmin, async (_req, res): Promise<void> => {
  const rows = await db.select({
    id: investmentsTable.id,
    userId: investmentsTable.userId,
    planId: investmentsTable.planId,
    planName: investmentsTable.planName,
    planTier: investmentsTable.planTier,
    amount: investmentsTable.amount,
    roiPercent: investmentsTable.roiPercent,
    durationDays: investmentsTable.durationDays,
    status: investmentsTable.status,
    startDate: investmentsTable.startDate,
    endDate: investmentsTable.endDate,
    slowSignalApplied: investmentsTable.slowSignalApplied,
    slowSignalActive: investmentsTable.slowSignalActive,
    slowSignalDays: investmentsTable.slowSignalDays,
    slowSignalOriginalEndDate: investmentsTable.slowSignalOriginalEndDate,
    slowSignalAppliedAt: investmentsTable.slowSignalAppliedAt,
    slowSignalAdminId: investmentsTable.slowSignalAdminId,
    slowSignalReason: investmentsTable.slowSignalReason,
    profitEarned: investmentsTable.profitEarned,
    createdAt: investmentsTable.createdAt,
    userName: usersTable.fullName,
    userEmail: usersTable.email,
  }).from(investmentsTable)
    .leftJoin(usersTable, eq(investmentsTable.userId, usersTable.id))
    .orderBy(desc(investmentsTable.createdAt));

  const planMap = new Map<string, { planId: number; planName: string; totalAmount: number; investmentCount: number; activeCount: number; investors: typeof rows }>();
  for (const row of rows) {
    const key = String(row.planId);
    const current = planMap.get(key) ?? {
      planId: row.planId, planName: row.planName, totalAmount: 0,
      investmentCount: 0, activeCount: 0, investors: [],
    };
    current.totalAmount += row.amount;
    current.investmentCount += 1;
    if (row.status === "active") current.activeCount += 1;
    current.investors.push(row);
    planMap.set(key, current);
  }

  res.json({
    totalInvested: rows.reduce((sum, row) => sum + row.amount, 0),
    totalInvestments: rows.length,
    activeInvestments: rows.filter(row => row.status === "active").length,
    plans: Array.from(planMap.values()).sort((a, b) => b.totalAmount - a.totalAmount),
    investments: rows,
  });
});


/**
 * Account-scoped Slow Signal Mode. The user flag is independent of investment
 * rows so admins can enable it even when the selected user has no investments.
 * Each eligible active investment keeps its own original maturity for reversal.
 */
router.post("/admin/users/:userId/slow-signal", requireAdmin, async (req, res): Promise<void> => {
  const userId = Number(req.params.userId);
  if (!Number.isSafeInteger(userId) || userId <= 0) {
    res.status(400).json({ error: "Invalid user ID" });
    return;
  }

  const [user] = await db.select().from(usersTable).where(eq(usersTable.id, userId)).limit(1);
  if (!user) {
    res.status(404).json({ error: "User not found" });
    return;
  }
  if (user.slowSignalActive) {
    res.status(409).json({ error: "Slow Signal Mode is already active for this user." });
    return;
  }

  const activeInvestments = await db.select().from(investmentsTable)
    .where(and(eq(investmentsTable.userId, userId), eq(investmentsTable.status, "active")));
  if (activeInvestments.some(i => i.slowSignalActive || i.slowSignalApplied)) {
    res.status(409).json({ error: "One or more active investments already have a Slow Signal extension. Resolve those first." });
    return;
  }

  const now = new Date();
  const updates: Array<{ id: number; planName: string; oldDate: string; newDate: string; days: number }> = [];
  for (const investment of activeInvestments) {
    const oldDate = investment.endDate;
    const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(oldDate);
    const parsedDate = new Date(dateOnly ? oldDate + "T00:00:00.000Z" : oldDate);
    if (Number.isNaN(parsedDate.getTime())) {
      res.status(409).json({ error: `Investment #${investment.id} has an invalid maturity date.` });
      return;
    }
    // Do not move an already matured investment, even if its status is stale.
    if (parsedDate.getTime() <= now.getTime()) continue;
    const days = randomInt(10, 15);
    const extended = new Date(parsedDate.getTime() + days * 86400000);
    updates.push({
      id: investment.id,
      planName: investment.planName,
      oldDate,
      newDate: dateOnly ? extended.toISOString().slice(0, 10) : extended.toISOString(),
      days,
    });
  }

  try {
    await db.transaction(async (tx) => {
      const [claimed] = await tx.update(usersTable).set({
        slowSignalActive: true,
        slowSignalAppliedAt: now,
        slowSignalAdminId: req.userId!,
      }).where(and(eq(usersTable.id, userId), eq(usersTable.slowSignalActive, false))).returning({ id: usersTable.id });
      if (!claimed) throw new Error("Slow Signal Mode changed while this request was being processed. Refresh and retry.");

      for (const item of updates) {
        const [changed] = await tx.update(investmentsTable).set({
          endDate: item.newDate,
          slowSignalApplied: true,
          slowSignalActive: true,
          slowSignalDays: item.days,
          slowSignalOriginalEndDate: item.oldDate,
          slowSignalAppliedAt: now,
          slowSignalAdminId: req.userId!,
          slowSignalReason: "Account-level Slow Signal Mode",
        }).where(and(
          eq(investmentsTable.id, item.id),
          eq(investmentsTable.userId, userId),
          eq(investmentsTable.status, "active"),
          eq(investmentsTable.slowSignalApplied, false),
          eq(investmentsTable.endDate, item.oldDate),
        )).returning({ id: investmentsTable.id });
        if (!changed) throw new Error(`Investment #${item.id} changed during processing. No changes were saved.`);
      }
    });
  } catch (error) {
    res.status(409).json({ error: error instanceof Error ? error.message : "Could not apply Slow Signal Mode." });
    return;
  }

  const detail = updates.length
    ? updates.map(i => `${i.planName} (#${i.id}): ${i.oldDate} → ${i.newDate} (+${i.days} days)`).join("; ")
    : "No eligible active investments were found; account-level mode is active.";
  const message = updates.length
    ? `Slow Signal Mode has been enabled for your account. ${updates.length} active investment(s) have had their maturity dates extended by 10–14 days. ${detail} Please contact support if you need assistance.`
    : "Slow Signal Mode has been enabled for your account. There are currently no eligible active investments to extend.";
  await createNotification({ userId, type: "investment_slow_signal", title: "Slow Signal Mode enabled", message });
  await notifyUserPush(userId, "Slow Signal Mode enabled", message);
  await notifyUserEmail(userId, "Slow Signal Mode enabled", message);
  await notifyAdmins({
    type: "admin_slow_signal_applied",
    title: "Slow Signal Mode enabled for user",
    message: `Admin #${req.userId} enabled Slow Signal Mode for user #${userId}; ${updates.length} active investment(s) extended. ${detail}`,
  });

  res.json({ userId, slowSignalActive: true, investmentsExtended: updates.length, investments: updates });
});

router.post("/admin/users/:userId/slow-signal/off", requireAdmin, async (req, res): Promise<void> => {
  const userId = Number(req.params.userId);
  if (!Number.isSafeInteger(userId) || userId <= 0) {
    res.status(400).json({ error: "Invalid user ID" });
    return;
  }
  const [user] = await db.select().from(usersTable).where(eq(usersTable.id, userId)).limit(1);
  if (!user) {
    res.status(404).json({ error: "User not found" });
    return;
  }
  if (!user.slowSignalActive) {
    res.status(409).json({ error: "Slow Signal Mode is not active for this user." });
    return;
  }

  const activeInvestments = await db.select().from(investmentsTable)
    .where(and(eq(investmentsTable.userId, userId), eq(investmentsTable.status, "active"), eq(investmentsTable.slowSignalActive, true)));
  const restored: Array<{ id: number; planName: string; originalEndDate: string }> = [];

  try {
    await db.transaction(async (tx) => {
      for (const investment of activeInvestments) {
        if (!investment.slowSignalOriginalEndDate) continue;
        const [changed] = await tx.update(investmentsTable).set({
          endDate: investment.slowSignalOriginalEndDate,
          slowSignalActive: false,
        }).where(and(
          eq(investmentsTable.id, investment.id),
          eq(investmentsTable.userId, userId),
          eq(investmentsTable.status, "active"),
          eq(investmentsTable.slowSignalActive, true),
          eq(investmentsTable.endDate, investment.endDate),
        )).returning({ id: investmentsTable.id });
        if (!changed) throw new Error(`Investment #${investment.id} changed during processing. No changes were saved.`);
        restored.push({ id: investment.id, planName: investment.planName, originalEndDate: investment.slowSignalOriginalEndDate });
      }
      const [disabled] = await tx.update(usersTable).set({
        slowSignalActive: false,
        slowSignalAppliedAt: null,
        slowSignalAdminId: null,
      }).where(and(eq(usersTable.id, userId), eq(usersTable.slowSignalActive, true))).returning({ id: usersTable.id });
      if (!disabled) throw new Error("User Slow Signal Mode changed during processing. Refresh and retry.");
    });
  } catch (error) {
    res.status(409).json({ error: error instanceof Error ? error.message : "Could not disable Slow Signal Mode." });
    return;
  }

  const message = restored.length
    ? `Slow Signal Mode has been turned off. The original maturity dates have been restored for ${restored.length} active investment(s): ${restored.map(i => `${i.planName} (#${i.id}): ${i.originalEndDate}`).join("; ")}.`
    : "Slow Signal Mode has been turned off for your account.";
  await createNotification({ userId, type: "investment_slow_signal", title: "Slow Signal Mode turned off", message });
  await notifyUserPush(userId, "Slow Signal Mode turned off", message);
  await notifyUserEmail(userId, "Slow Signal Mode turned off", message);
  await notifyAdmins({
    type: "admin_slow_signal_disabled",
    title: "Slow Signal Mode turned off",
    message: `Admin #${req.userId} disabled Slow Signal Mode for user #${userId}; restored ${restored.length} active investment(s).`,
  });

  res.json({ userId, slowSignalActive: false, investmentsRestored: restored.length, investments: restored });
});

const MaturityUpdate = z.object({
  endDate: z.string().min(10).refine((value) => {
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      const date = new Date(`${value}T00:00:00.000Z`);
      return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
    }
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return false;
    return !Number.isNaN(Date.parse(value));
  }, "Maturity must be a valid date or an ISO date-time with timezone"),
});

router.patch("/admin/investments/:id/maturity", requireAdmin, async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) {
    res.status(400).json({ error: "Invalid investment ID" });
    return;
  }
  const parsed = MaturityUpdate.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }

  const [investment] = await db.select().from(investmentsTable)
    .where(eq(investmentsTable.id, id)).limit(1);
  if (!investment) {
    res.status(404).json({ error: "Investment not found" });
    return;
  }
  if (investment.status !== "active") {
    res.status(409).json({ error: "Only active investments can have their maturity date changed" });
    return;
  }

  const [updated] = await db.update(investmentsTable)
    .set({ endDate: parsed.data.endDate })
    .where(and(eq(investmentsTable.id, id), eq(investmentsTable.status, "active")))
    .returning();

  if (!updated) {
    res.status(409).json({ error: "Investment is no longer active" });
    return;
  }
  res.json({ id: updated.id, endDate: updated.endDate, status: updated.status });
});


router.post("/admin/investments/:id/slow-signal", requireAdmin, async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) {
    res.status(400).json({ error: "Invalid investment ID" });
    return;
  }
  const [investment] = await db.select().from(investmentsTable)
    .where(eq(investmentsTable.id, id)).limit(1);
  if (!investment) {
    res.status(404).json({ error: "Investment not found" });
    return;
  }
  if (investment.status !== "active") {
    res.status(409).json({ error: "Slow Signal Mode can only be applied to active investments." });
    return;
  }
  if (investment.slowSignalApplied) {
    res.status(409).json({ error: "Slow Signal Mode has already been applied to this investment." });
    return;
  }

  const originalEndDate = investment.endDate;
  const isDateOnly = /^\d{4}-\d{2}-\d{2}$/.test(originalEndDate);
  const baseDate = new Date(isDateOnly ? `${originalEndDate}T00:00:00.000Z` : originalEndDate);
  if (Number.isNaN(baseDate.getTime())) {
    res.status(409).json({ error: "The investment has an invalid maturity date." });
    return;
  }
  if (baseDate.getTime() <= Date.now()) {
    res.status(409).json({ error: "Slow Signal Mode must be applied before the investment's maturity date." });
    return;
  }

  const delayDays = randomInt(10, 15);
  const extendedDate = new Date(baseDate.getTime() + delayDays * 24 * 60 * 60 * 1000);
  const newEndDate = isDateOnly ? extendedDate.toISOString().slice(0, 10) : extendedDate.toISOString();
  const appliedAt = new Date();

  // Conditional update prevents duplicate application and races with settlement.
  const [updated] = await db.update(investmentsTable)
    .set({
      endDate: newEndDate,
      slowSignalApplied: true,
      slowSignalActive: true,
      slowSignalDays: delayDays,
      slowSignalOriginalEndDate: originalEndDate,
      slowSignalAppliedAt: appliedAt,
      slowSignalAdminId: req.userId!,
      slowSignalReason: null,
    })
    .where(and(
      eq(investmentsTable.id, id),
      eq(investmentsTable.status, "active"),
      eq(investmentsTable.slowSignalApplied, false),
      eq(investmentsTable.endDate, originalEndDate),
    ))
    .returning({
      id: investmentsTable.id,
      userId: investmentsTable.userId,
      planName: investmentsTable.planName,
      endDate: investmentsTable.endDate,
    });

  if (!updated) {
    res.status(409).json({ error: "Investment changed or was settled. Refresh and try again." });
    return;
  }

  const originalDisplay = isDateOnly ? originalEndDate : new Date(originalEndDate).toISOString();
  const newDisplay = isDateOnly ? newEndDate : new Date(newEndDate).toISOString();
  const message = `Slow Signal Mode was applied to your ${updated.planName} investment #${updated.id}. Maturity changed from ${originalDisplay} UTC to ${newDisplay} UTC (+${delayDays} days). Please contact our support team to understand why this adjustment was made.`;

  await createNotification({
    userId: updated.userId,
    type: "investment_slow_signal",
    title: "Investment maturity updated",
    message,
  });
  await notifyUserPush(updated.userId, "Investment maturity updated", message);
  await notifyUserEmail(updated.userId, "Investment maturity updated", message);
  await notifyAdmins({
    type: "admin_slow_signal_applied",
    title: "Slow Signal Mode applied",
    message: `Admin #${req.userId} applied Slow Signal Mode to investment #${updated.id} (user #${updated.userId}); ${delayDays} days added. New maturity: ${newEndDate}.`,
  });

  res.json({
    id: updated.id,
    slowSignalApplied: true,
    slowSignalDays: delayDays,
    originalEndDate,
    endDate: updated.endDate,
    slowSignalAppliedAt: appliedAt.toISOString(),
  });
});

router.post("/admin/investments/:id/slow-signal/off", requireAdmin, async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) {
    res.status(400).json({ error: "Invalid investment ID" });
    return;
  }

  const [investment] = await db.select().from(investmentsTable)
    .where(eq(investmentsTable.id, id)).limit(1);
  if (!investment) {
    res.status(404).json({ error: "Investment not found" });
    return;
  }
  if (investment.status !== "active") {
    res.status(409).json({ error: "Slow Signal Mode can only be turned off for active investments." });
    return;
  }
  if (!investment.slowSignalApplied || !investment.slowSignalActive || !investment.slowSignalOriginalEndDate) {
    res.status(409).json({ error: "Slow Signal Mode is not currently active for this investment." });
    return;
  }

  const originalEndDate = investment.slowSignalOriginalEndDate;
  const currentEndDate = investment.endDate;
  const [updated] = await db.update(investmentsTable)
    .set({ endDate: originalEndDate, slowSignalActive: false })
    .where(and(
      eq(investmentsTable.id, id),
      eq(investmentsTable.status, "active"),
      eq(investmentsTable.slowSignalActive, true),
      eq(investmentsTable.endDate, currentEndDate),
    ))
    .returning({
      id: investmentsTable.id,
      userId: investmentsTable.userId,
      planName: investmentsTable.planName,
      endDate: investmentsTable.endDate,
    });

  if (!updated) {
    res.status(409).json({ error: "Investment changed or was settled. Refresh and try again." });
    return;
  }

  const message = `Slow Signal Mode has been turned off for your ${updated.planName} investment #${updated.id}. Your maturity date has been restored to ${originalEndDate}.`;
  await createNotification({
    userId: updated.userId,
    type: "investment_slow_signal",
    title: "Slow Signal Mode turned off",
    message,
  });
  await notifyUserPush(updated.userId, "Slow Signal Mode turned off", message);
  await notifyUserEmail(updated.userId, "Slow Signal Mode turned off", message);
  await notifyAdmins({
    type: "admin_slow_signal_disabled",
    title: "Slow Signal Mode turned off",
    message: `Admin #${req.userId} turned off Slow Signal Mode for investment #${updated.id} (user #${updated.userId}). Maturity restored to ${originalEndDate}.`,
  });

  res.json({ id: updated.id, slowSignalActive: false, endDate: updated.endDate });
});


export default router;
