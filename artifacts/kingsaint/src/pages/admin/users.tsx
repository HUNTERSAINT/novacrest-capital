import { useEffect, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Link } from "wouter";
import { motion } from "framer-motion";
import { Search, ChevronRight, ChevronLeft, Users, RefreshCw } from "lucide-react";
import { format } from "date-fns";

const PAGE_SIZE = 20;
type AdminUser = { id: number; fullName: string; email: string; balance: number; status: string; createdAt: string };
type UsersResponse = { users: AdminUser[]; total: number };

const statusColor: Record<string, string> = {
  active: "bg-green-500/10 text-green-400 border-green-500/20",
  suspended: "bg-red-500/10 text-red-400 border-red-500/20",
  pending: "bg-yellow-500/10 text-yellow-400 border-yellow-500/20",
};
const fmt = (v: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(v);

export default function AdminUsers() {
  const { token } = useAuth();
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [reload, setReload] = useState(0);
  const [data, setData] = useState<UsersResponse>({ users: [], total: 0 });
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    const params = new URLSearchParams({ offset: String((page - 1) * PAGE_SIZE), limit: String(PAGE_SIZE) });
    if (search.trim()) params.set("search", search.trim());
    setIsLoading(true);
    setError("");
    fetch("/api/admin/users?" + params.toString(), {
      cache: "no-store",
      headers: { Authorization: "Bearer " + token },
      signal: controller.signal,
    })
      .then(async response => {
        const result = await response.json();
        if (!response.ok) throw new Error(result.error ?? "Could not load members.");
        return result as UsersResponse;
      })
      .then(result => setData(result))
      .catch(reason => {
        if (reason instanceof Error && reason.name !== "AbortError") setError(reason.message || "Could not load members.");
      })
      .finally(() => { if (!controller.signal.aborted) setIsLoading(false); });
    return () => controller.abort();
  }, [token, page, search, reload]);

  const totalPages = Math.max(1, Math.ceil(data.total / PAGE_SIZE));
  useEffect(() => { if (page > totalPages) setPage(totalPages); }, [page, totalPages]);

  const changeSearch = (value: string) => { setSearch(value); setPage(1); };

  return (
    <div className="space-y-6 pb-8">
      <div>
        <h1 className="text-3xl font-serif text-white">Member Management</h1>
        <p className="text-muted-foreground text-sm mt-1">Browse every platform member, 20 accounts per page. Search covers all members, not only the current page.</p>
      </div>
      <Card className="bg-card border-white/5 rounded-sm">
        <CardHeader className="pb-4">
          <div className="flex flex-col sm:flex-row sm:items-center gap-3">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
              <Input placeholder="Search all members by name or email..." value={search} onChange={e => changeSearch(e.target.value)} className="pl-10 bg-background/50 border-white/10 text-white rounded-sm h-10" />
            </div>
            <div className="text-sm text-muted-foreground whitespace-nowrap">{data.total.toLocaleString()} total member{data.total !== 1 ? "s" : ""}</div>
          </div>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="space-y-3">{[1,2,3,4,5].map(i => <div key={i} className="h-16 bg-background rounded-sm animate-pulse" />)}</div>
          ) : error ? (
            <div className="text-center py-10 space-y-3">
              <p className="text-sm text-red-400">{error}</p>
              <Button variant="outline" onClick={() => setReload(current => current + 1)} className="border-white/10 text-white"><RefreshCw className="w-4 h-4 mr-2" /> Retry</Button>
            </div>
          ) : data.users.length === 0 ? (
            <div className="text-center py-12"><Users className="w-12 h-12 text-primary/30 mx-auto mb-4" /><p className="text-muted-foreground">{search.trim() ? "No members match your search." : "No members found."}</p></div>
          ) : (
            <div className="space-y-2">
              {data.users.map((u, i) => (
                <motion.div key={u.id} initial={{ opacity: 0, x: -10 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: i * 0.02 }}>
                  <Link href={"/admin/users/" + u.id}>
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 bg-background border border-white/5 rounded-sm hover:border-white/15 transition-colors cursor-pointer group">
                      <div className="flex items-center gap-4 min-w-0">
                        <div className="w-10 h-10 shrink-0 rounded-full bg-primary/10 flex items-center justify-center text-primary font-serif font-bold text-lg">{u.fullName.charAt(0)}</div>
                        <div className="min-w-0"><p className="text-sm font-medium text-white group-hover:text-primary transition-colors truncate">{u.fullName}</p><p className="text-xs text-muted-foreground truncate">{u.email}</p></div>
                      </div>
                      <div className="flex items-center justify-between sm:justify-end gap-4 sm:gap-6 pl-14 sm:pl-0">
                        <div className="hidden md:block text-right"><p className="text-xs text-muted-foreground uppercase tracking-wider">Balance</p><p className="text-sm text-white font-medium">{fmt(u.balance)}</p></div>
                        <div className="hidden md:block text-right"><p className="text-xs text-muted-foreground uppercase tracking-wider">Joined</p><p className="text-sm text-muted-foreground">{format(new Date(u.createdAt), "MMM d, yyyy")}</p></div>
                        <Badge className={"rounded-sm capitalize text-xs border " + (statusColor[u.status] ?? "")}>{u.status}</Badge>
                        <ChevronRight className="w-4 h-4 text-muted-foreground group-hover:text-primary transition-colors" />
                      </div>
                    </div>
                  </Link>
                </motion.div>
              ))}
            </div>
          )}
          <div className="mt-6 flex flex-col sm:flex-row items-center justify-between gap-3 border-t border-white/5 pt-4">
            <p className="text-xs text-muted-foreground">{data.total === 0 ? "No members to display" : "Showing " + ((page - 1) * PAGE_SIZE + 1) + "–" + Math.min(page * PAGE_SIZE, data.total) + " of " + data.total.toLocaleString() + " members"}</p>
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" onClick={() => setPage(current => Math.max(1, current - 1))} disabled={isLoading || page <= 1} className="border-white/10 text-white"><ChevronLeft className="w-4 h-4 mr-1" /> Previous</Button>
              <span className="text-xs text-muted-foreground tabular-nums px-2">Page {page} of {totalPages}</span>
              <Button variant="outline" size="sm" onClick={() => setPage(current => Math.min(totalPages, current + 1))} disabled={isLoading || page >= totalPages || data.total === 0} className="border-white/10 text-white">Next <ChevronRight className="w-4 h-4 ml-1" /></Button>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}