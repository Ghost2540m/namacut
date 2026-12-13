"use client";

import Link from "next/link";
import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import { useLocale } from "@/components/locale-provider";
import { getBrowserSupabase, isSupabaseConfigured } from "@/lib/supabase/client";

export function ForgotPasswordForm({ expired = false }: { expired?: boolean }) {
  const { locale } = useLocale();
  const fa = locale === "fa";
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<{ type: "success" | "error" | "info"; text: string } | null>(null);
  const configured = isSupabaseConfigured();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setMessage(null);
    const email = String(new FormData(event.currentTarget).get("email") || "").trim().toLowerCase();
    const supabase = getBrowserSupabase();
    if (!supabase) {
      setMessage({ type: "info", text: fa ? "اتصال امن ایمیل هنوز پیکربندی نشده است." : "Secure email is not configured yet." });
      return;
    }
    setPending(true);
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: `${window.location.origin}/auth/callback?next=%2Freset-password`,
      });
      if (error) throw error;
      setMessage({ type: "success", text: fa ? "اگر حسابی با این ایمیل وجود داشته باشد، لینک امن بازیابی برایت ارسال می‌شود." : "If an account exists for this address, a secure reset link is on its way." });
    } catch {
      setMessage({ type: "error", text: fa ? "درخواست ارسال نشد. ایمیل را بررسی کن و کمی بعد دوباره تلاش کن." : "We could not send the request. Check the address and try again shortly." });
    } finally {
      setPending(false);
    }
  }

  return <RecoveryLayout fa={fa} title={fa ? "بازیابی گذرواژه" : "Reset your password"} description={fa ? "ایمیل حسابت را وارد کن تا لینک امن بازیابی برایت بفرستیم." : "Enter your account email and we’ll send a secure reset link."}>
    {!configured && <p className="form-info">{fa ? "بازیابی ایمیلی پس از اتصال Supabase فعال می‌شود." : "Email recovery will activate when Supabase is connected."}</p>}
    <form className="form-fields" onSubmit={submit}><div className="form-field"><label htmlFor="recovery-email">{fa ? "ایمیل" : "Email address"}</label><input id="recovery-email" type="email" name="email" autoComplete="email" placeholder="you@example.com" required /></div>{(message || (expired ? { type: "info" as const, text: fa ? "لینک بازیابی نامعتبر یا منقضی شده است؛ یک لینک تازه درخواست کن." : "That reset link is invalid or expired. Request a new one." } : null)) && <p className={`form-${(message || { type: "info" }).type}`} role="status" aria-live="polite">{(message || { type: "info", text: fa ? "لینک بازیابی نامعتبر یا منقضی شده است؛ یک لینک تازه درخواست کن." : "That reset link is invalid or expired. Request a new one." }).text}</p>}<button className="button button-primary auth-submit" type="submit" disabled={pending || !configured}>{pending ? (fa ? "در حال ارسال…" : "Sending…") : (fa ? "ارسال لینک بازیابی" : "Send reset link")}<span>↗</span></button></form>
    <div className="auth-switch"><Link href="/login">{fa ? "بازگشت به ورود" : "Back to sign in"}</Link></div>
  </RecoveryLayout>;
}

export function ResetPasswordForm({ email }: { email: string }) {
  const { locale } = useLocale();
  const fa = locale === "fa";
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const configured = isSupabaseConfigured();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setMessage(null);
    if (pending) return;
    const form = new FormData(event.currentTarget);
    const password = String(form.get("password") || "");
    const confirm = String(form.get("confirm") || "");
    if (password !== confirm) {
      setMessage({ type: "error", text: fa ? "دو گذرواژه با هم یکسان نیستند." : "The two passwords do not match." });
      return;
    }
    const supabase = getBrowserSupabase();
    if (!supabase) {
      setMessage({ type: "error", text: fa ? "اتصال حساب آماده نیست. پس از فعال‌شدن اتصال، یک لینک تازه درخواست کن." : "Account connection is unavailable. Request a new link once it is restored." });
      return;
    }
    setPending(true);
    try {
      const { error } = await supabase.auth.updateUser({ password });
      if (error) throw error;
      setMessage({ type: "success", text: fa ? "گذرواژه عوض شد. در حال بازگشت به پروفایل…" : "Password updated. Taking you to your profile…" });
      router.replace("/profile");
      router.refresh();
    } catch {
      setMessage({ type: "error", text: fa ? "گذرواژه به‌روزرسانی نشد. لینک شاید منقضی شده باشد؛ دوباره درخواست لینک بده." : "The password was not updated. The link may have expired; request a new one." });
    } finally {
      setPending(false);
    }
  }

  return <RecoveryLayout fa={fa} title={fa ? "گذرواژهٔ تازه" : "Choose a new password"} description={fa ? `گذرواژهٔ تازه‌ای برای ${email} بساز.` : `Create a new password for ${email}.`}>
    {!configured && <p className="form-info">{fa ? "بازیابی ایمیلی پس از اتصال Supabase فعال می‌شود." : "Email recovery will activate when Supabase is connected."}</p>}
    <form className="form-fields" onSubmit={submit}><div className="form-field"><label htmlFor="new-password">{fa ? "گذرواژهٔ جدید" : "New password"}</label><input id="new-password" type="password" name="password" autoComplete="new-password" minLength={10} required aria-describedby="password-hint" /><small className="form-hint" id="password-hint">{fa ? "حداقل ۱۰ نویسه؛ گذرواژه‌گردان مرورگر قابل استفاده است." : "At least 10 characters. Password managers are supported."}</small></div><div className="form-field"><label htmlFor="confirm-password">{fa ? "تکرار گذرواژه" : "Confirm password"}</label><input id="confirm-password" type="password" name="confirm" autoComplete="new-password" minLength={10} required /></div>{message && <p className={`form-${message.type}`} role="status" aria-live="polite">{message.text}</p>}<button className="button button-primary auth-submit" type="submit" disabled={pending || !configured}>{pending ? (fa ? "در حال ذخیره…" : "Saving…") : (fa ? "ثبت گذرواژهٔ جدید" : "Save new password")}<span>↗</span></button></form>
    <div className="auth-switch"><Link href="/forgot-password">{fa ? "درخواست لینک تازه" : "Request a new reset link"}</Link></div>
  </RecoveryLayout>;
}

function RecoveryLayout({ children, fa, title, description }: { children: React.ReactNode; fa: boolean; title: string; description: string }) {
  return <div className="auth-page"><aside className="auth-aside"><Link className="brand" href="/"><span className="brand-mark"><span /><span /><span /></span><span>nama<span className="brand-accent">cut</span></span></Link><div className="auth-aside-copy"><span>{fa ? "خانهٔ روایت تو" : "YOUR CREATIVE HOME"}</span><h1>{fa ? <>هر قصه،<br />یک قاب تازه.</> : <>Every story<br />starts in a frame.</>}</h1><p>{fa ? "حسابت را امن نگه دار و با خیال راحت به قصه‌ات برگرد." : "Keep your account safe and get back to your story."}</p></div><div className="auth-aside-foot">© 2026 NAMACUT · {fa ? "برای قصه‌گوها" : "FOR STORYTELLERS"}</div></aside><section className="auth-main"><div className="auth-form"><h2>{title}</h2><p>{description}</p>{children}</div></section></div>;
}
