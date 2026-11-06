import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";
import { z } from "zod";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { getAuthCallbackUrl } from "@/lib/auth-origin";

export const authSearchSchema = z.object({
  mode: z
    .enum(["signin", "signup", "login"])
    .optional()
    .transform((val) => (val === "login" ? ("signin" as const) : val)),
});

export const Route = createFileRoute("/auth")({
  validateSearch: authSearchSchema,
  head: () => ({
    meta: [
      { title: "Sign in — CADELYT" },
      { name: "description", content: "Sign in or create your CADELYT account." },
      { property: "og:title", content: "Sign in — CADELYT" },
      { property: "og:description", content: "Access your CADELYT watchlist." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: AuthPage,
});

function AuthPage() {
  const { mode } = Route.useSearch();
  const signup = mode === "signup";
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    const res = signup
      ? await supabase.auth.signUp({ email, password, options: { emailRedirectTo: getAuthCallbackUrl() } })
      : await supabase.auth.signInWithPassword({ email, password });
    setBusy(false);
    if (res.error) {
      toast.error(res.error.message);
      return;
    }
    if (signup && !res.data.session) {
      // Supabase returns an empty identities array when the user already exists to protect against enumeration
      if (res.data.user && (!res.data.user.identities || res.data.user.identities.length === 0)) {
        toast.error("An account with this email already exists. Please sign in or reset your password.");
        navigate({ to: "/auth", search: { mode: "signin" } });
        return;
      }
      toast.success("Check your email to confirm your account.");
      return;
    }
    navigate({ to: "/dashboard" });
  }

  async function google() {
    const { error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: getAuthCallbackUrl() },
    });
    if (error) {
      if (error.message?.includes("not enabled")) {
        toast.error("Google sign-in is not enabled in Supabase settings. Please sign in with email and password.");
      } else {
        toast.error("Google sign-in failed: " + error.message);
      }
    }
  }

  async function reset() {
    if (!email) {
      toast.error("Enter your email first.");
      return;
    }
    const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: getAuthCallbackUrl() });
    if (error) toast.error(error.message);
    else toast.success("Password reset email sent. Check your inbox.");
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-6">
      <div className="surface rise w-full max-w-sm p-8">
        <Link to="/" className="text-[15px] font-semibold tracking-[0.18em]">CADELYT</Link>
        <h1 className="mt-6 text-2xl font-semibold">{signup ? "Create your account" : "Welcome back"}</h1>
        <form onSubmit={submit} className="mt-6 space-y-4">
          <div><Label htmlFor="email">Email</Label><Input id="email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} className="mt-1.5" /></div>
          <div><Label htmlFor="pw">Password</Label><Input id="pw" type="password" required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} className="mt-1.5" /></div>
          <Button type="submit" disabled={busy} className="press w-full">{signup ? "Create account" : "Sign in"}</Button>
        </form>
        <Button variant="outline" onClick={google} className="press mt-3 w-full">Continue with Google</Button>
        <div className="mt-6 flex justify-between text-sm text-muted-foreground">
          <Link to="/auth" search={{ mode: signup ? "signin" : "signup" }} className="hover:text-foreground">
            {signup ? "Have an account? Sign in" : "New here? Create account"}
          </Link>
          {!signup && <button onClick={reset} className="hover:text-foreground">Forgot password</button>}
        </div>
      </div>
    </div>
  );
}
