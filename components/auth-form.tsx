"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { FormEvent, useState, useSyncExternalStore } from "react";
import { getBrowserSupabase, isSupabaseConfigured } from "@/lib/supabase/client";
import { useLocale } from "@/components/locale-provider";

function subscribeLocation(callback: () => void) {
  window.addEventListener("popstate", callback);
  return () => window.removeEventListener("popstate", callback);
}

function getLocationSearch() { return window.location.search; }
function getServerLocationSearch() { return ""; }

export function AuthForm({ mode }: { mode: "login" | "register" }) {
  const { locale } = useLocale();
  const router = useRouter();
  const fa = locale === "fa";
  const registering = mode === "register";
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<{ type: "error" | "success" | "info"; text: string } | null>(null);
  const configured = isSupabaseConfigured();
  const search = useSyncExternalStore(subscribeLocation, getLocationSearch, getServerLocationSearch);
  const verificationFailed = !registering && new URLSearchParams(search).get("verified") === "0";
  const visibleNotice = notice || (verificationFailed ? {
    type: "error" as const,
    text: fa ? "لینک تأیید نامعتبر یا منقضی شده است. اگر ایمیلت قبلاً تأیید شده، وارد شو؛ برای بازیابی گذرواژه لینک تازه درخواست کن." : "That confirmation link is invalid or expired. Sign in if your email is already confirmed, or request a new password reset link.",
  } : null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setNotice(null);
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const email = String(form.get("email") || "").trim().toLowerCase();
    const password = String(form.get("password") || "");
    const supabase = getBrowserSupabase();
    if (!supabase) {
      setNotice({ type: "info", text: fa ? "اتصال امن ایمیل هنوز پیکربندی نشده است. برای فعال‌سازی، مقدارهای Supabase را در فایل محیطی پروژه تنظیم کن." : "Secure email sign-in is not configured yet. Add your Supabase project values to the local environment to enable it." });
      return;
    }

    setPending(true);
    try {
      if (registering) {
        const username = String(form.get("username") || "").trim().toLowerCase();
        const countryCode = String(form.get("country_code") || "").trim() || null;
        const ageBand = String(form.get("age_band") || "").trim() || null;
        const { data: available, error: usernameError } = await supabase.rpc("is_username_available", { p_username: username });
        if (usernameError) throw usernameError;
        if (!available) {
          setNotice({ type: "error", text: fa ? "این نام کاربری در دسترس نیست؛ یک نام دیگر انتخاب کن." : "That username is unavailable. Please choose another." });
          return;
        }
        const { error } = await supabase.auth.signUp({
          email,
          password,
          options: {
            data: { username, country_code: countryCode, age_band: ageBand },
            emailRedirectTo: `${window.location.origin}/auth/callback`,
          },
        });
        if (error) throw error;
        setNotice({ type: "success", text: fa ? "اگر امکان ثبت‌نام با این ایمیل وجود داشته باشد، لینک تأیید را برایت فرستادیم. ایمیلت را بررسی کن." : "If this email can be registered, we’ve sent a confirmation link. Check your inbox to continue." });
        formElement.reset();
      } else {
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) throw error;
        const next = new URLSearchParams(window.location.search).get("next");
        const safeDestinations = new Set(["/profile", "/workspace", "/blog"]);
        const safeNext = next && safeDestinations.has(next) ? next : "/profile";
        router.replace(safeNext);
        router.refresh();
      }
    } catch {
      setNotice({ type: "error", text: registering ? (fa ? "ثبت‌نام انجام نشد. اطلاعات را بررسی کن یا کمی بعد دوباره تلاش کن." : "We could not complete registration. Check the details or try again shortly.") : (fa ? "ورود انجام نشد. ایمیل و گذرواژه را بررسی کن و دوباره تلاش کن." : "Sign-in failed. Check your email and password, then try again.") });
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="auth-page">
      <aside className="auth-aside">
        <Link className="brand" href="/"><span className="brand-mark"><span /><span /><span /></span><span>nama<span className="brand-accent">cut</span></span></Link>
        <div className="auth-aside-copy"><span>{fa ? "خانهٔ روایت تو" : "YOUR CREATIVE HOME"}</span><h1>{fa ? <>هر قصه،<br />یک قاب تازه.</> : <>Every story<br />starts in a frame.</>}</h1><p>{fa ? "به جمع سازنده‌هایی خوش آمدی که برای ایده‌هایشان وقت می‌گذارند." : "A place for makers who take their ideas seriously."}</p></div>
        <div className="auth-aside-foot">© 2026 NAMACUT · {fa ? "برای قصه‌گوها" : "FOR STORYTELLERS"}</div>
      </aside>
      <section className="auth-main"><div className="auth-form">
        <h2>{registering ? (fa ? "حساب بساز" : "Create your account") : (fa ? "خوش برگشتی" : "Welcome back")}</h2>
        <p>{registering ? (fa ? "یک فضای شخصی برای پروژه‌ها و ایده‌هایت بساز." : "Set up a home for your projects and ideas.") : (fa ? "وارد شو و از جایی که مانده بودی ادامه بده." : "Sign in and pick up where you left off.")}</p>
        {!configured && <div className="form-info">{fa ? "ورود ایمیلی بعد از اتصال پروژهٔ Supabase فعال می‌شود." : "Email authentication will activate when a Supabase project is connected."}</div>}
        <form className="form-fields" onSubmit={handleSubmit}>
          {registering && <div className="form-field"><label htmlFor="username">{fa ? "نام کاربری" : "Username"}</label><input id="username" name="username" autoComplete="username" minLength={3} maxLength={24} pattern="[A-Za-z0-9_]{3,24}" placeholder={fa ? "مثلاً: film_maker" : "e.g. film_maker"} required aria-describedby="username-hint" /><small className="form-hint" id="username-hint">{fa ? "۳ تا ۲۴ حرف انگلیسی، عدد یا زیرخط" : "3–24 letters, numbers, or underscores"}</small></div>}
          <div className="form-field"><label htmlFor="email">{fa ? "ایمیل" : "Email address"}</label><input id="email" name="email" type="email" autoComplete="email" placeholder="you@example.com" required /></div>
          {registering && <div className="field-row">
            <div className="form-field"><label htmlFor="country_code">{fa ? "کشور (اختیاری)" : "Country (optional)"}</label><select id="country_code" name="country_code" defaultValue=""><option value="">{fa ? "انتخاب نکن" : "Prefer not to say"}</option><option value="IR">{fa ? "ایران" : "Iran"}</option><option value="US">{fa ? "ایالات متحده" : "United States"}</option><option value="GB">{fa ? "بریتانیا" : "United Kingdom"}</option><option value="DE">{fa ? "آلمان" : "Germany"}</option><option value="TR">{fa ? "ترکیه" : "Türkiye"}</option><option value="OTHER">{fa ? "کشور دیگر" : "Other"}</option></select></div>
            <div className="form-field"><label htmlFor="age_band">{fa ? "بازهٔ سنی (اختیاری)" : "Age range (optional)"}</label><select id="age_band" name="age_band" defaultValue=""><option value="">{fa ? "انتخاب نکن" : "Prefer not to say"}</option><option value="18-24">18–24</option><option value="25-34">25–34</option><option value="35-44">35–44</option><option value="45+">45+</option></select></div>
          </div>}
          <div className="form-field"><label htmlFor="password">{fa ? "گذرواژه" : "Password"}</label><input id="password" name="password" type="password" autoComplete={registering ? "new-password" : "current-password"} minLength={registering ? 10 : 1} placeholder={registering ? (fa ? "حداقل ۱۰ نویسه" : "At least 10 characters") : "••••••••••"} required /></div>
          {registering && <small className="form-hint">{fa ? "کشور و بازهٔ سنی اختیاری‌اند و می‌توانی بعداً از پروفایلت تغییرشان بدهی." : "Country and age range are optional and can be changed in your profile."}</small>}
          {visibleNotice && <p className={`form-${visibleNotice.type}`} role="status" aria-live="polite">{visibleNotice.text}</p>}
          <button className="button button-primary auth-submit" type="submit" disabled={pending || !configured}>{pending ? (fa ? "کمی صبر کن…" : "Please wait…") : (registering ? (fa ? "ساخت حساب" : "Create account") : (fa ? "ورود امن" : "Sign in securely"))}<span>↗</span></button>
        </form>
        {!registering && <div className="auth-switch"><Link href="/forgot-password">{fa ? "گذرواژه‌ات را فراموش کرده‌ای؟" : "Forgot your password?"}</Link></div>}
        <div className="auth-switch">{registering ? (fa ? "از قبل حساب داری؟ " : "Already have an account? ") : (fa ? "هنوز حساب نداری؟ " : "New to NamaCut? ")}<Link href={registering ? "/login" : "/register"}>{registering ? (fa ? "وارد شو" : "Sign in") : (fa ? "حساب بساز" : "Create an account")}</Link></div>
        <div className="auth-legal">{fa ? <>با ادامه‌دادن، <Link href="/terms">شرایط استفادهٔ نسخهٔ آزمایشی</Link> و <Link href="/privacy">اطلاعیهٔ حریم خصوصی</Link> نماکات را می‌پذیری.</> : <>By continuing, you accept NamaCut’s <Link href="/terms">beta terms of use</Link> and <Link href="/privacy">privacy notice</Link>.</>}</div>
      </div></section>
    </div>
  );
}
