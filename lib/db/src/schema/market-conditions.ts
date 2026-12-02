import { pgTable, integer, boolean, timestamp } from "drizzle-orm/pg-core";

export const marketConditionsTable = pgTable("market_conditions", {
  id: integer("id").primaryKey().default(1),
  highVolatilityEnabled: boolean("high_volatility_enabled").notNull().default(false),
  slowSignalEnabled: boolean("slow_signal_enabled").notNull().default(false),
  updatedBy: integer("updated_by"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

export type MarketConditions = typeof marketConditionsTable.$inferSelect;
