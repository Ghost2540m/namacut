import { redirect } from "next/navigation";
import { ResetPasswordForm } from "@/components/password-recovery-form";
import { getServerSupabase } from "@/lib/supabase/server";

export default async function ResetPasswordPage() {
  const supabase = await getServerSupabase();
  if (!supabase) return <ResetPasswordForm email="" />;
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/forgot-password?expired=1");
  return <ResetPasswordForm email={user.email || ""} />;
}
