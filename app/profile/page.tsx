import Link from "next/link";
import { redirect } from "next/navigation";
import { ProfileForm } from "@/components/profile-form";
import { getServerSupabase } from "@/lib/supabase/server";

export default async function ProfilePage() {
  const supabase = await getServerSupabase();
  if (!supabase) return <div className="profile-wrap"><h1>NamaCut</h1><p>Profile and account services will be available after connecting Supabase.</p><Link className="button button-dark" href="/login">Sign in</Link></div>;
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login?next=%2Fprofile");
  const [{ data: privateProfile }, { data: publicProfile }] = await Promise.all([
    supabase.from("profiles").select("country_code,age_band").eq("id", user.id).maybeSingle(),
    supabase.from("public_profiles").select("username").eq("id", user.id).maybeSingle(),
  ]);
  const profile = {
    username: publicProfile?.username || String(user.user_metadata.username || ""),
    country_code: privateProfile?.country_code || null,
    age_band: privateProfile?.age_band || null,
  };
  return <ProfileForm email={user.email || ""} initialProfile={profile} />;
}
