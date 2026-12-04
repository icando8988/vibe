import Link from "next/link";
import { ConsoleShell } from "@/components/distribution-console/console-shell";
import { denyUnlessDistributionAdmin } from "@/components/distribution-console/guard";
import { CHANNEL_INFO, CHANNELS, LIVE_GATE_OPEN } from "@/components/distribution-console/readiness";
import { CapabilityTable, Dependencies, ModeTable } from "@/components/distribution-console/states";
import { StatusNotice } from "@/components/status-notice";
import { requireDistributionActor } from "@/server/distribution/actor";
import { readAiPreferences } from "@/server/ai/preferences";
import { listApiKeyStatus } from "@/server/distribution/api-keys/service";
import { getServiceRpcClient } from "@/server/distribution/blog/service";
import { listExtensionTokens } from "@/server/distribution/blog/token-service";
import { listConnections } from "@/server/distribution/connections/service";
import { accountNames, buildChannelCards, type Fact } from "../dashboard-model";
import styles from "../overview.module.css";
import { ApiKeyCards } from "./api-key-cards";
import { keyNotice } from "./api-key-model";
import { keyPreviews } from "./api-key-preview";

const MARK: Record<Fact["tone"], string> = { value: "●", waiting: "○", error: "!", none: "–" };

/** 상태 글(Design 사양 1-1). 모양은 낭독하지 않고 글이 뜻을 전한다. */
function FactDd({ fact }: { fact: Fact }) {
  return (
    <dd className={fact.tone === "waiting" || fact.tone === "none" ? "ds-muted" : undefined} data-tone={fact.tone}>
      <span aria-hidden="true" className={styles.mark}>{MARK[fact.tone]}</span>
      {fact.text}
    </dd>
  );
}

export const dynamic = "force-dynamic";
export const metadata = { title: "API 등록·플랫폼 연동" };

/**
 * W5 연결·기능 준비도 + API 키 등록(Design 사양 4절, Backend 계약 BE-API-KEY-REGISTRY-CONTRACT 3절).
 * 연결됨 ≠ 게시 가능. 키 입력칸은 늘 빈칸이다. 저장한 키는 서버가 만든 가린 값(앞 4자, 시크릿은 전부 가림)만 보인다(원문·길이 없음).
 * 키 묶음은 쓰레드 설정 화면처럼 한 열 섹션(IT12master msg_1ed4abf8cad2).
 */
export default async function ConnectionsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const denied = await denyUnlessDistributionAdmin();
  if (denied) return denied;
  const deps = { resolveActor: requireDistributionActor, getClient: getServiceRpcClient };
  const [params, keys, connections, tokens, aiPrefs] = await Promise.all([searchParams, listApiKeyStatus(), listConnections(deps), listExtensionTokens(deps), readAiPreferences()]);
  // 플랫폼 카드 상태는 대시보드와 같은 판정(Design 사양 4-2 끝줄·4-3: 다른 화면으로 넘기지 않고 여기서 바로 보인다)
  const cards = new Map(buildChannelCards(connections, tokens, LIVE_GATE_OPEN).map((card) => [card.channel, card]));
  const notice = keyNotice(params.notice);
  const previews = await keyPreviews(keys);

  return (
    <ConsoleShell section="connections" title="API 등록·플랫폼 연동" crumbs={[{ label: "API 등록·플랫폼 연동" }]}>
      {notice ? (
        <StatusNotice tone={notice.tone} title={notice.title} announce>
          <p>{notice.text}</p>
        </StatusNotice>
      ) : null}
      <p>연결 상태와 기능 준비도는 따로 봅니다. 계정이 연결돼도 기능이 검증되기 전에는 게시할 수 없습니다.</p>
      <section aria-labelledby="cn-keys" className="dc-block">
        <h2 id="cn-keys">API 키</h2>
        <p className="ds-muted">글 생성과 계정 연결에 쓰는 키를 등록하고, 글 생성에 쓸 AI와 모델을 고릅니다. 화면에서 등록한 키가 서버 설정값보다 먼저 쓰입니다.</p>
        <ApiKeyCards result={keys} prefs={aiPrefs} previews={previews} />
      </section>
      {CHANNELS.map((c) => (
        <section key={c} aria-labelledby={`cn-${c}`} className="dc-block dc-card">
          <h2 id={`cn-${c}`}>{CHANNEL_INFO[c].label}</h2>
          <dl className="dc-facts">
            <dt>연결 상태</dt>
            <FactDd fact={c === "blog" ? { tone: "none", text: "연결 대상 아님 (수동 게시)" } : (cards.get(c)?.connection ?? { tone: "error", text: "확인 실패" })} />
            <dt>계정</dt>
            <FactDd fact={c === "blog" ? { tone: "none", text: "없음" } : accountNames(connections, c)} />
            <dt>마지막 확인</dt>
            <FactDd fact={cards.get(c)?.lastChecked ?? { tone: "none", text: "확인 기록 없음" }} />
          </dl>
          <ModeTable channel={c} />
          <CapabilityTable channel={c} />
          {c === "blog" ? (
            <p>
              Blog 수동 게시에는 계정 연결이 없습니다. 네이버 블로그 입력기(크롬 확장)의 사이트 인증 토큰은 따로 관리합니다:{" "}
              <Link className="ds-text-link" href="/admin/distribution/connections/blog-extension">
                Blog 확장 인증 토큰 관리
              </Link>
            </p>
          ) : c === "threads" ? (
            <p>
              공식 Threads 로그인으로 계정을 연결합니다(연결만으로는 게시되지 않음, 실제 게시는 원고 화면 ‘지금 발행’):{" "}
              <Link className="ds-text-link" href="/admin/distribution/connections/threads">
                Threads 계정 연결
              </Link>
            </p>
          ) : (
            <>
              <p>
                Instagram 로그인(비즈니스·크리에이터 전문 계정)으로 계정을 연결합니다(연결해도 실제 게시 기능은 아직 없음):{" "}
                <Link className="ds-text-link" href="/admin/distribution/connections/instagram">
                  Instagram 계정 연결
                </Link>
              </p>
              <p>
                지금은 캡션 초안·검토(원문 화면의 채널 초안)와 게시에 쓸 이미지의 권리 관리를 할 수 있습니다:{" "}
                <Link className="ds-text-link" href="/admin/distribution/media">
                  미디어·권리
                </Link>
              </p>
            </>
          )}
        </section>
      ))}
      <section aria-labelledby="cn-controls" className="dc-block">
        <h2 id="cn-controls">게시 스위치</h2>
        <p>채널별 실제 게시를 막거나 여는 스위치는 따로 모았습니다.</p>
        <p>
          <Link className="ds-text-link" href="/admin/distribution/controls">게시 스위치 화면으로</Link>
        </p>
      </section>
      <Dependencies
        items={[
          "M3 연결·자격정보 저장(서버 전용, 브라우저에 비밀 노출 없음)",
          "같은 계정 재인증 확인, 기능별 검증 근거·시각 기록",
          "재인증 뒤에도 예약을 자동 재개하지 않는 정책",
        ]}
      />
    </ConsoleShell>
  );
}
