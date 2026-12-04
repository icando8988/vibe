import { StatusNotice } from "@/components/status-notice";
import type { ApiKeyListResult, ApiKeyStatusDto } from "@/server/distribution/api-keys/core";
import styles from "../overview.module.css";
import { deleteApiKeyAction, saveApiKeyAction } from "./api-key-actions";
import { AiModelForms, AiProviderChoice } from "./ai-model-forms";
import { KEY_ISSUE_URL, contentProviderOfKey, deleteWarning, keyAnchor, keyStateFact } from "./api-key-model";
import type { AiPrefReadResult } from "@/server/ai/preferences-core";
import { formatKst } from "./blog-extension/format";

const MARK = { value: "●", waiting: "○", error: "!", none: "–" } as const;

/**
 * API 키 카드 묶음(Design 사양 4-2, Backend 계약 3절). 서버 컴포넌트, 브라우저 스크립트 없음.
 * - 입력칸은 늘 빈칸이고 type=password, 저장은 POST 서버 동작이라 키가 주소에 남지 않는다.
 * - 등록·교체·삭제 양식은 카드 안 details로 펼친다(새 창·브라우저 확인 창 없음). 닫으면 취소.
 * - 저장소 준비 전(storage not_ready)이면 양식을 그리지 않고 안내만 둔다.
 */
export function ApiKeyCards({ result, prefs }: { result: ApiKeyListResult; prefs: AiPrefReadResult }) {
  if (result.status !== "ok") {
    return (
      <StatusNotice tone="error" title="API 키 상태를 불러오지 못했습니다">
        <p>{result.status === "denied" ? "승인된 관리자만 볼 수 있습니다. 로그인 상태를 확인하세요." : "잠시 뒤 다시 불러와 주세요."}</p>
      </StatusNotice>
    );
  }
  const writable = result.storage === "ready";
  return (
    <>
      {writable ? null : (
        <StatusNotice tone="warning" title="키 저장 준비 전">
          <p>서버의 암호화 설정이 준비되지 않아 지금은 키를 등록할 수 없습니다. 상태만 보여 드립니다.</p>
        </StatusNotice>
      )}
      <AiProviderChoice prefs={prefs} keys={result.keys} />
      <div className={styles.cards}>
        {result.keys.map((key) => (
          <KeyCard key={key.provider} item={key} writable={writable} prefs={prefs} />
        ))}
      </div>
    </>
  );
}

function KeyCard({ item, writable, prefs }: { item: ApiKeyStatusDto; writable: boolean; prefs: AiPrefReadResult }) {
  const aiProvider = contentProviderOfKey(item.provider);
  const issueUrl = KEY_ISSUE_URL[item.provider];
  const id = keyAnchor(item.provider);
  const keyName = ` — ${item.label}`;
  const fact = keyStateFact(item.state);
  const registered = item.state === "registered";
  return (
    <section id={id} className="dc-card" aria-labelledby={`${id}-title`}>
      <h3 id={`${id}-title`}>{item.label}</h3>
      <dl className="dc-facts">
        <dt>상태</dt>
        <dd className={fact.tone === "waiting" ? "ds-muted" : undefined} data-tone={fact.tone}>
          <span aria-hidden="true" className={styles.mark}>{MARK[fact.tone]}</span>
          {fact.text}
        </dd>
        <dt>쓰는 곳</dt>
        <dd>{item.usedBy.join(", ") || "—"}</dd>
        {registered ? (
          <>
            <dt>등록일</dt>
            <dd>{formatKst(item.registeredAt) ?? "기록 없음"}</dd>
            <dt>마지막 변경</dt>
            <dd>{formatKst(item.updatedAt) ?? "기록 없음"}</dd>
          </>
        ) : null}
        {issueUrl ? (
          <>
            <dt>키 발급</dt>
            <dd>
              <a href={issueUrl} rel="noopener noreferrer">공식 발급 화면<span className="ds-visually-hidden">{` — ${item.label}`}</span></a>
            </dd>
          </>
        ) : null}
      </dl>
      {aiProvider ? <AiModelForms provider={aiProvider} prefs={prefs} label={item.label} /> : null}
      {/* Design K1(DESIGN-DIST-DASHBOARD-R2-KEYS-CHECK): 단추가 카드마다 반복되므로 낭독에 키 이름을 붙인다(한 덩어리 문자열, 화면 글자는 그대로). */}
      {writable ? (
        <div className="ds-actions">
          <details>
            <summary className="ds-button ds-button--secondary">{registered ? "교체" : "등록"}<span className="ds-visually-hidden">{keyName}</span></summary>
            <form className="ds-editor-fields" action={saveApiKeyAction}>
              <input type="hidden" name="provider" value={item.provider} />
              <label htmlFor={`${id}-value`}>새 {item.label}</label>
              <input id={`${id}-value`} name="value" type="password" autoComplete="off" spellCheck={false} autoCapitalize="off" required aria-describedby={`${id}-help`} />
              <p id={`${id}-help`} className="ds-muted">저장하면 다시 보이지 않습니다. 바꾸려면 새 키를 넣어 교체하세요.</p>
              <div className="ds-actions">
                <button className="ds-button ds-button--primary" type="submit">저장<span className="ds-visually-hidden">{keyName}</span></button>
              </div>
            </form>
          </details>
          {registered ? (
            <details>
              <summary className="ds-button ds-button--secondary">삭제<span className="ds-visually-hidden">{keyName}</span></summary>
              <form className="ds-editor-fields" action={deleteApiKeyAction}>
                <input type="hidden" name="provider" value={item.provider} />
                <input type="hidden" name="confirm" value="yes" />
                <p>{deleteWarning(item)}</p>
                <div className="ds-actions">
                  <button className="ds-button ds-button--danger" type="submit">삭제<span className="ds-visually-hidden">{keyName}</span></button>
                </div>
              </form>
            </details>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
