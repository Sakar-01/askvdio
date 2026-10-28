import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check } from "lucide-react";
import { toast } from "sonner";
import { McpConnect } from "@/components/app/McpConnect";
import { UsageMeter } from "@/components/app/UsageMeter";
import { Button } from "@/components/ui/button";
import { Badge, Card, Skeleton } from "@/components/ui/primitives";
import { api, ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { inr, PLANS } from "@/lib/plans";
import { cn } from "@/lib/utils";

export default function Settings() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const usage = useQuery({ queryKey: ["usage"], queryFn: api.usage });
  const waitlist = useMutation({
    mutationFn: api.joinWaitlist,
    onSuccess: (_d, plan) => {
      qc.invalidateQueries({ queryKey: ["usage"] });
      toast.success(`You're on the ${plan === "pro" ? "Pro" : "Creator"} waitlist`);
    },
    onError: (e: ApiError) => toast.error(e.message),
  });
  const provider = user?.app_metadata?.provider as string | undefined;
  const monthName = usage.data
    ? new Date(usage.data.month).toLocaleDateString(undefined, { month: "long", year: "numeric" })
    : "";

  return (
    <div className="mx-auto max-w-4xl space-y-8 px-4 py-8 sm:px-6">
      <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>

      <Card className="p-6">
        <h2 className="font-semibold">Profile</h2>
        <dl className="mt-4 grid gap-4 text-sm sm:grid-cols-3">
          <div>
            <dt className="text-muted-foreground">Name</dt>
            <dd className="mt-1 font-medium">{usage.data?.name || (user?.user_metadata?.full_name as string) || "-"}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Email</dt>
            <dd className="mt-1 truncate font-medium">{user?.email}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Sign-in method</dt>
            <dd className="mt-1 font-medium capitalize">{provider === "google" ? "Google" : "Email"}</dd>
          </div>
        </dl>
      </Card>

      <Card className="p-6">
        <div className="flex items-center justify-between">
          <h2 className="font-semibold">Usage {monthName && <span className="font-normal text-muted-foreground">· {monthName}</span>}</h2>
          {usage.data && (
            <Badge variant="secondary" className="capitalize">
              {usage.data.plan} plan
            </Badge>
          )}
        </div>
        <div className="mt-5">{usage.data ? <UsageMeter usage={usage.data} /> : <Skeleton className="h-20" />}</div>
      </Card>

      <McpConnect />

      <section>
        <h2 className="font-semibold">Plans</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Payments aren't live yet. Join the waitlist and we'll upgrade you when they are.
        </p>
        <div className="mt-4 grid gap-4 md:grid-cols-3">
          {PLANS.map((p) => {
            const current = usage.data?.plan === p.id;
            const onList = usage.data?.waitlist_plan === p.id;
            return (
              <Card key={p.id} className={cn("flex flex-col p-5", p.highlight && "border-primary ring-1 ring-primary")}>
                <div className="flex items-center justify-between">
                  <h3 className="font-semibold">{p.name}</h3>
                  {current && <Badge>Current</Badge>}
                </div>
                <p className="mt-2 text-2xl font-semibold tracking-tight">
                  {inr(p.monthly)}
                  <span className="text-sm font-normal text-muted-foreground"> / month</span>
                </p>
                <ul className="mt-4 flex-1 space-y-2 text-sm">
                  {p.features.map((f) => (
                    <li key={f.text} className="flex items-start gap-2">
                      <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                      <span>
                        {f.text}
                        {f.soon && <Badge variant="outline" className="ml-1.5">Coming soon</Badge>}
                      </span>
                    </li>
                  ))}
                </ul>
                {p.id !== "free" && !current && (
                  <Button
                    className="mt-5"
                    variant={p.highlight ? "default" : "outline"}
                    disabled={onList || waitlist.isPending}
                    onClick={() => waitlist.mutate(p.id as "pro" | "creator")}
                  >
                    {onList ? (
                      <>
                        <Check /> On the waitlist
                      </>
                    ) : (
                      "Join waitlist"
                    )}
                  </Button>
                )}
              </Card>
            );
          })}
        </div>
      </section>
    </div>
  );
}
