import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { Activity, AlertTriangle, RefreshCw, ShieldAlert, Signal, Loader2 } from "lucide-react";

type Settings = {
  highVolatilityEnabled: boolean;
  slowSignalEnabled: boolean;
  updatedAt: string;
  updatedBy: number | null;
};

export default function AdminMarketConditions() {
  const { token } = useAuth();
  const { toast } = useToast();
  const [settings, setSettings] = useState<Settings | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState<"high-volatility" | "slow-signal" | null>(null);

  const load = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    try {
      const response = await fetch("/api/admin/market-conditions", {
        cache: "no-store",
        headers: { Authorization: `Bearer ${token}` },
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Unable to load market conditions.");
      setSettings(body);
    } catch (error) {
      toast({ variant: "destructive", title: "Could not load settings", description: error instanceof Error ? error.message : "Please try again." });
    } finally {
      setLoading(false);
    }
  }, [token, toast]);

  useEffect(() => { void load(); }, [load]);

  const toggle = async (mode: "high-volatility" | "slow-signal", enabled: boolean) => {
    if (!token) return;
    setSaving(mode);
    try {
      const response = await fetch(`/api/admin/market-conditions/${mode}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ enabled }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Could not update setting.");
      setSettings(body);
      toast({ title: enabled ? "Mode enabled" : "Mode disabled", description: mode === "slow-signal" ? "Slow Signal Mode is now " + (enabled ? "ON." : "OFF.") : "High Volatility Mode is now " + (enabled ? "ON." : "OFF.") });
    } catch (error) {
      toast({ variant: "destructive", title: "Update failed", description: error instanceof Error ? error.message : "Please try again." });
    } finally {
      setSaving(null);
    }
  };

  const ModeCard = ({
    title, description, enabled, mode, icon: Icon, tone,
  }: {
    title: string; description: string; enabled: boolean; mode: "high-volatility" | "slow-signal";
    icon: typeof Activity; tone: "danger" | "warning";
  }) => (
    <Card className="border-white/10 bg-white/[0.03]">
      <CardHeader className="flex flex-row items-start justify-between gap-4 space-y-0">
        <div className="flex items-start gap-3">
          <div className={`rounded-lg p-3 ${tone === "danger" ? "bg-red-500/10 text-red-400" : "bg-amber-500/10 text-amber-400"}`}>
            <Icon className="h-5 w-5" />
          </div>
          <div className="space-y-1">
            <CardTitle className="text-lg text-white">{title}</CardTitle>
            <CardDescription className="max-w-xl text-sm leading-relaxed">{description}</CardDescription>
          </div>
        </div>
        <Badge variant={enabled ? "default" : "outline"} className={enabled ? (tone === "danger" ? "border-red-500/30 bg-red-500/15 text-red-300" : "border-amber-500/30 bg-amber-500/15 text-amber-300") : "border-white/20 text-slate-400"}>
          {enabled ? "ACTIVE" : "OFF"}
        </Badge>
      </CardHeader>
      <CardContent className="flex items-center justify-between gap-4 border-t border-white/10 pt-5">
        <div>
          <p className="text-sm font-medium text-white">Platform-wide switch</p>
          <p className="text-xs text-muted-foreground">Can be changed even when there are no investors or investments.</p>
        </div>
        <div className="flex items-center gap-3">
          {saving === mode && <Loader2 className="h-4 w-4 animate-spin text-primary" />}
          <Switch checked={enabled} disabled={loading || saving !== null} onCheckedChange={(value) => void toggle(mode, value)} aria-label={`Toggle ${title}`} />
        </div>
      </CardContent>
    </Card>
  );

  return (
    <div className="mx-auto max-w-5xl space-y-6 pb-10">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="mb-2 flex items-center gap-2 text-primary"><Activity className="h-4 w-4" /><span className="text-xs font-semibold uppercase tracking-[0.2em]">Platform controls</span></div>
          <h1 className="text-3xl font-serif text-white">Market Conditions</h1>
          <p className="mt-2 max-w-2xl text-sm text-muted-foreground">Manage the two market-condition modes independently from one dedicated place.</p>
        </div>
        <Button variant="outline" onClick={() => void load()} disabled={loading || saving !== null} className="border-white/15">
          <RefreshCw className={`mr-2 h-4 w-4 ${loading ? "animate-spin" : ""}`} /> Refresh
        </Button>
      </div>

      {loading && !settings ? (
        <div className="flex items-center gap-2 py-12 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Loading market controls…</div>
      ) : settings ? (
        <>
          <div className="grid gap-4 lg:grid-cols-2">
            <ModeCard title="High Volatility Mode" description="Turns the platform-wide high-volatility condition flag on or off. Existing per-account high-volatility notices remain independently managed." enabled={settings.highVolatilityEnabled} mode="high-volatility" icon={ShieldAlert} tone="danger" />
            <ModeCard title="Slow Signal Mode" description="Turns the platform-wide slow-signal condition on or off. This switch is available even when no user has an investment; existing investment-specific maturity controls remain available separately." enabled={settings.slowSignalEnabled} mode="slow-signal" icon={Signal} tone="warning" />
          </div>
          <div className="rounded-lg border border-white/10 bg-white/[0.02] p-4">
            <div className="flex items-start gap-3">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
              <div className="space-y-1">
                <p className="text-sm font-medium text-white">How these switches work</p>
                <p className="text-xs leading-relaxed text-muted-foreground">Each switch saves its state to the database and does not require an active investment. Turning a platform-wide mode off does not reverse maturity extensions already applied to individual investments. Use the Investments & Investors page to manage those individual extensions.</p>
              </div>
            </div>
            <p className="mt-3 text-xs text-muted-foreground">Last updated: {new Date(settings.updatedAt).toLocaleString()}{settings.updatedBy ? ` · Admin #${settings.updatedBy}` : ""}</p>
          </div>
        </>
      ) : (
        <div className="rounded-lg border border-white/10 p-6 text-sm text-muted-foreground">Market condition settings could not be loaded. Use Refresh to try again.</div>
      )}
    </div>
  );
}
