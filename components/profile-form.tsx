"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLocale } from "@/components/locale-provider";
import { getBrowserSupabase } from "@/lib/supabase/client";
import "./community.css";

type Profile = { username: string; country_code: string | null; age_band: string | null };

export function ProfileForm({ email, initialProfile }: { email: string; initialProfile: Profile }) {
  const { locale } = useLocale();
  const router = useRouter();
  const fa = locale === "fa";
  const [profile, setProfile] = useState(initialProfile);
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const supabase = getBrowserSupabase();

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setMessage("");
    if (!supabase) { setMessage(fa ? "اتصال پایگاه داده آماده نیست." : "Database connection is not available."); return; }
    const form = new FormData(event.currentTarget);
    const username = String(form.get("username") || "").trim().toLowerCase();
    const country_code = String(form.get("country_code") || "") || null;
    const age_band = String(form.get("age_band") || "") || null;
    setSaving(true);
    try {
      const { error } = await supabase.rpc("update_my_profile", { p_username: username, p_country_code: country_code, p_age_band: age_band });
      if (error) throw error;
      setProfile({ username, country_code, age_band });
      setMessage(fa ? "تغییرات ذخیره شد." : "Your changes have been saved.");
    } catch {
      setMessage(fa ? "ذخیره نشد. اتصال را بررسی کن؛ شاید این نام کاربری قبلاً انتخاب شده باشد." : "Changes were not saved. Check your connection; this username may already be taken.");
    } finally {
      setSaving(false);
    }
  }

  async function signOut() {
    if (signingOut) return;
    setSigningOut(true);
    try {
      if (supabase) {
        const { error } = await supabase.auth.signOut();
        if (error) throw error;
      }
      router.replace("/");
      router.refresh();
    } catch {
      setMessage(fa ? "خروج انجام نشد. دوباره تلاش کن." : "Could not sign out. Please try again.");
    } finally {
      setSigningOut(false);
    }
  }

  return <div className="profile-wrap"><div className="profile-head"><div className="profile-avatar">{(profile.username || email).slice(0,1).toLocaleUpperCase()}</div><div><h1>{profile.username || (fa ? "پروفایل من" : "My profile")}</h1><p>{email}</p></div></div><div className="profile-columns"><nav className="profile-menu"><a className="active" href="#profile-details">{fa ? "اطلاعات پروفایل" : "Profile details"}</a><a href="#my-stories">{fa ? "نوشته‌های من" : "My stories"}</a><Link href="/workspace">{fa ? "میز تدوین" : "Editing workspace"}</Link><button className="topic-tab" disabled={signingOut} onClick={() => void signOut()}>{signingOut ? (fa ? "در حال خروج…" : "Signing out…") : (fa ? "خروج از حساب" : "Sign out")}</button></nav><section className="profile-panel" id="profile-details"><h2>{fa ? "حساب و پروفایل" : "Account & profile"}</h2><p>{fa ? "اطلاعات پایه‌ات را مدیریت کن. کشور و بازهٔ سنی اختیاری هستند." : "Manage your basic details. Country and age range are optional."}</p><form className="profile-form" onSubmit={save}><div className="form-field"><label htmlFor="profile-email">{fa ? "ایمیل حساب" : "Account email"}</label><input id="profile-email" value={email} readOnly /></div><div className="form-field"><label htmlFor="profile-username">{fa ? "نام کاربری" : "Username"}</label><input id="profile-username" name="username" defaultValue={profile.username} minLength={3} maxLength={24} pattern="[A-Za-z0-9_]{3,24}" required /></div><div className="field-row"><div className="form-field"><label htmlFor="profile-country">{fa ? "کشور (اختیاری)" : "Country (optional)"}</label><select id="profile-country" name="country_code" defaultValue={profile.country_code || ""}><option value="">{fa ? "انتخاب نکن" : "Prefer not to say"}</option><option value="IR">{fa ? "ایران" : "Iran"}</option><option value="US">{fa ? "ایالات متحده" : "United States"}</option><option value="GB">{fa ? "بریتانیا" : "United Kingdom"}</option><option value="DE">{fa ? "آلمان" : "Germany"}</option><option value="TR">{fa ? "ترکیه" : "Türkiye"}</option><option value="OTHER">{fa ? "کشور دیگر" : "Other"}</option></select></div><div className="form-field"><label htmlFor="profile-age">{fa ? "بازهٔ سنی (اختیاری)" : "Age range (optional)"}</label><select id="profile-age" name="age_band" defaultValue={profile.age_band || ""}><option value="">{fa ? "انتخاب نکن" : "Prefer not to say"}</option><option value="18-24">18–24</option><option value="25-34">25–34</option><option value="35-44">35–44</option><option value="45+">45+</option></select></div></div><button className="button button-dark" type="submit" disabled={saving}>{saving ? (fa ? "در حال ذخیره…" : "Saving…") : (fa ? "ذخیرهٔ تغییرات" : "Save changes")}</button></form>{message && <div className="profile-status form-info" role="status">{message}</div>}<MyStories fa={fa} /></section></div></div>;
}

type Category = "editing" | "color" | "storytelling" | "resources";
type Story = { id: string; title: string; body: string; category: Category; created_at: string };
const STORY_FIELDS = "id,title,body,category,created_at";
const STORY_PAGE_SIZE = 10;

function MyStories({ fa }: { fa: boolean }) {
  const supabase = getBrowserSupabase();
  const [stories, setStories] = useState<Story[]>([]);
  const [loading, setLoading] = useState(Boolean(supabase));
  const [error, setError] = useState(false);
  const [message, setMessage] = useState("");
  const [hasMore, setHasMore] = useState(false);
  const [authorId, setAuthorId] = useState<string | null>(null);
  const [editing, setEditing] = useState<Story | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const offset = useRef(0);
  const names: Record<Category, string> = fa
    ? { editing: "تدوین", color: "رنگ و نور", storytelling: "روایت", resources: "منابع" }
    : { editing: "Editing", color: "Color & light", storytelling: "Storytelling", resources: "Resources" };

  useEffect(() => {
    if (!supabase) return;
    let active = true;
    void (async () => {
      try {
        const { data: auth, error: authError } = await supabase.auth.getUser();
        if (authError || !auth.user) throw new Error("not-authenticated");
        const { data, error: readError } = await supabase.from("community_posts").select(STORY_FIELDS)
          .eq("author_id", auth.user.id).order("created_at", { ascending: false })
          .order("id", { ascending: false }).range(0, STORY_PAGE_SIZE);
        if (readError) throw readError;
        if (!active) return;
        setAuthorId(auth.user.id);
        setStories((data || []).slice(0, STORY_PAGE_SIZE) as Story[]);
        offset.current = Math.min(data?.length || 0, STORY_PAGE_SIZE);
        setHasMore((data?.length || 0) > STORY_PAGE_SIZE);
      } catch {
        if (active) setError(true);
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, [supabase]);

  async function loadMore() {
    if (!supabase || !authorId || loading) return;
    setLoading(true); setError(false);
    try {
      const { data, error: readError } = await supabase.from("community_posts").select(STORY_FIELDS)
        .eq("author_id", authorId).order("created_at", { ascending: false })
        .order("id", { ascending: false }).range(offset.current, offset.current + STORY_PAGE_SIZE);
      if (readError) throw readError;
      const next = (data || []).slice(0, STORY_PAGE_SIZE) as Story[];
      setStories((current) => [...current, ...next.filter((story) => !current.some((item) => item.id === story.id))]);
      offset.current += next.length;
      setHasMore((data?.length || 0) > STORY_PAGE_SIZE);
    } catch { setError(true); } finally { setLoading(false); }
  }

  async function saveStory(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase || !editing || !authorId || busy || loading) return;
    const form = new FormData(event.currentTarget);
    const title = String(form.get("title") || "").trim();
    const body = String(form.get("body") || "").trim();
    const category = String(form.get("category")) as Category;
    if (title.length < 8 || body.length < 20) {
      setMessage(fa ? "عنوان دست‌کم ۸ و متن دست‌کم ۲۰ نویسه داشته باشد." : "Use at least 8 characters for the title and 20 for the post.");
      return;
    }
    setBusy(editing.id); setMessage("");
    try {
      const { data, error: writeError } = await supabase.from("community_posts")
        .update({ title, body, category, updated_at: new Date().toISOString() })
        .eq("id", editing.id).eq("author_id", authorId).select(STORY_FIELDS).single();
      if (writeError || !data) throw writeError || new Error("not-saved");
      setStories((current) => current.map((story) => story.id === editing.id ? data as Story : story));
      setEditing(null);
      setMessage(fa ? "نوشته به‌روز شد." : "Your post has been updated.");
    } catch {
      setMessage(fa ? "ذخیره نشد. اتصال و ورود به حساب را بررسی کن." : "Your post was not saved. Check your connection and sign-in status.");
    } finally { setBusy(null); }
  }

  async function deleteStory(story: Story) {
    if (!supabase || !authorId || busy || loading) return;
    if (!window.confirm(fa ? "این نوشته برای همیشه حذف شود؟" : "Permanently delete this post?")) return;
    setBusy(story.id); setMessage("");
    try {
      const { data, error: writeError } = await supabase.from("community_posts").delete()
        .eq("id", story.id).eq("author_id", authorId).select("id").single();
      if (writeError || !data) throw writeError || new Error("not-deleted");
      setStories((current) => current.filter((item) => item.id !== story.id));
      offset.current = Math.max(0, offset.current - 1);
      if (editing?.id === story.id) setEditing(null);
      setMessage(fa ? "نوشته حذف شد." : "Your post has been deleted.");
    } catch {
      setMessage(fa ? "حذف انجام نشد. دوباره تلاش کن." : "Your post could not be deleted. Try again.");
    } finally { setBusy(null); }
  }

  return <section className="profile-projects my-stories" id="my-stories" aria-labelledby="my-stories-heading">
    <div className="community-section-head"><h3 id="my-stories-heading">{fa ? "نوشته‌های من" : "My stories"}</h3><Link href="/blog">{fa ? "نوشتن مطلب تازه ↗" : "Write a new post ↗"}</Link></div>
    {error && <p className="form-error" role="alert">{fa ? "نوشته‌ها دریافت نشدند. صفحه را تازه کن یا دوباره تلاش کن." : "Could not load your posts. Refresh the page or try again."}</p>}
    {message && <p className="form-info" role="status">{message}</p>}
    {!loading && !error && stories.length === 0 && <p>{fa ? "هنوز نوشته‌ای منتشر نکرده‌ای. اولین تجربه‌ات را با سازندگان قسمت کن." : "You have not published a post yet. Share your first creative lesson."}</p>}
    {stories.map((story) => <article className="my-story" key={story.id}>
      {editing?.id === story.id ? <form className="form-fields story-edit-form" onSubmit={saveStory}>
        <div className="form-field"><label htmlFor={"story-title-" + story.id}>{fa ? "عنوان" : "Title"}</label><input id={"story-title-" + story.id} name="title" defaultValue={story.title} minLength={8} maxLength={140} required autoFocus /></div>
        <div className="form-field"><label htmlFor={"story-category-" + story.id}>{fa ? "موضوع" : "Topic"}</label><select id={"story-category-" + story.id} name="category" defaultValue={story.category}>{(Object.keys(names) as Category[]).map((item) => <option key={item} value={item}>{names[item]}</option>)}</select></div>
        <div className="form-field"><label htmlFor={"story-body-" + story.id}>{fa ? "متن نوشته" : "Post"}</label><textarea id={"story-body-" + story.id} name="body" defaultValue={story.body} minLength={20} maxLength={6000} required /></div>
        <div className="story-actions"><button className="button button-dark" disabled={Boolean(busy)} type="submit">{busy ? (fa ? "در حال ذخیره…" : "Saving…") : (fa ? "ذخیرهٔ نوشته" : "Save post")}</button><button className="community-action" type="button" disabled={Boolean(busy)} onClick={() => setEditing(null)}>{fa ? "انصراف" : "Cancel"}</button></div>
      </form> : <>
        <span className="post-category">{names[story.category]}</span><h4>{story.title}</h4><p className="my-story-excerpt">{story.body}</p>
        <div className="story-actions"><span className="story-date">{new Intl.DateTimeFormat(fa ? "fa-IR" : "en-US", { dateStyle: "medium" }).format(new Date(story.created_at))}</span><button className="community-action" disabled={Boolean(busy)} onClick={() => { setEditing(story); setMessage(""); }}>{fa ? "ویرایش" : "Edit"}</button><button className="community-action community-action-danger" disabled={Boolean(busy)} onClick={() => void deleteStory(story)}>{busy === story.id ? (fa ? "در حال حذف…" : "Deleting…") : (fa ? "حذف" : "Delete")}</button></div>
      </>}
    </article>)}
    {loading && <p role="status">{fa ? "در حال دریافت نوشته‌ها…" : "Loading your posts…"}</p>}
    {hasMore && <button className="community-action" disabled={loading || Boolean(busy)} onClick={() => void loadMore()}>{fa ? "نوشته‌های بیشتر" : "Load more posts"}</button>}
  </section>;
}
