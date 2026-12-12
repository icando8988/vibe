import type { Metadata } from "next";
import Link from "next/link";
import { StatusNotice } from "@/components/status-notice";
import { getHubSwitches, getSettings, type HubSwitch } from "@/server/publish-hub/service";
import { getHubImageCleanup } from "@/server/publish-hub/images-service";
import type { CleanupSettings } from "@/server/publish-hub/image-cleanup";
import { deletePasswordAction, savePasswordAction, saveSettingsAction, setImageCleanupModeAction, setSwitchAction, testConnectionAction } from "../actions";
import { HubForm } from "../_view/hub-form";
import { CONTROLS_HREF, longWhen } from "../_view/labels";
import { DoneNotice, PhBadge, publishGate, readLiveRows, SubMain } from "../_view/shell";

/**
 * 발행 연결 설정(FRONT-PUBLISH-HUB, Design 시안 settings.html): 워드프레스 연결·글 상태(임시 글 기본)·응용 프로그램 비밀번호(저장 여부만)·연결 시험,
 * 티스토리 '곧', 게시 스위치(여기서는 워드프레스만 바꿈, 사유 500자), 기존 연결 고리.
 * 기본 분류는 서버에 분류 목록이 없어 번호 칸으로 둔다(계약 3절 wpDefaultCategoryId).
 * 사진 정리(BE-PUBLISH-HUB-IMAGE-CLEANUP): 지금 방식·마지막 실행 숫자를 보이고, 끔과 세기만 사이만 바꾼다. 지우기는 보완·승인 전이라 막아 둔다.
 */
export const metadata: Metadata = { title: "발행 연결 설정", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

const TITLE = "발행 연결 설정";
const ON = { text: "켜짐", tone: "ok" } as const;
const OFF = { text: "스위치 꺼짐", tone: "off" } as const;
const UNKNOWN = { text: "확인 불가", tone: "off" } as const;

function SwitchLine({ name, on, note, children }: { name: string; on: boolean | null; note: string; children?: React.ReactNode }) {
  return (
    <li className="ds-ph-switch">
      <div className="ds-ph-switch-head">{name}<PhBadge badge={on === null ? UNKNOWN : on ? ON : OFF} /></div>
      {note ? <p className="ds-pp-when">{note}</p> : null}
      {children}
    </li>
  );
}

const CLEANUP_NAME: Record<CleanupSettings["mode"], string> = { off: "끔", count: "세기만", delete: "지우기" };
const CLEANUP_BADGE = { off: { text: "끔", tone: "off" }, count: { text: "세기만", tone: "info" }, delete: { text: "지우기", tone: "warn" } } as const;
/** 바이트 → "0바이트", "12.3KB", "4.5MB" */
const count = (n: number) => n.toLocaleString("ko-KR");
function sizeText(bytes: number): string {
  if (bytes < 1024) return `${bytes}바이트`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)}KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)}MB`;
}

function CleanupCard({ out }: { out: Awaited<ReturnType<typeof getHubImageCleanup>> }) {
  const c = out.ok ? out.data : null;
  const run = c?.lastRun ?? null;
  return (
    <section className="ds-ph-card" aria-labelledby="ic-title">
      <h2 id="ic-title">사진 정리</h2>
      <p>원문과 미리보기 어디에도 쓰지 않고 올린 지 7일이 지난 발행 사진을 매일 새벽 4시(한국 시간)에 찾습니다.</p>
      {!out.ok ? (
        <StatusNotice tone="warning" title="사진 정리 설정을 읽지 못했습니다"><p>{out.code === "NOT_CONFIGURED" ? "서버 설정이 아직 없습니다." : out.message}</p></StatusNotice>
      ) : null}
      {c ? (
        <>
          <p className="ds-ph-saved">
            <span>지금 방식</span><PhBadge badge={CLEANUP_BADGE[c.mode]} />
            {c.updatedAt ? <span className="ds-pp-when">{longWhen(c.updatedAt)} 바꿈</span> : null}
          </p>
          <h3 className="ds-ph-h3">마지막 실행</h3>
          {run ? (
            <ul>
              <li>{`${longWhen(run.at)}, ${CLEANUP_NAME[run.mode as CleanupSettings["mode"]] ?? run.mode} 방식`}</li>
              <li>{`찾은 사진 ${count(run.candidates)}개, ${sizeText(run.bytes)}`}</li>
              <li>{`지운 사진 ${count(run.deleted)}개, 못 지운 사진 ${count(run.failed)}개`}</li>
            </ul>
          ) : (
            <p className="ds-pp-when">아직 실행 기록이 없습니다.</p>
          )}
          <h3 className="ds-ph-h3">방식 바꾸기</h3>
          <HubForm action={setImageCleanupModeAction} hidden={{ expectedVersion: String(c.version) }}>
            <fieldset className="ds-ph-radio">
              <legend>정리 방식</legend>
              <label><input type="radio" name="mode" value="count" defaultChecked={c.mode === "count"} required /> 세기만(기본, 찾은 수와 크기만 적고 지우지 않음)</label>
              <label><input type="radio" name="mode" value="off" defaultChecked={c.mode === "off"} /> 끔(찾지도 않음)</label>
              <label><input type="radio" name="mode" value="delete" disabled /> 지우기(아직 못 고름)</label>
            </fieldset>
            <p className="ds-pp-when">지우기는 2주 동안 세기만으로 지켜본 뒤 주인님 승인을 받아 엽니다.</p>
            <button className="ds-button ds-button--secondary" type="submit">방식 저장</button>
          </HubForm>
        </>
      ) : null}
    </section>
  );
}

const swNote = (s: HubSwitch | undefined) => (s ? `${longWhen(s.updatedAt)} ${s.liveEnabled ? "켜짐" : "꺼짐"}${s.reason ? ` · 사유: ${s.reason}` : ""}` : "");

export default async function PublishSettingsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const gate = await publishGate(TITLE, "/admin/publish/settings", false);
  if ("page" in gate) return gate.page;
  const sp = await searchParams;
  const notice = typeof sp.notice === "string" ? sp.notice : undefined;
  const actorId = gate.actorId;
  const [settings, hubSw, live, cleanup] = await Promise.all([getSettings({ actorId }), getHubSwitches({ actorId }), readLiveRows(), getHubImageCleanup({ actorId })]);
  const s = settings.ok ? settings.data : null;
  const hub = hubSw.ok ? hubSw.data : [];
  const liveOn = (scope: string) => live?.find((r) => r.scope === scope)?.liveEnabled ?? null;
  const wp = hub.find((x) => x.scope === "wordpress");
  const ts = hub.find((x) => x.scope === "tistory");
  const bl = hub.find((x) => x.scope === "blogger");
  const global = hub.find((x) => x.scope === "global");

  return (
    <SubMain title={TITLE} crumb="연결 설정">
      <DoneNotice code={notice} />
      {!settings.ok ? <StatusNotice tone="error" title="설정을 불러오지 못했습니다"><p>{settings.message}</p></StatusNotice> : null}
      <div className="ds-ph-settings">
        <section className="ds-ph-card" aria-labelledby="wp-title">
          <h2 id="wp-title">워드프레스</h2>
          {s ? (
            <HubForm action={saveSettingsAction} hidden={{ expectedVersion: String(s.version), tistoryBlogUrl: s.tistoryBlogUrl ?? "" }}>
              <label>사이트 주소 <span className="ds-pp-hint">(https, 공개 주소)</span>
                <input type="url" name="wpSiteUrl" defaultValue={s.wpSiteUrl ?? ""} pattern="https://.+" />
              </label>
              <label>사용자 이름<input type="text" name="wpUsername" defaultValue={s.wpUsername ?? ""} autoComplete="off" /></label>
              <label>기본 분류 번호 <span className="ds-pp-hint">(워드프레스 분류 번호, 비워도 됨)</span>
                <input type="text" name="wpDefaultCategoryId" defaultValue={s.wpDefaultCategoryId === null ? "" : String(s.wpDefaultCategoryId)} inputMode="numeric" pattern="[0-9]*" />
              </label>
              <fieldset className="ds-ph-radio">
                <legend>글 상태</legend>
                <label><input type="radio" name="wpPostStatus" value="draft" defaultChecked={s.wpPostStatus === "draft"} /> 임시 글로 올리기(기본, 워드프레스 화면에서 확인 뒤 공개)</label>
                <label><input type="radio" name="wpPostStatus" value="publish" defaultChecked={s.wpPostStatus === "publish"} /> 바로 공개</label>
              </fieldset>
              <button className="ds-button ds-button--secondary" type="submit">설정 저장</button>
            </HubForm>
          ) : null}
          <h3 className="ds-ph-h3">응용 프로그램 비밀번호</h3>
          <p className="ds-ph-saved">
            <PhBadge badge={s?.wpPasswordSaved ? { text: "저장됨", tone: "ok" } : { text: "없음", tone: "off" }} />
            <span className="ds-pp-when">{s?.wpPasswordSaved ? "비밀번호는 다시 보여 주지 않습니다." : "워드프레스 사용자 화면에서 만든 응용 프로그램 비밀번호를 저장해 주세요."}</span>
          </p>
          <div className="ds-pp-acts">
            <details className="ds-pp-act">
              <summary>{s?.wpPasswordSaved ? "새 비밀번호로 바꾸기" : "비밀번호 저장"}</summary>
              <HubForm action={savePasswordAction} hidden={{}}>
                <label>응용 프로그램 비밀번호 <span className="ds-pp-hint">(24자, 띄어쓰기는 있어도 됨)</span>
                  <input type="password" name="password" autoComplete="new-password" required />
                </label>
                <button className="ds-button ds-button--primary" type="submit">비밀번호 저장</button>
              </HubForm>
            </details>
            {s?.wpPasswordSaved ? (
              <details className="ds-pp-act">
                <summary>비밀번호 지우기</summary>
                <HubForm action={deletePasswordAction} hidden={{ confirm: "yes" }}>
                  <p>지우면 워드프레스로 보낼 수 없습니다.</p>
                  <button className="ds-button ds-button--secondary" type="submit">지우기</button>
                </HubForm>
              </details>
            ) : null}
          </div>
          <h3 className="ds-ph-h3">연결 시험</h3>
          <HubForm action={testConnectionAction} hidden={{}} className="ds-ph-test">
            <p className="ds-pp-when">저장한 값으로 워드프레스에 물어봅니다. 글은 만들지 않습니다.</p>
            <button className="ds-button ds-button--secondary" type="submit">연결 시험</button>
          </HubForm>
        </section>

        <section className="ds-ph-card" aria-labelledby="ts-title">
          <h2 id="ts-title">티스토리</h2>
          <p>허브에서 글을 복사한 뒤 티스토리에서 직접 발행합니다.</p>
          {s ? (
            <HubForm action={saveSettingsAction} hidden={{
              expectedVersion: String(s.version),
              wpSiteUrl: s.wpSiteUrl ?? "",
              wpUsername: s.wpUsername ?? "",
              wpDefaultCategoryId: s.wpDefaultCategoryId === null ? "" : String(s.wpDefaultCategoryId),
              wpPostStatus: s.wpPostStatus,
            }}>
              <label>티스토리 블로그 주소
                <input type="url" name="tistoryBlogUrl" defaultValue={s.tistoryBlogUrl ?? ""} placeholder="https://내블로그.tistory.com" />
              </label>
              <button className="ds-button ds-button--secondary" type="submit">티스토리 주소 저장</button>
            </HubForm>
          ) : null}
        </section>

        <section className="ds-ph-card" aria-labelledby="sw-title">
          <h2 id="sw-title">게시 스위치</h2>
          <p>전체 스위치와 그곳 스위치가 모두 켜져야 실제로 보냅니다. 꺼져 있으면 발행을 눌러도 보내지 않고 &quot;스위치 꺼짐&quot;으로 남습니다.</p>
          {!hubSw.ok ? <StatusNotice tone="warning" title="스위치 상태를 읽지 못했습니다"><p>{hubSw.message}</p></StatusNotice> : null}
          <ul className="ds-ph-switches">
            <SwitchLine name="워드프레스" on={wp ? wp.liveEnabled : null} note={swNote(wp)}>
              {wp ? (
                <details className="ds-pp-act ds-pp-act--main">
                  <summary>{wp.liveEnabled ? "끄기" : "켜기"}</summary>
                  <HubForm action={setSwitchAction} hidden={{ scope: "wordpress", enabled: wp.liveEnabled ? "false" : "true", expectedVersion: String(wp.version) }}>
                    <label>사유 <span className="ds-pp-hint">(꼭 적기, 500자까지, 기록에 남습니다)</span>
                      <textarea name="reason" maxLength={500} required />
                    </label>
                    <button className="ds-button ds-button--secondary" type="submit">{wp.liveEnabled ? "끄기" : "켜기"}</button>
                  </HubForm>
                </details>
              ) : null}
            </SwitchLine>
            <SwitchLine name="티스토리" on={ts ? ts.liveEnabled : null} note={swNote(ts)}>
              {ts ? (
                <details className="ds-pp-act ds-pp-act--main">
                  <summary>{ts.liveEnabled ? "끄기" : "켜기"}</summary>
                  <HubForm action={setSwitchAction} hidden={{ scope: "tistory", enabled: ts.liveEnabled ? "false" : "true", expectedVersion: String(ts.version) }}>
                    <label>사유 <span className="ds-pp-hint">(꼭 적기, 500자까지, 기록에 남습니다)</span>
                      <textarea name="reason" maxLength={500} required />
                    </label>
                    <button className="ds-button ds-button--secondary" type="submit">{ts.liveEnabled ? "끄기" : "켜기"}</button>
                  </HubForm>
                </details>
              ) : null}
            </SwitchLine>
            <SwitchLine name="구글 블로그" on={bl ? bl.liveEnabled : null} note={swNote(bl)}>
              {bl ? (
                <details className="ds-pp-act ds-pp-act--main">
                  <summary>{bl.liveEnabled ? "끄기" : "켜기"}</summary>
                  <HubForm action={setSwitchAction} hidden={{ scope: "blogger", enabled: bl.liveEnabled ? "false" : "true", expectedVersion: String(bl.version) }}>
                    <label>사유 <span className="ds-pp-hint">(꼭 적기, 500자까지, 기록에 남습니다)</span>
                      <textarea name="reason" maxLength={500} required />
                    </label>
                    <button className="ds-button ds-button--secondary" type="submit">{bl.liveEnabled ? "끄기" : "켜기"}</button>
                  </HubForm>
                </details>
              ) : null}
            </SwitchLine>
            <SwitchLine name="전체" on={global ? global.liveEnabled : liveOn("global")} note="" />
            <SwitchLine name="쓰레드" on={liveOn("threads")} note="" />
            <SwitchLine name="인스타그램" on={liveOn("instagram")} note="" />
            <SwitchLine name="네이버 블로그" on={liveOn("blog")} note="" />
          </ul>
          <p>전체·쓰레드·인스타그램·네이버 블로그는 <Link href={CONTROLS_HREF}>게시 스위치 화면</Link>에서 바꿉니다.</p>
        </section>

        <CleanupCard out={cleanup} />

        <section className="ds-ph-card" aria-labelledby="ch-title">
          <h2 id="ch-title">기존 연결</h2>
          <p>쓰레드·인스타그램·네이버 블로그 계정 연결은 각 자동화 화면에서 합니다. <Link href="/admin/automation/threads">쓰레드 자동화</Link> · <Link href="/admin/automation/instagram">인스타 자동화</Link> · <Link href="/admin/automation/blog">블로그 자동화</Link></p>
        </section>
      </div>
    </SubMain>
  );
}
