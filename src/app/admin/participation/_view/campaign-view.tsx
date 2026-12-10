import Link from "next/link";
import { campaignGoal, campaignMeta, campaignTodoBadges, type AdminCampaign } from "./labels";
import { PpBadge } from "./shell";

/** 현황 숫자 칸 묶음(시안 ds-pp-stats). 숫자는 서버 값 그대로. */
export function PpStats({ label, items }: { label: string; items: { label: string; value: number; todo: boolean }[] }) {
  return (
    <ul className="ds-pp-stats" aria-label={label}>
      {items.map((s) => (
        <li key={s.label}><span className={s.todo ? "ds-pp-stat ds-pp-stat--todo" : "ds-pp-stat"}><b>{s.value.toLocaleString("ko-KR")}</b><span>{s.label}</span></span></li>
      ))}
    </ul>
  );
}

/** 목표 줄과 막대(시안 ds-pp-goal). 목표가 없으면 안내 한 줄. note가 있으면 셈 기준을 덧붙인다. */
export function GoalMeter({ c, note = false }: { c: AdminCampaign; note?: boolean }) {
  const g = campaignGoal(c);
  if (!g) return <p className="ds-muted">목표 수량이 정해지지 않았습니다.</p>;
  const tail = g.state ? ` · ${g.state}` : "";
  return (
    <div className="ds-pp-goal">
      <p>
        <strong>{g.label} {g.qty.toLocaleString("ko-KR")}권</strong> / 목표 {g.goal.toLocaleString("ko-KR")}권{tail}
        {note ? <> <span className="ds-muted">({g.basisNote})</span></> : null}
      </p>
      <div className="ds-pp-goal-bar" role="meter" aria-label="목표 달성" aria-valuemin={0} aria-valuemax={g.goal} aria-valuenow={Math.min(g.qty, g.goal)}
        aria-valuetext={`목표 ${g.goal}권 중 ${g.qty}권 ${g.label}${tail ? `, ${g.state}` : ""}`}>
        <span style={{ width: `${g.percent}%` }} />
      </div>
    </div>
  );
}

export function CampaignCard({ c }: { c: AdminCampaign }) {
  const todo = campaignTodoBadges(c);
  const titleId = `camp-${c.id}`;
  return (
    <li>
      <article className="ds-pp-camp" aria-labelledby={titleId}>
        <h3 id={titleId}>{c.bookTitle}</h3>
        <p className="ds-pp-camp-meta">{campaignMeta(c)}</p>
        <GoalMeter c={c} />
        {todo.length > 0 ? (
          <ul className="ds-pp-todo" aria-label="처리할 일">
            {todo.map((b) => <li key={b.text}><PpBadge badge={b} /></li>)}
          </ul>
        ) : <p className="ds-muted">처리할 일이 없습니다.</p>}
        <Link className="ds-button ds-button--primary" href={`/admin/participation/campaigns/${c.id}`}>신청·입금 보기</Link>
      </article>
    </li>
  );
}
