import { StatusNotice } from "@/components/status-notice";
import type { ApiKeyListResult, ApiKeyProvider, ApiKeyStatusDto } from "@/server/distribution/api-keys/core";
import type { AiPrefReadResult } from "@/server/ai/preferences-core";
import { AiProviderChoice } from "./ai-model-forms";
import { KEY_ISSUE_URL, KEY_SECTIONS, deleteWarning, keyAnchor, keyStateFact } from "./api-key-model";
import { KeyRow, type KeyRowItem } from "./key-row";
import styles from "./keys.module.css";

/**
 * API 키 묶음(IT12master msg_1ed4abf8cad2: 4열 카드 격자 → 쓰레드 설정 화면 같은 한 열 섹션, 섹션 안 키마다 한 줄).
 * 1 글 생성에 쓸 AI 2 플랫폼 앱 키 3 AI 키 4 수집·사진 키 5 예약. 서버 컴포넌트이고, 줄 펼침만 KeyRow(브라우저)가 맡는다.
 * - 가린 값(previews)은 서버가 만든 가린 글자뿐이다. 원문·길이는 넘기지 않는다.
 * - 저장소 준비 전(storage not_ready)이면 입력·수정·삭제를 그리지 않고 상태만 보인다.
 */
export function ApiKeyCards({ result, prefs, previews }: { result: ApiKeyListResult; prefs: AiPrefReadResult; previews: Partial<Record<ApiKeyProvider, string>> }) {
  if (result.status !== "ok") {
    return (
      <StatusNotice tone="error" title="API 키 상태를 불러오지 못했습니다">
        <p>{result.status === "denied" ? "승인된 관리자만 볼 수 있습니다. 로그인 상태를 확인하세요." : "잠시 뒤 다시 불러와 주세요."}</p>
      </StatusNotice>
    );
  }
  const writable = result.storage === "ready";
  const byProvider = new Map(result.keys.map((k) => [k.provider, k]));
  return (
    <div className={styles.stack}>
      {writable ? null : (
        <StatusNotice tone="warning" title="키 저장 준비 전">
          <p>서버의 암호화 설정이 준비되지 않아 지금은 키를 등록할 수 없습니다. 상태만 보여 드립니다.</p>
        </StatusNotice>
      )}
      <AiProviderChoice prefs={prefs} keys={result.keys} />
      {KEY_SECTIONS.map((section) => (
        <section key={section.id} id={section.id} aria-labelledby={`${section.id}-title`} className={`dc-card ${styles.section}`}>
          <h3 id={`${section.id}-title`}>{section.title}</h3>
          <p className={styles.note}>{section.note}</p>
          {section.providers.map((provider) => {
            const key = byProvider.get(provider);
            return key ? <KeyRow key={provider} item={rowItem(key, previews[provider])} writable={writable} /> : null;
          })}
        </section>
      ))}
    </div>
  );
}

function rowItem(key: ApiKeyStatusDto, masked: string | undefined): KeyRowItem {
  return {
    provider: key.provider,
    anchor: keyAnchor(key.provider),
    label: key.label,
    stateText: keyStateFact(key.state).text,
    missing: key.state === "missing",
    registered: key.state === "registered",
    masked: key.state === "missing" ? undefined : masked,
    usedBy: key.usedBy.join(", ") || "—",
    issueUrl: KEY_ISSUE_URL[key.provider],
    deleteText: deleteWarning(key),
  };
}
