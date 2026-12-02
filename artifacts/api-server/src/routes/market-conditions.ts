import { Router } from "express";
import { db, marketConditionsTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { requireAdmin } from "../middlewares/auth.js";

const router = Router();
const DEFAULT_ROW = {
  id: 1,
  highVolatilityEnabled: false,
  slowSignalEnabled: false,
  updatedAt: new Date(),
};

async function readOrCreateSettings() {
  const [existing] = await db.select().from(marketConditionsTable).where(eq(marketConditionsTable.id, 1)).limit(1);
  if (existing) return existing;
  const [created] = await db.insert(marketConditionsTable).values({ id: 1 }).onConflictDoNothing().returning();
  if (created) return created;
  const [afterRace] = await db.select().from(marketConditionsTable).where(eq(marketConditionsTable.id, 1)).limit(1);
  return afterRace ?? DEFAULT_ROW;
}

function format(row: typeof marketConditionsTable.$inferSelect) {
  return {
    highVolatilityEnabled: row.highVolatilityEnabled,
    slowSignalEnabled: row.slowSignalEnabled,
    updatedAt: row.updatedAt.toISOString(),
    updatedBy: row.updatedBy ?? null,
  };
}

// Admin-only read/write controls. These switches are platform-wide and do not
// depend on whether any user or active investment currently exists.
router.get("/admin/market-conditions", requireAdmin, async (_req, res): Promise<void> => {
  const settings = await readOrCreateSettings();
  res.json(format(settings));
});

const UpdateBody = z.object({
  enabled: z.boolean(),
});

router.patch("/admin/market-conditions/:mode", requireAdmin, async (req, res): Promise<void> => {
  const mode = req.params.mode;
  if (mode !== "high-volatility" && mode !== "slow-signal") {
    res.status(404).json({ error: "Unknown market condition mode." });
    return;
  }
  const parsed = UpdateBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }

  await readOrCreateSettings();
  const field = mode === "high-volatility"
    ? { highVolatilityEnabled: parsed.data.enabled, updatedBy: req.userId!, updatedAt: new Date() }
    : { slowSignalEnabled: parsed.data.enabled, updatedBy: req.userId!, updatedAt: new Date() };

  const [updated] = await db.update(marketConditionsTable)
    .set(field)
    .where(eq(marketConditionsTable.id, 1))
    .returning();

  if (!updated) {
    res.status(500).json({ error: "Could not save market condition setting." });
    return;
  }
  res.json(format(updated));
});

export default router;
