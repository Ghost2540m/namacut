import { NextResponse } from "next/server";
import { getServerSupabase } from "@/lib/supabase/server";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const next = url.searchParams.get("next");
  const destination = next && ["/profile", "/workspace", "/reset-password"].includes(next) ? next : "/profile";
  try {
    const supabase = await getServerSupabase();
    if (code && supabase) {
      const { error } = await supabase.auth.exchangeCodeForSession(code);
      if (!error) return NextResponse.redirect(new URL(destination, url.origin));
    }
  } catch {
    // Expired links and transient transport failures return an actionable page.
  }
  const failureDestination = destination === "/reset-password" ? "/forgot-password?expired=1" : "/login?verified=0";
  return NextResponse.redirect(new URL(failureDestination, url.origin));
}
