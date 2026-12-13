import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { getServerSupabase } from "@/lib/supabase/server";
import { WorkspaceGate } from "@/components/workspace-gate";

export default async function WorkspacePage() {
  const userAgent = (await headers()).get("user-agent") || "";
  const phoneHint = /iPhone|iPod|Android.*Mobile|Windows Phone/i.test(userAgent);
  const supabase = await getServerSupabase();
  if (!supabase) return <WorkspaceGate configured={false} phoneHint={phoneHint} />;
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login?next=%2Fworkspace");
  return <WorkspaceGate configured phoneHint={phoneHint} />;
}
