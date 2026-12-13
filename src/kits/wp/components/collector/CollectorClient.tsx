"use client";
// 그대로: 회원 확인 장치(로그인 계정이 바뀌면 화면·요청 버림), 통계, 분류 관리, 수집 분류 선택, 보관함(상태·분류 필터, 선택·일괄 삭제·보관 보호,
//          분류 이동, 사용 완료·보관 토글, 제목·요약 수정, 출처 근거), Perplexity 설정 왕복 초안.
// 바뀐 점: 네이버 랭킹 → 구글 뉴스 화제, 「홈판형」 버튼 제거, 글쓰기는 /write?source=<id>, 글감 언어(ko/en), wba 디자인.
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, Archive, ArrowRightLeft, CheckCircle2, Filter, Folder, Settings2, Trash2 } from "lucide-react";
import type { BlogViralCandidate, CollectorCategory, ShortVideo } from "@/kits/wp/lib/collector/types";
import { useContentCategories } from "@/kits/wp/lib/client/useContentCategories";
import { createClient } from "@/kits/wp/lib/supabase/client";
import { createMemberScreenGate, type MemberInitialDecision, type MemberTicket } from "@/kits/wp/lib/collector/memberScreenGate";
import { EXPECTED_MEMBER_HEADER } from "@/kits/wp/lib/collector/expectedMember";
import { PERPLEXITY_MODE_INFO, validatePerplexitySetting, type PerplexityMode } from "@/kits/wp/lib/collector/perplexityModels";
import { readSavedPerplexitySetting } from "@/kits/wp/lib/collector/perplexitySetting";
import { clearCollectDraft, saveCollectDraft, takeCollectDraft } from "@/kits/wp/lib/collector/perplexityCollectDraft";
import { askConfirm, notify } from "@/kits/wp/lib/collector/uiDialog";
import { CategoryManagementModal } from "./CategoryManagementModal";
import { MaterialCard } from "./MaterialCard";
import { MemoSource, NewsSource, PerplexitySource, RssSource, UrlSource } from "./SourceForms";
import { ShortsSource } from "./ShortsSource";
import { KEYS_URL, KEYS_LABEL } from "@/kits/wp/lib/deployment";

type Tab = "url" | "rss" | "news" | "perplexity" | "shorts" | "memo";
const TABS: { id: Tab; label: string }[] = [
  { id: "news", label: "📰 구글 뉴스 화제" },
  { id: "url", label: "🌐 웹 페이지 주소" },
  { id: "rss", label: "📡 RSS 피드" },
  { id: "perplexity", label: "⚡ 화제 검색(Perplexity)" },
  { id: "shorts", label: "🎬 유튜브 쇼츠" },
  { id: "memo", label: "📝 메모·파일" },
];
type Message = { type: "success" | "error"; text: string; needKey?: boolean; perplexitySettings?: boolean };

const PERPLEXITY_SETTINGS_CODES = new Set(["no_key", "auth", "balance", "tier", "tier_or_balance", "forbidden", "model", "setting"]);
const MEMBER_CHANGED_TEXT = "로그인한 계정이 바뀌었습니다. 화면을 새로고침한 뒤 다시 시도해 주세요.";
function tabStorage() {
  try { return window.sessionStorage; } catch { return null; }
}

async function readMemberMaterials(ticket: MemberTicket, signal?: AbortSignal) {
  const response = await fetch("/api/automation/wp/collector/materials", { cache: "no-store", headers: { [EXPECTED_MEMBER_HEADER]: ticket.owner }, signal });
  if (response.status === 409) return { kind: "mismatch" } as const;
  const data = await response.json().catch(() => ({})) as { candidates?: BlogViralCandidate[]; error?: string };
  if (!response.ok || !Array.isArray(data.candidates)) return { kind: "error", message: data.error || "글감 목록을 불러오지 못했습니다." } as const;
  return { kind: "ready", candidates: data.candidates } as const;
}

export function CollectorClient() {
  const [candidates, setCandidates] = useState<BlogViralCandidate[]>([]);
  const [mounted, setMounted] = useState(false);
  const { categories, saveCategories } = useContentCategories();
  const [isCategoryModalOpen, setIsCategoryModalOpen] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [collectCategory, setCollectCategory] = useState("");
  const [language, setLanguage] = useState<"ko" | "en">("ko");
  const [bulkMoveCategory, setBulkMoveCategory] = useState("");
  const [activeTab, setActiveTab] = useState<Tab>("news");
  const [topicInput, setTopicInput] = useState("");
  const [member, setMember] = useState("");
  const [perplexityMode, setPerplexityMode] = useState<PerplexityMode | null>(null);
  const [perplexityModeLabel, setPerplexityModeLabel] = useState("");
  const gateRef = useRef(createMemberScreenGate());
  const authClient = useRef<ReturnType<typeof createClient> | null>(null);
  const pending = useRef<MemberTicket | null>(null);
  const editBusy = useRef(false);
  const [collecting, setCollecting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message | null>(null);
  const [statusFilter, setStatusFilter] = useState("all");
  const [checkedIds, setCheckedIds] = useState<string[]>([]);

  const clearMemberScreen = useCallback(() => {
    gateRef.current.markDisplayed(null);
    pending.current = null;
    setMember(""); setPerplexityMode(null); setPerplexityModeLabel(""); setTopicInput(""); setCollectCategory("");
    setCandidates([]); setCheckedIds([]); setMessage(null); setCollecting(false);
  }, []);

  const rejectScreenMember = useCallback(() => {
    gateRef.current.onAuthChange("SIGNED_OUT", null);
    clearMemberScreen();
    setMessage({ type: "error", text: MEMBER_CHANGED_TEXT });
    setMounted(true);
  }, [clearMemberScreen]);

  // 서버 목록과 초안은 확인된 회원의 것만 표시한다. 늦은 인증 결과와 이전 회원 요청은 버린다.
  useEffect(() => {
    const client = createClient();
    const gate = createMemberScreenGate();
    const controller = new AbortController();
    authClient.current = client;
    gateRef.current = gate;
    function enter(decision: MemberInitialDecision, id: string | null, ticket: MemberTicket | null) {
      if (controller.signal.aborted) return;
      const plan = gate.planAfterAuth(decision, id, ticket);
      if (plan.reset) clearMemberScreen();
      if (plan.redirect) {
        clearCollectDraft(tabStorage());
        setMessage({ type: "error", text: "로그인한 뒤 글감 목록을 다시 열어 주세요." });
        setMounted(true);
      }
      if (!plan.enter || !ticket) return;
      setMounted(false);
      gate.markDisplayed(ticket.owner);
      setMember(ticket.owner);
      const setting = validatePerplexitySetting(readSavedPerplexitySetting(ticket.owner));
      setPerplexityMode(setting.ok ? setting.mode : null);
      setPerplexityModeLabel(setting.ok ? PERPLEXITY_MODE_INFO[setting.mode].label + (setting.mode === "search_model" ? ` · ${setting.model}` : "") : "설정 확인 필요");
      const draft = takeCollectDraft(tabStorage(), ticket.owner, Date.now());
      if (draft) { setActiveTab(draft.method); setTopicInput(draft.topic); setCollectCategory(draft.category); }
      const isCurrent = () => !controller.signal.aborted && gate.isCurrent(ticket);
      void readMemberMaterials(ticket, controller.signal).then((result) => {
        if (!isCurrent()) return;
        if (result.kind === "mismatch") rejectScreenMember();
        else if (result.kind === "error") setMessage({ type: "error", text: result.message });
        else setCandidates(result.candidates);
      }).catch(() => { if (isCurrent()) setMessage({ type: "error", text: "글감 목록을 불러오지 못했습니다." }); })
        .finally(() => { if (isCurrent()) setMounted(true); });
    }
    const initial = gate.beginInitial();
    const { data: { subscription } } = client.auth.onAuthStateChange((event, session) => {
      const id = session?.user?.id ?? null;
      const decision = gate.onAuthChange(event, id);
      if (decision === "keep") return;
      const ticket = gate.ticket();
      setTimeout(() => enter(decision, id, ticket), 0);
    });
    const acceptInitial = (id: string | null) => enter(gate.acceptInitial(initial, id), id, gate.ticket());
    void client.auth.getUser().then(({ data }) => acceptInitial(data.user?.id ?? null), () => acceptInitial(null));
    return () => {
      controller.abort();
      subscription.unsubscribe();
      gate.onAuthChange("SIGNED_OUT", null);
      authClient.current = null;
    };
  }, [clearMemberScreen, rejectScreenMember]);

  // 바뀐 글감만 PATCH(없으면 목록 새로고침) — 원본 persistCandidates 그대로
  const persistCandidates = async (updated: BlogViralCandidate[]) => {
    if (editBusy.current) return false;
    const editingMember = gateRef.current.ticket();
    editBusy.current = true; setBusy(true);
    try {
      const changes = candidates.flatMap<Record<string, unknown>>((previous) => {
        const next = updated.find((item) => item.id === previous.id);
        if (!next) return [{ id: previous.id, revision: previous.revision, delete: true }];
        const fields = { title: next.title, content: next.content, category: next.category, status: next.status === "used" ? "used" : "ready", is_archived: Boolean(next.is_archived) };
        const old = { title: previous.title, content: previous.content, category: previous.category, status: previous.status === "used" ? "used" : "ready", is_archived: Boolean(previous.is_archived) };
        return JSON.stringify(fields) === JSON.stringify(old) ? [] : [{ id: previous.id, revision: previous.revision, fields }];
      });
      const headers: Record<string, string> = editingMember ? { [EXPECTED_MEMBER_HEADER]: editingMember.owner } : {};
      const response = await fetch("/api/automation/wp/collector/materials", changes.length
        ? { method: "PATCH", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify({ changes }) }
        : { cache: "no-store", headers });
      const data = await response.json().catch(() => ({}));
      if (editingMember && !gateRef.current.isCurrent(editingMember)) return false;
      if (!response.ok) throw new Error(data.error || "글감 저장을 확인하지 못했습니다.");
      setCandidates(data.candidates);
      return true;
    } catch (error) { setMessage({ type: "error", text: error instanceof Error ? error.message : "글감 저장 오류" }); return false; }
    finally { editBusy.current = false; setBusy(false); }
  };

  /** 수집 요청 공통 — 성공하면 서버 목록을 다시 읽는다 */
  const collect = async (body: Record<string, unknown>): Promise<boolean> => {
    const ticket = gateRef.current.ticket();
    if (collecting || pending.current || !ticket) return false;
    pending.current = ticket;
    setCollecting(true); setMessage(null);
    try {
      let extra: Record<string, unknown> = {};
      let saved: unknown = null;
      if (body.action === "perplexity") {
        const current = (await authClient.current?.auth.getUser())?.data.user;
        if (!gateRef.current.isCurrent(ticket)) return false;
        if (current?.id !== ticket.owner) { rejectScreenMember(); return false; }
        saved = readSavedPerplexitySetting(ticket.owner);
        const setting = validatePerplexitySetting(saved);
        if (!setting.ok) { setMessage({ type: "error", text: setting.error, perplexitySettings: true }); return false; }
        extra = saved === null ? {} : { perplexitySetting: saved };
      }
      const res = await fetch("/api/automation/wp/collector", {
        method: "POST",
        headers: { "Content-Type": "application/json", [EXPECTED_MEMBER_HEADER]: ticket.owner },
        body: JSON.stringify({ ...body, ...extra, language, targetCategory: collectCategory || undefined }),
      });
      const data = await res.json().catch(() => ({}));
      if (!gateRef.current.isCurrent(ticket)) return false;
      if (!res.ok) {
        if (res.status === 409 && data.code === "member_mismatch") { rejectScreenMember(); return false; }
        const pplx = body.action === "perplexity" && (Boolean(data.needKey) || PERPLEXITY_SETTINGS_CODES.has(data.code));
        setMessage({ type: "error", text: data.error || "수집 실패", needKey: Boolean(data.needKey) && !pplx, perplexitySettings: pplx });
        return false;
      }
      const latest = await readMemberMaterials(ticket);
      if (!gateRef.current.isCurrent(ticket)) return false;
      if (latest.kind === "mismatch") { rejectScreenMember(); return false; }
      if (latest.kind === "error") { setMessage({ type: "error", text: latest.message }); return false; }
      setCandidates(latest.candidates);
      if (body.action === "perplexity") { clearCollectDraft(tabStorage()); setTopicInput(""); }
      setMessage({ type: "success", text: `글감 ${Number(data.count) || 0}건을 서버에 저장했습니다. 원문과 출처를 확인한 뒤 「이 글감으로 원고 만들기」를 눌러 주세요. (분류: ${collectCategory || "AI 자동 판정"})` });
      return true;
    } catch {
      if (gateRef.current.isCurrent(ticket)) setMessage({ type: "error", text: "수집 결과를 확인하지 못했습니다. 다시 수집하기 전에 글감 목록을 확인해 주세요." });
      return false;
    } finally {
      if (pending.current === ticket) pending.current = null;
      if (gateRef.current.isCurrent(ticket)) setCollecting(false);
    }
  };

  const searchShorts = async (body: Record<string, unknown>): Promise<ShortVideo[] | null> => {
    const ticket = gateRef.current.ticket();
    if (!ticket) return null;
    setMessage(null);
    try {
      const res = await fetch("/api/automation/wp/collector", { method: "POST", headers: { "Content-Type": "application/json", [EXPECTED_MEMBER_HEADER]: ticket.owner }, body: JSON.stringify({ ...body, language }) });
      const data = await res.json().catch(() => ({}));
      if (!gateRef.current.isCurrent(ticket)) return null;
      if (!res.ok) { setMessage({ type: "error", text: data.error || "쇼츠 검색 실패", needKey: data.needKey }); return null; }
      return Array.isArray(data.videos) ? data.videos : [];
    } catch { setMessage({ type: "error", text: "쇼츠 검색 결과를 확인하지 못했습니다." }); return null; }
  };

  const savePerplexityDraft = () => {
    if (!member || gateRef.current.owner() !== member) return;
    saveCollectDraft(tabStorage(), member, { method: "perplexity", topic: topicInput, category: collectCategory }, Date.now());
  };

  // 통계·분류 집계·필터(원본 그대로)
  const readyCount = candidates.filter((c) => c.status === "ready").length;
  const usedCount = candidates.filter((c) => c.status === "used").length;
  const archivedCount = candidates.filter((c) => Boolean(c.is_archived)).length;
  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const cat of categories) counts[cat.name] = 0;
    let uncategorized = 0;
    for (const c of candidates) {
      const count = counts[c.category];
      if (count === undefined) uncategorized += 1;
      else counts[c.category] = count + 1;
    }
    return { counts, uncategorized };
  }, [categories, candidates]);
  const visibleCandidates = useMemo(() => candidates.filter((c) => {
    if (statusFilter === "ready" && c.status !== "ready") return false;
    if (statusFilter === "used" && c.status !== "used") return false;
    if (statusFilter === "archived" && !c.is_archived) return false;
    if (statusFilter === "unarchived" && c.is_archived) return false;
    if (categoryFilter !== "all") {
      if (categoryFilter === "uncategorized") return !categories.some((cat) => cat.name === c.category);
      if (c.category !== categoryFilter) return false;
    }
    return true;
  }), [candidates, statusFilter, categoryFilter, categories]);
  const deletable = visibleCandidates.filter((c) => !c.is_archived);
  const checkedDeletable = checkedIds.filter((id) => deletable.some((c) => c.id === id));
  const unarchivedCount = candidates.filter((c) => !c.is_archived).length;

  const handleCategoryDeleted = async (deletedName: string) => {
    if (!await persistCandidates(candidates.map((c) => (c.category === deletedName ? { ...c, category: "미분류" } : c)))) return;
    setMessage({ type: "success", text: `"${deletedName}" 분류를 지웠고, 그 분류의 글감은 '미분류'로 옮겼습니다.` });
  };
  const moveOne = async (id: string, category: string) => {
    if (!category) return;
    if (await persistCandidates(candidates.map((c) => (c.id === id ? { ...c, category } : c)))) setMessage({ type: "success", text: `글감 분류를 "${category}"(으)로 바꿨습니다.` });
  };
  const bulkMove = async () => {
    if (!checkedIds.length || !bulkMoveCategory) return;
    if (!await persistCandidates(candidates.map((c) => (checkedIds.includes(c.id) ? { ...c, category: bulkMoveCategory } : c)))) return;
    const count = checkedIds.length;
    setCheckedIds([]);
    setMessage({ type: "success", text: `선택한 ${count}건을 "${bulkMoveCategory}" 분류로 옮겼습니다.` });
  };
  const toggleStatus = (id: string) => persistCandidates(candidates.map((c) => (c.id === id ? { ...c, status: c.status === "used" ? "ready" as const : "used" as const } : c)));
  const toggleArchive = async (id: string) => {
    const target = candidates.find((c) => c.id === id);
    if (!await persistCandidates(candidates.map((c) => (c.id === id ? { ...c, is_archived: !c.is_archived } : c))) || !target) return;
    setMessage({ type: "success", text: !target.is_archived ? `"${target.title.slice(0, 25)}…" 글감을 보관했습니다. 일괄 삭제에서 제외됩니다(30일 자동 정리는 그대로).` : `"${target.title.slice(0, 25)}…" 글감의 보관을 해제했습니다.` });
  };
  const saveEdit = async (id: string, title: string, content: string) => {
    if (!title) { notify("글감 제목을 입력해 주세요."); return false; }
    const ok = await persistCandidates(candidates.map((c) => (c.id === id ? { ...c, title, content } : c)));
    if (ok) setMessage({ type: "success", text: "글감 정보를 수정했습니다." });
    return ok;
  };
  const deleteOne = async (item: BlogViralCandidate) => {
    const warning = item.is_archived ? `⚠️ 이 글감은 [보관] 상태입니다.\n정말 삭제하시겠습니까?\n("${item.title.slice(0, 30)}")` : `"${item.title.slice(0, 30)}" 글감을 삭제하시겠습니까?`;
    if (!await askConfirm(warning)) return;
    if (await persistCandidates(candidates.filter((c) => c.id !== item.id))) setCheckedIds((prev) => prev.filter((i) => i !== item.id));
  };
  const bulkDelete = async (mode: "selected" | "all_unarchived") => {
    if (mode === "selected") {
      if (!checkedIds.length) return;
      const toDelete = candidates.filter((c) => checkedIds.includes(c.id) && !c.is_archived).map((c) => c.id);
      const protectedCount = checkedIds.length - toDelete.length;
      if (!toDelete.length) { notify("선택한 글감은 모두 [보관] 상태라 일괄 삭제에서 제외됩니다.\n삭제하려면 먼저 보관을 해제해 주세요."); return; }
      const confirmMsg = protectedCount > 0 ? `선택한 ${checkedIds.length}건 중 보관된 ${protectedCount}건은 제외하고, 일반 글감 ${toDelete.length}건만 삭제합니다.\n계속할까요?` : `선택한 글감 ${toDelete.length}건을 삭제할까요?`;
      if (!await askConfirm(confirmMsg)) return;
      if (!await persistCandidates(candidates.filter((c) => !toDelete.includes(c.id)))) return;
      setCheckedIds([]);
      setMessage({ type: "success", text: protectedCount > 0 ? `보관된 ${protectedCount}건은 남기고 일반 글감 ${toDelete.length}건을 삭제했습니다.` : `선택한 글감 ${toDelete.length}건을 삭제했습니다.` });
    } else {
      if (!unarchivedCount) { notify("정리할 일반 글감이 없습니다. (모두 [보관] 상태입니다)"); return; }
      const archivedTotal = candidates.length - unarchivedCount;
      if (!await askConfirm(`보관된 글감 ${archivedTotal}건은 남기고, 보관하지 않은 일반 글감 ${unarchivedCount}건을 모두 삭제합니다.\n계속할까요?`)) return;
      if (!await persistCandidates(candidates.filter((c) => Boolean(c.is_archived)))) return;
      setCheckedIds([]);
      setMessage({ type: "success", text: `보관 글감 ${archivedTotal}건은 남기고 일반 글감 ${unarchivedCount}건을 정리했습니다.` });
    }
  };

  if (!mounted) return <div className="lp-card text-sm text-[color:var(--muted)]">글감 보관함을 불러오는 중…</div>;

  const common = { collecting, busy, collect };
  const tabBtn = (on: boolean) => `rounded-xl px-3 py-2 text-xs font-extrabold sm:text-sm ${on ? "bg-[#0f2a4a] text-white shadow" : "bg-[color:var(--surface-soft)] text-slate-700 hover:bg-slate-200"}`;
  const chip = (on: boolean) => `rounded-xl px-3 py-1.5 text-xs font-bold ${on ? "bg-[#0f2a4a] text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"}`;

  return (
    <div className="space-y-5">
      {/* 통계 */}
      <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          ["전체 글감", candidates.length, "text-[#0f2a4a]"],
          ["사용 가능", readyCount, "text-green-700"],
          ["사용 완료(원고 만듦)", usedCount, "text-sky-700"],
          ["보관(일괄 삭제 보호)", archivedCount, "text-blue-800"],
        ].map(([label, n, tone]) => (
          <div key={String(label)} className="lp-card !p-4">
            <span className="text-xs font-bold text-[color:var(--muted)]">{label}</span>
            <p className={`lp-count mt-1 text-2xl ${tone}`}>{n}</p>
          </div>
        ))}
      </section>

      <p className="rounded-2xl bg-amber-50 px-4 py-3 text-xs leading-relaxed text-amber-900">🗓 글감은 회원님 서버 보관함에 저장되며 <b>수집일부터 30일 뒤 자동 정리</b>됩니다. 보관·편집·원고 만들기는 기간을 늘리지 않습니다(보관은 일괄 삭제에서만 보호). 최근 최대 500건을 표시합니다. 이 글감으로 만든 원고는 원고 보관 규칙(발행 전 30일·발행 후 1년)을 따릅니다.</p>

      {message && (
        <div role="status" className={`flex items-start gap-2.5 rounded-2xl border-2 p-4 text-sm ${message.type === "success" ? "border-green-200 bg-green-50 text-green-900" : "border-red-200 bg-red-50 text-red-900"}`}>
          {message.type === "success" ? <CheckCircle2 size={18} className="mt-0.5 shrink-0 text-green-600" /> : <AlertCircle size={18} className="mt-0.5 shrink-0 text-red-600" />}
          <div className="min-w-0 flex-1">
            <p className="break-words font-semibold">{message.text}</p>
            {message.needKey && <p className="mt-1.5 text-xs">키 등록이 필요하신가요? <a href={KEYS_URL} target="_blank" rel="noreferrer" className="wp-inline-link font-bold">{KEYS_LABEL} ↗</a> · <Link href="/admin/automation/wp/settings" className="wp-inline-link font-bold">⚙️ AI 키·모델에서 상태 보기</Link></p>}
            {message.perplexitySettings && <p className="mt-1.5 text-xs"><Link href="/admin/automation/wp/settings" onClick={savePerplexityDraft} className="wp-inline-link font-bold">설정에서 Perplexity 확인하기</Link></p>}
          </div>
        </div>
      )}

      {/* 분류 관리 */}
      <section className="lp-card">
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
          <div>
            <h2 className="flex flex-wrap items-center gap-2 text-base font-black"><Folder size={17} className="text-[color:var(--wp)]" /> 🗂 글감 분류 <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-slate-600">{categories.length}개</span></h2>
            <p className="mt-1 text-xs text-[color:var(--muted)]">수집할 때 분류를 고르거나(AI 자동 판정도 가능), 보관함에서 원하는 분류로 옮깁니다. 워드프레스 카테고리·블로거 라벨과는 별개인 이 프로그램 안의 정리용입니다.</p>
          </div>
          <button type="button" onClick={() => setIsCategoryModalOpen(true)} className="lp-btn-ghost shrink-0 text-xs"><Settings2 size={14} className="mr-1 inline" /> 분류 추가·수정·삭제·순서</button>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-[color:var(--border)] pt-3">
          {categories.map((cat, idx) => (
            <span key={cat.id} className="inline-flex items-center gap-1.5 rounded-xl border border-[color:var(--border)] bg-[color:var(--surface-soft)] px-3 py-1.5 text-xs font-semibold">
              <span className="flex h-4 w-4 items-center justify-center rounded-full bg-slate-200 text-[10px] font-bold">{idx + 1}</span>{cat.name}
              <span className="text-[10px] text-[color:var(--muted)]">({categoryCounts.counts[cat.name] || 0}건)</span>
            </span>
          ))}
          {categoryCounts.uncategorized > 0 && <span className="rounded-xl border border-dashed border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs font-semibold text-amber-800">미분류 ({categoryCounts.uncategorized}건)</span>}
        </div>
      </section>

      {/* 수집 방식 */}
      <section className="lp-card">
        <div className="mb-4 flex flex-col justify-between gap-3 lg:flex-row lg:items-center">
          <h2 className="text-lg font-black">🧲 어디서 글감을 가져올까요?</h2>
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1.5 text-xs font-bold">📁 저장할 분류
              <select value={collectCategory} onChange={(e) => setCollectCategory(e.target.value)} className="rounded-xl border-2 border-[color:var(--border)] bg-white px-2.5 py-1.5 text-xs">
                <option value="">✨ AI 자동 판정</option>
                {categories.map((cat) => <option key={cat.id} value={cat.name}>{cat.name}</option>)}
              </select>
            </label>
            <label className="flex items-center gap-1.5 text-xs font-bold">🌐 글감 언어
              <select value={language} onChange={(e) => setLanguage(e.target.value === "en" ? "en" : "ko")} className="rounded-xl border-2 border-[color:var(--border)] bg-white px-2.5 py-1.5 text-xs">
                <option value="ko">한국어 블로그용</option>
                <option value="en">English 블로그용</option>
              </select>
            </label>
          </div>
        </div>
        <div className="flex flex-wrap gap-2 border-b border-[color:var(--border)] pb-3" role="tablist">
          {TABS.map((t) => <button key={t.id} type="button" role="tab" aria-selected={activeTab === t.id} onClick={() => setActiveTab(t.id)} className={tabBtn(activeTab === t.id)}>{t.label}</button>)}
        </div>
        <div className="mt-4">
          {activeTab === "url" && <UrlSource {...common} />}
          {activeTab === "rss" && <RssSource {...common} />}
          {activeTab === "news" && <NewsSource {...common} />}
          {activeTab === "perplexity" && <PerplexitySource {...common} ready={Boolean(member)} modeLabel={perplexityModeLabel} sonar={perplexityMode === "sonar"} topic={topicInput} setTopic={setTopicInput} onGoSettings={savePerplexityDraft} />}
          {activeTab === "shorts" && <ShortsSource busy={busy || collecting} search={searchShorts} analyze={(video) => collect({ action: "shorts_analyze", video })} />}
          {activeTab === "memo" && <MemoSource {...common} onError={(text) => setMessage(text ? { type: "error", text } : null)} />}
        </div>
      </section>

      {/* 보관함 */}
      <section className="lp-card">
        <div className="flex flex-col justify-between gap-3 border-b border-[color:var(--border)] pb-3 sm:flex-row sm:items-center">
          <h2 className="flex items-center gap-2 text-lg font-black">📚 글감 보관함 <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-bold">{visibleCandidates.length}건</span></h2>
          <label className="flex items-center gap-2 text-xs font-bold"><Filter size={15} className="text-slate-400" />
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="rounded-xl border-2 border-[color:var(--border)] bg-white px-3 py-1.5 text-xs">
              <option value="all">전체 상태</option>
              <option value="ready">사용 가능만</option>
              <option value="used">사용 완료만</option>
              <option value="archived">보관만 ({archivedCount}건)</option>
              <option value="unarchived">일반 글감만(보관 제외)</option>
            </select>
          </label>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-1.5 border-b border-[color:var(--border)] pb-3">
          <span className="mr-1 text-xs font-bold text-[color:var(--muted)]">분류:</span>
          <button type="button" onClick={() => setCategoryFilter("all")} className={chip(categoryFilter === "all")}>전체 ({candidates.length})</button>
          {categories.map((cat: CollectorCategory) => <button key={cat.id} type="button" onClick={() => setCategoryFilter(cat.name)} className={chip(categoryFilter === cat.name)}>{cat.name} ({categoryCounts.counts[cat.name] || 0})</button>)}
          {categoryCounts.uncategorized > 0 && <button type="button" onClick={() => setCategoryFilter("uncategorized")} className={chip(categoryFilter === "uncategorized")}>미분류 ({categoryCounts.uncategorized})</button>}
        </div>

        {candidates.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-[color:var(--border)] bg-[color:var(--surface-soft)] p-3 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex cursor-pointer items-center gap-1.5 font-semibold">
                <input type="checkbox" className="h-4 w-4 accent-[#16a34a]" checked={deletable.length > 0 && checkedDeletable.length === deletable.length} disabled={busy || !deletable.length} onChange={(e) => setCheckedIds(e.target.checked ? deletable.map((c) => c.id) : [])} />
                일반 목록 전체 선택
              </label>
              <span className="text-[color:var(--muted)]">선택 {checkedIds.length}건</span>
              <button type="button" disabled={!checkedIds.length || busy} onClick={() => bulkDelete("selected")} className="inline-flex items-center gap-1 rounded-lg border border-red-300 bg-white px-2.5 py-1 font-semibold text-red-700 disabled:opacity-40" title="보관된 글감은 제외됩니다"><Trash2 size={12} /> 선택 삭제(보관 제외)</button>
              <button type="button" disabled={!unarchivedCount || busy} onClick={() => bulkDelete("all_unarchived")} className="inline-flex items-center gap-1 rounded-lg bg-red-600 px-2.5 py-1 font-bold text-white disabled:opacity-40"><Trash2 size={12} /> 보관 제외 전체 정리 ({unarchivedCount}건)</button>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <ArrowRightLeft size={13} className="text-[color:var(--wp)]" /><span className="font-bold">분류 이동:</span>
              <select value={bulkMoveCategory} onChange={(e) => setBulkMoveCategory(e.target.value)} disabled={!checkedIds.length} className="rounded-lg border border-slate-300 bg-white px-2 py-1 disabled:opacity-50" aria-label="이동할 분류">
                <option value="">이동할 분류 선택</option>
                {categories.map((cat) => <option key={cat.id} value={cat.name}>{cat.name}</option>)}
              </select>
              <button type="button" onClick={bulkMove} disabled={!checkedIds.length || !bulkMoveCategory || busy} className="rounded-lg bg-[color:var(--wp)] px-2.5 py-1 font-bold text-white disabled:opacity-40">선택 이동</button>
            </div>
          </div>
        )}

        {visibleCandidates.length === 0 ? (
          <div className="mt-5 rounded-2xl border-2 border-dashed border-[color:var(--border)] p-8 text-center text-sm text-[color:var(--muted)]">
            <Archive className="mx-auto mb-2 h-6 w-6" />조건에 맞는 글감이 없습니다. 위에서 구글 뉴스·웹 주소·RSS·메모 등으로 새 글감을 모아 보세요.
          </div>
        ) : (
          <div className="mt-4 space-y-3.5">
            {visibleCandidates.map((item) => (
              <MaterialCard key={`${item.id}:${item.revision ?? ""}`} item={item} categories={categories} checked={checkedIds.includes(item.id)} busy={busy}
                onToggleCheck={() => setCheckedIds((prev) => (prev.includes(item.id) ? prev.filter((i) => i !== item.id) : [...prev, item.id]))}
                onMove={(category) => moveOne(item.id, category)} onToggleStatus={() => { void toggleStatus(item.id); }} onToggleArchive={() => toggleArchive(item.id)}
                onDelete={() => deleteOne(item)} onSaveEdit={(title, content) => saveEdit(item.id, title, content)} />
            ))}
          </div>
        )}
      </section>

      <CategoryManagementModal isOpen={isCategoryModalOpen} onClose={() => setIsCategoryModalOpen(false)} categories={categories} onUpdateCategories={saveCategories} onCategoryDeleted={handleCategoryDeleted} />
    </div>
  );
}
