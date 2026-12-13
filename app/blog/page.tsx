"use client";

import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useLocale } from "@/components/locale-provider";
import { getBrowserSupabase } from "@/lib/supabase/client";
import Link from "next/link";
import "@/components/community.css";

type Category = "editing" | "color" | "storytelling" | "resources";
type JournalPost = { id: string; title: string; body: string; category: Category; score: number; created_at: string; public_profiles?: { username: string } | null; editorial?: boolean; image: string };

const editorial: JournalPost[] = [
  { id: "editorial-1", title: "چطور یک ویدیوی سه‌دقیقه‌ای را با یک نمای ساده شروع کنیم؟", body: "پیش از آن‌که سراغ افکت‌ها بروی، از خودت بپرس مخاطب باید در پنج ثانیهٔ اول چه حسی بگیرد.", category: "storytelling", score: 0, created_at: "2026-11-19", editorial: true, image: "https://images.unsplash.com/photo-1470770841072-f978cf4d019e?auto=format&fit=crop&w=700&q=82" },
  { id: "editorial-2", title: "سه حرکت کوچک برای ریتم بهتر در ویدیوهای کوتاه", body: "کات روی حرکت، مکثی که به‌موقع می‌رسد و یک صدای تمیز، گاهی از ده ترنزیشن بیشتر کار می‌کنند.", category: "editing", score: 0, created_at: "2026-11-16", editorial: true, image: "https://images.unsplash.com/photo-1500530855697-b586d89ba3ee?auto=format&fit=crop&w=700&q=82" },
  { id: "editorial-3", title: "یک پالت رنگ، سه حال‌وهوای متفاوت", body: "همان نور و همان لوکیشن؛ سه نگاه به رنگ که مسیر احساسی هر صحنه را کاملاً عوض می‌کند.", category: "color", score: 0, created_at: "2026-11-12", editorial: true, image: "https://images.unsplash.com/photo-1500534623283-312aade485b7?auto=format&fit=crop&w=700&q=82" },
  { id: "editorial-4", title: "برای اولین پروژهٔ مستندت چه چیزهایی را از قبل آماده کنی؟", body: "از نسخهٔ پشتیبان فایل‌ها تا برچسب‌گذاری نماها؛ چند عادت ساده می‌تواند روزهای تدوین را نجات دهد.", category: "resources", score: 0, created_at: "2026-11-07", editorial: true, image: "https://images.unsplash.com/photo-1531058020387-3be344556be6?auto=format&fit=crop&w=700&q=82" },
];

const categories: Category[] = ["editing", "color", "storytelling", "resources"];

const PAGE_SIZE = 12;
const POST_FIELDS = "id,title,body,category,score,created_at,public_profiles(username)";
type PostDraft = { title: string; body: string; category: Category };

function addImage(post: unknown): JournalPost {
  const row = post as Omit<JournalPost, "image" | "public_profiles"> & { public_profiles?: { username: string } | { username: string }[] | null };
  return {
    ...row,
    public_profiles: Array.isArray(row.public_profiles) ? row.public_profiles[0] || null : row.public_profiles,
    image: editorial.find((item) => item.category === row.category)?.image || editorial[0].image,
  };
}

export default function BlogPage() {
  const { locale } = useLocale();
  const fa = locale === "fa";
  const router = useRouter();
  const supabase = getBrowserSupabase();
  const [posts, setPosts] = useState<JournalPost[]>([]);
  const [category, setCategory] = useState<Category | "all">("all");
  const [composeOpen, setComposeOpen] = useState(false);
  const [currentUser, setCurrentUser] = useState<string | null>(null);
  const [loading, setLoading] = useState(Boolean(supabase));
  const [hasMore, setHasMore] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [actionError, setActionError] = useState("");
  const [revision, setRevision] = useState(0);
  const [busyVotes, setBusyVotes] = useState<Set<string>>(new Set());
  const [votes, setVotes] = useState<Record<string, number>>({});
  const offset = useRef(0);
  const requestId = useRef(0);
  const voting = useRef(new Set<string>());

  useEffect(() => {
    if (!supabase) return;
    let active = true;
    void supabase.auth.getUser().then(({ data }) => {
      if (active) setCurrentUser(data.user?.id || null);
    }).catch(() => { /* Reading the public journal does not require a session. */ });
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      if (active) setCurrentUser(session?.user.id || null);
    });
    return () => { active = false; subscription.unsubscribe(); };
  }, [supabase]);

  useEffect(() => {
    if (!supabase) return;
    const generation = ++requestId.current;
    void (async () => {
      try {
        let query = supabase.from("community_posts").select(POST_FIELDS)
          .order("created_at", { ascending: false }).order("id", { ascending: false }).range(0, PAGE_SIZE);
        if (category !== "all") query = query.eq("category", category);
        const { data, error } = await query;
        if (generation !== requestId.current) return;
        if (error) throw error;
        setPosts((data || []).slice(0, PAGE_SIZE).map(addImage));
        offset.current = Math.min(data?.length || 0, PAGE_SIZE);
        setHasMore((data?.length || 0) > PAGE_SIZE);
        setLoadError(false);
      } catch {
        if (generation === requestId.current) setLoadError(true);
      } finally {
        if (generation === requestId.current) setLoading(false);
      }
    })();
    return () => { requestId.current += 1; };
  }, [category, revision, supabase]);

  const postIdsKey = posts.map((post) => post.id).join(",");
  useEffect(() => {
    if (!supabase || !currentUser || !postIdsKey) return;
    const postIds = postIdsKey.split(",");
    let active = true;
    void (async () => {
      try {
        const { data, error } = await supabase.from("community_votes").select("post_id,value")
          .eq("user_id", currentUser).in("post_id", postIds);
        if (!error && active) setVotes(Object.fromEntries((data || []).map((vote) => [vote.post_id, vote.value])));
      } catch { /* A vote can still be submitted when reading vote markers fails. */ }
    })();
    return () => { active = false; };
  }, [supabase, currentUser, postIdsKey]);

  const visiblePosts = useMemo(() => [
    ...editorial.filter((post) => category === "all" || post.category === category),
    ...posts,
  ], [posts, category]);

  function selectCategory(value: Category | "all") {
    if (value === category) return;
    requestId.current += 1;
    setPosts([]); setHasMore(false); setLoadError(false); setActionError("");
    setLoading(Boolean(supabase)); offset.current = 0;
    setCategory(value);
  }

  async function loadMore() {
    if (!supabase || loading) return;
    const generation = requestId.current;
    setLoading(true); setLoadError(false);
    try {
      let query = supabase.from("community_posts").select(POST_FIELDS)
        .order("created_at", { ascending: false }).order("id", { ascending: false })
        .range(offset.current, offset.current + PAGE_SIZE);
      if (category !== "all") query = query.eq("category", category);
      const { data, error } = await query;
      if (generation !== requestId.current) return;
      if (error) throw error;
      const next = (data || []).slice(0, PAGE_SIZE).map(addImage);
      setPosts((current) => [...current, ...next.filter((post) => !current.some((item) => item.id === post.id))]);
      offset.current += next.length;
      setHasMore((data?.length || 0) > PAGE_SIZE);
    } catch {
      if (generation === requestId.current) setLoadError(true);
    } finally {
      if (generation === requestId.current) setLoading(false);
    }
  }

  async function vote(post: JournalPost, value: -1 | 1) {
    if (post.editorial || voting.current.has(post.id)) return;
    if (!supabase || !currentUser) { router.push("/login?next=%2Fblog"); return; }
    voting.current.add(post.id);
    setBusyVotes(new Set(voting.current)); setActionError("");
    try {
      const { data, error } = await supabase.rpc("cast_community_vote", { p_post_id: post.id, p_value: value });
      if (error || typeof data !== "number") throw error || new Error("vote-failed");
      setPosts((current) => current.map((item) => item.id === post.id ? { ...item, score: data } : item));
      setVotes((current) => ({ ...current, [post.id]: current[post.id] === value ? 0 : value }));
    } catch {
      setActionError(fa ? "رأی ثبت نشد. اتصال و ورود به حساب را بررسی کن و دوباره تلاش کن." : "Your vote was not saved. Check your connection and sign-in status, then try again.");
    } finally {
      voting.current.delete(post.id);
      setBusyVotes(new Set(voting.current));
    }
  }

  async function publish(draft: PostDraft) {
    if (!supabase || !currentUser) throw new Error("not-authenticated");
    const { data, error } = await supabase.from("community_posts").insert(draft).select(POST_FIELDS).single();
    if (error || !data) throw error || new Error("publish-failed");
    if (category === "all" || category === draft.category) {
      setPosts((current) => [addImage(data), ...current]);
      offset.current += 1;
    }
    setComposeOpen(false);
  }

  function compose() {
    if (loading) return;
    if (!currentUser) { router.push("/login?next=%2Fblog"); return; }
    setComposeOpen(true);
  }

  function categoryLabel(value: Category) {
    const labels: Record<Category, string> = fa
      ? { editing: "تدوین", color: "رنگ و نور", storytelling: "روایت", resources: "منابع" }
      : { editing: "Editing", color: "Color & light", storytelling: "Storytelling", resources: "Resources" };
    return labels[value];
  }

  function displayDate(post: JournalPost) {
    return post.editorial ? (fa ? "یادداشت نماکات" : "NamaCut journal")
      : new Intl.DateTimeFormat(fa ? "fa-IR" : "en-US", { year: "numeric", month: "short", day: "numeric" }).format(new Date(post.created_at));
  }

  const englishEditorial: Record<string, { title: string; body: string }> = {
    "editorial-1": { title: "How to open a three-minute film with one simple shot", body: "Before reaching for an effect, ask what your audience should feel in the first five seconds." },
    "editorial-2": { title: "Three small ways to find a better rhythm in short videos", body: "A cut on movement, a well-placed pause, and clean sound can do more than ten transitions." },
    "editorial-3": { title: "One color palette, three different moods", body: "The same light and location, seen through three approaches to color that change the feeling of a scene." },
    "editorial-4": { title: "What to prepare before editing your first documentary", body: "From backing up your footage to labeling your shots, a few simple habits can save your editing days." },
  };

  return <>
    <section className="page-hero"><span className="eyebrow">{fa ? "مجلهٔ سازندگان / نماکات" : "THE CREATOR JOURNAL / NAMACUT"}</span><h1>{fa ? <>ایده‌ها، تجربه‌ها،<br /><em>قاب‌های تازه.</em></> : <>Ideas, lessons,<br /><em>fresh frames.</em></>}</h1><p>{fa ? "جایی برای یادگرفتن از مسیر هم، پرسیدن سؤال‌های خوب و به‌اشتراک‌گذاشتن چیزهایی که در تدوین کشف می‌کنیم." : "A place to learn from each other, ask better questions, and share what we discover along the way."}</p></section>
    <div className="content-wrap journal-content">
      <div className="blog-toolbar"><div className="topic-tabs" role="group" aria-label={fa ? "فیلتر موضوع نوشته‌ها" : "Filter posts by topic"}><button className={"topic-tab " + (category === "all" ? "active" : "")} aria-pressed={category === "all"} onClick={() => selectCategory("all")}>{fa ? "همهٔ نوشته‌ها" : "All stories"}</button>{categories.map((item) => <button key={item} className={"topic-tab " + (category === item ? "active" : "")} aria-pressed={category === item} onClick={() => selectCategory(item)}>{categoryLabel(item)}</button>)}</div><button className="button button-dark" disabled={loading} onClick={compose}>{fa ? "نوشتن مطلب" : "Write a post"}<span aria-hidden="true">↗</span></button></div>
      {actionError && <p className="form-error journal-status" role="alert">{actionError}</p>}
      <div className="feed-layout"><div className="feed-list">
        {visiblePosts.map((post) => {
          const copy = !fa && post.editorial ? englishEditorial[post.id] : post;
          return <article className="feed-post" id={"post-" + post.id} key={post.id} aria-busy={busyVotes.has(post.id)}>
            <div className="vote-column"><button aria-label={fa ? "رأی مثبت به " + copy.title : "Upvote " + copy.title} aria-pressed={!post.editorial && Boolean(currentUser) && votes[post.id] === 1} onClick={() => void vote(post, 1)} disabled={Boolean(post.editorial) || busyVotes.has(post.id)}>⌃</button><strong aria-live="polite">{post.editorial ? "✦" : post.score}</strong><button aria-label={fa ? "رأی منفی به " + copy.title : "Downvote " + copy.title} aria-pressed={!post.editorial && Boolean(currentUser) && votes[post.id] === -1} onClick={() => void vote(post, -1)} disabled={Boolean(post.editorial) || busyVotes.has(post.id)}>⌄</button></div>
            <div className="post-copy"><span className="post-category">{categoryLabel(post.category)} · {post.editorial ? (fa ? "یادداشت" : "JOURNAL") : (fa ? "جامعه" : "COMMUNITY")}</span><h2>{copy.title}</h2><p>{copy.body}</p>{!post.editorial && <details className="post-detail"><summary>{fa ? "خواندن متن کامل" : "Read full post"}</summary><p>{copy.body}</p></details>}<div className="post-meta"><span>{post.editorial ? (fa ? "تیم نماکات" : "NamaCut Journal") : post.public_profiles?.username || (fa ? "سازندهٔ نماکات" : "NamaCut creator")}</span><span>{displayDate(post)}</span></div></div>
            <div className="post-cover" style={{ backgroundImage: "url(" + post.image + ")" }} role="img" aria-label={copy.title} />
          </article>;
        })}
        {!loading && visiblePosts.length === 0 && <div className="feed-empty">{fa ? "هنوز نوشته‌ای در این موضوع نیست. تو اولین نفری باش که می‌نویسد." : "No posts in this topic yet. Be the first to share one."}</div>}
        {loading && <p className="form-info" role="status">{fa ? "در حال دریافت نوشته‌ها…" : "Loading posts…"}</p>}
        {loadError && <div className="form-error" role="alert"><p>{fa ? "ارتباط با مجله برقرار نشد؛ نوشته‌های تحریریه همچنان در دسترس‌اند." : "Could not reach the community; journal picks are still available."}</p><button className="community-action" onClick={() => { setLoading(true); setLoadError(false); setRevision((value) => value + 1); }}>{fa ? "تلاش دوباره" : "Try again"}</button></div>}
        {hasMore && <div className="journal-load-more"><button className="community-action" disabled={loading} onClick={() => void loadMore()}>{loading ? (fa ? "در حال دریافت…" : "Loading…") : (fa ? "نوشته‌های بیشتر" : "Load more posts")}</button></div>}
      </div>
      <aside className="feed-sidebar"><div className="sidebar-panel"><h3>{fa ? "این فضا برای توست" : "Make this space yours"}</h3><p>{fa ? "پرسش بپرس، روند کارت را نشان بده و چیزی را که تازه یاد گرفته‌ای با بقیه به‌اشتراک بگذار." : "Ask a question, share your process, or pass along something new you learned."}</p><button className="button button-primary" disabled={loading} onClick={compose}>{fa ? "شروع یک گفتگو" : "Start a conversation"}<span aria-hidden="true">↗</span></button>{currentUser && <Link className="community-action" href="/profile#my-stories">{fa ? "مدیریت نوشته‌های من" : "Manage my posts"}</Link>}</div><div className="sidebar-panel"><h3>{fa ? "قرارهای جمع ما" : "A few community notes"}</h3><ul className="community-rules"><li>{fa ? "با کنجکاوی بپرس و با احترام جواب بده." : "Ask with curiosity. Answer with care."}</li><li>{fa ? "نقد را برای کار نگه دار، نه برای آدم‌ها." : "Critique the work, not the person."}</li><li>{fa ? "اگر از چیزی الهام گرفتی، منبعش را بگو." : "Credit the people who inspired you."}</li></ul></div>{!supabase && <p className="form-info">{fa ? "نوشته‌های تحریریه در دسترس‌اند. انتشار و رأی‌دهی بعد از اتصال Supabase فعال می‌شود." : "Journal picks are available. Connect Supabase to enable publishing and voting."}</p>}</aside></div>
    </div>
    {composeOpen && <PublishDialog fa={fa} onClose={() => setComposeOpen(false)} onPublish={publish} />}
  </>;
}

function PublishDialog({ fa, onClose, onPublish }: { fa: boolean; onClose: () => void; onPublish: (draft: PostDraft) => Promise<void> }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const dialogRef = useRef<HTMLDialogElement>(null);
  const submitting = useRef(false);
  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => { if (dialog?.open) dialog.close(); };
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    const form = new FormData(event.currentTarget);
    const title = String(form.get("title") || "").trim();
    const body = String(form.get("body") || "").trim();
    const category = String(form.get("category") || "editing") as Category;
    if (title.length < 8 || body.length < 20) {
      setError(fa ? "عنوان دست‌کم ۸ و متن دست‌کم ۲۰ نویسه داشته باشد." : "Use at least 8 characters for the title and 20 for the post.");
      return;
    }
    submitting.current = true; setPending(true); setError("");
    try { await onPublish({ title, body, category }); }
    catch { setError(fa ? "نوشته ذخیره نشد. اتصال حساب را بررسی کن و دوباره تلاش کن." : "Your post could not be saved. Check your account connection and try again."); }
    finally { submitting.current = false; setPending(false); }
  }

  return <dialog ref={dialogRef} className="publish-dialog community-publish-dialog" aria-labelledby="publish-title" onCancel={(event) => { event.preventDefault(); if (!pending) onClose(); }} onMouseDown={(event) => {
    if (event.target !== event.currentTarget || pending) return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) onClose();
  }}>
    <div className="dialog-head"><div><h2 id="publish-title">{fa ? "یک گفتگو شروع کن" : "Start a conversation"}</h2><p>{fa ? "چیزی را که دربارهٔ ساختن آموخته‌ای با جامعه قسمت کن." : "Share something you have learned along the way."}</p></div><button className="dialog-close" disabled={pending} onClick={onClose} aria-label={fa ? "بستن" : "Close"}>×</button></div>
    <form className="form-fields" onSubmit={submit}><fieldset disabled={pending}>
      <div className="form-field"><label htmlFor="post-title">{fa ? "عنوان" : "Title"}</label><input id="post-title" name="title" required minLength={8} maxLength={140} autoFocus /></div>
      <div className="form-field"><label htmlFor="post-category">{fa ? "موضوع" : "Topic"}</label><select id="post-category" name="category" defaultValue="editing"><option value="editing">{fa ? "تدوین" : "Editing"}</option><option value="color">{fa ? "رنگ و نور" : "Color & light"}</option><option value="storytelling">{fa ? "روایت" : "Storytelling"}</option><option value="resources">{fa ? "منابع" : "Resources"}</option></select></div>
      <div className="form-field"><label htmlFor="post-body">{fa ? "متن" : "Your post"}</label><textarea id="post-body" name="body" required minLength={20} maxLength={6000} /></div>
      {error && <p className="form-error" role="alert">{error}</p>}
      <button className="button button-primary auth-submit" type="submit">{pending ? (fa ? "در حال انتشار…" : "Publishing…") : (fa ? "انتشار نوشته" : "Publish post")}<span aria-hidden="true">↗</span></button>
    </fieldset></form>
  </dialog>;
}
