import { pgTable, text, serial, timestamp, real, pgEnum, boolean, integer } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const userRoleEnum = pgEnum("user_role", ["user", "admin"]);
export const userStatusEnum = pgEnum("user_status", ["active", "suspended", "pending"]);

export const usersTable = pgTable("users", {
  id: serial("id").primaryKey(),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  fullName: text("full_name").notNull(),
  phone: text("phone"),
  country: text("country"),
  role: userRoleEnum("role").notNull().default("user"),
  status: userStatusEnum("status").notNull().default("active"),
  balance: real("balance").notNull().default(0),
  totalInvested: real("total_invested").notNull().default(0),
  totalProfit: real("total_profit").notNull().default(0),
  referralCode: text("referral_code").notNull().unique(),
  referredBy: text("referred_by"),
  avatarUrl: text("avatar_url"),
  highMarketVolatilityActive: boolean("high_market_volatility_active").notNull().default(false),
  highMarketVolatilityAppliedAt: timestamp("high_market_volatility_applied_at", { withTimezone: true }),
  highMarketVolatilityDeadline: timestamp("high_market_volatility_deadline", { withTimezone: true }),
  highMarketVolatilityAdminId: integer("high_market_volatility_admin_id"),
  slowSignalActive: boolean("slow_signal_active").notNull().default(false),
  slowSignalAppliedAt: timestamp("slow_signal_applied_at", { withTimezone: true }),
  slowSignalAdminId: integer("slow_signal_admin_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

export const insertUserSchema = createInsertSchema(usersTable).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export type InsertUser = z.infer<typeof insertUserSchema>;
export type User = typeof usersTable.$inferSelect;
