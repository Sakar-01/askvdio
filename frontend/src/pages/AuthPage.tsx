import { ArrowLeft, MailCheck } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link, Navigate, useLocation } from "react-router-dom";
import {  Logo, ThemeToggle } from "@/components/common";
import { Button } from "@/components/ui/button";
import { Input, Label, Spinner } from "@/components/ui/primitives";
import { useAuth } from "@/lib/auth";
import { supabase, supabaseConfigured } from "@/lib/supabase";

export default function AuthPage({ mode }: { mode: "login" | "signup" }) {
  const { user } = useAuth();
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from || "/app";
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const isSignup = mode === "signup";

  if (user) return <Navigate to={from} replace />;

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    const { data, error } = isSignup
      ? await supabase.auth.signUp({
          email,
          password,
          options: { data: { full_name: name }, emailRedirectTo: `${window.location.origin}/app` },
        })
      : await supabase.auth.signInWithPassword({ email, password });
    setLoading(false);
    if (error) return setError(error.message);
    if (isSignup && !data.session) setSent(true); // email confirmation required
  };

  // const google = async () => {
  //   setError(null);
  //   const { error } = await supabase.auth.signInWithOAuth({
  //     provider: "google",
  //     options: { redirectTo: `${window.location.origin}${from}` },
  //   });
  //   if (error) setError(error.message);
  // };

  return (
    <div className="flex min-h-screen flex-col">
      <header className="flex items-center justify-between p-4 sm:p-6">
        <Logo />
        <ThemeToggle />
      </header>
      <main className="flex flex-1 items-center justify-center px-4 pb-16">
        <div className="w-full max-w-sm">
          {sent ? (
            <div className="text-center">
              <MailCheck className="mx-auto mb-4 h-10 w-10 text-primary" />
              <h1 className="text-2xl font-semibold tracking-tight">Check your email</h1>
              <p className="mt-2 text-sm text-muted-foreground">
                We sent a confirmation link to <strong className="text-foreground">{email}</strong>. Click it to finish
                signing up.
              </p>
              <Button variant="link" asChild className="mt-4">
                <Link to="/login">
                  <ArrowLeft /> Back to log in
                </Link>
              </Button>
            </div>
          ) : (
            <>
              <h1 className="text-2xl font-semibold tracking-tight">{isSignup ? "Create your account" : "Welcome back"}</h1>
              <p className="mt-1.5 text-sm text-muted-foreground">
                {isSignup ? "Free plan: 2 playlists, 10 hours of video, 50 questions a month." : "Log in to your videos."}
              </p>

              {!supabaseConfigured && (
                <p className="mt-4 rounded-lg border border-warning/40 bg-warning/10 p-3 text-xs text-warning">
                  Supabase isn't configured. Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in frontend/.env.
                </p>
              )}
{/* <a href=""></a> */}
              {/* <Button variant="outline" className="mt-6 w-full" onClick={google} type="button">
                <GoogleIcon /> Continue with Google
              </Button> */}
              <div className="my-5 flex items-center gap-3 text-xs text-muted-foreground">
                <div className="h-px flex-1 bg-border" /> or <div className="h-px flex-1 bg-border" />
              </div>
              <form onSubmit={onSubmit} className="space-y-4">
                {isSignup && (
                  <div className="space-y-1.5">
                    <Label htmlFor="name">Name</Label>
                    <Input id="name" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />
                  </div>
                )}
                <div className="space-y-1.5">
                  <Label htmlFor="email">Email</Label>
                  <Input
                    id="email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    autoComplete="email"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="password">Password</Label>
                  <Input
                    id="password"
                    type="password"
                    required
                    minLength={isSignup ? 8 : undefined}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    autoComplete={isSignup ? "new-password" : "current-password"}
                  />
                </div>
                {error && <p className="text-sm text-destructive">{error}</p>}
                <Button type="submit" className="w-full" disabled={loading}>
                  {loading && <Spinner />}
                  {isSignup ? "Create account" : "Log in"}
                </Button>
              </form>
              <p className="mt-6 text-center text-sm text-muted-foreground">
                {isSignup ? "Already have an account? " : "New here? "}
                <Link to={isSignup ? "/login" : "/signup"} state={location.state} className="font-medium text-primary hover:underline">
                  {isSignup ? "Log in" : "Create a free account"}
                </Link>
              </p>
              {isSignup && (
                <p className="mt-4 text-center text-xs text-muted-foreground">
                  By signing up you agree to the{" "}
                  <Link to="/terms" className="underline">
                    Terms
                  </Link>{" "}
                  and{" "}
                  <Link to="/privacy" className="underline">
                    Privacy policy
                  </Link>
                  .
                </p>
              )}
            </>
          )}
        </div>
      </main>
    </div>
  );
}
