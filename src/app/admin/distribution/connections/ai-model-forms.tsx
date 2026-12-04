import { StatusNotice } from "@/components/status-notice";
import {
  CONTENT_MODELS_VERIFIED_AT,
  CONTENT_PROVIDER_KEY,
  CONTENT_PROVIDER_LABELS,
  CONTENT_PROVIDERS,
  IMAGE_MODEL_OPTIONS,
  getContentModels,
  getDefaultContentModel,
  imageModelLabel,
  type ContentProvider,
} from "@/kits/shared/ai/content-models";
import type { AiPrefReadResult } from "@/server/ai/preferences-core";
import type { ApiKeyStatusDto } from "@/server/distribution/api-keys/core";
import { saveAiPreferenceAction } from "./ai-preference-actions";
import { modelOptionText } from "./api-key-model";
import styles from "./keys.module.css";

/**
 * 글 생성 AI 고르기(섹션 1, 쓰레드 설정 화면의 '수동 글쓰기 모델' 줄처럼 이름·선택 칸·저장이 한 줄). 서버 컴포넌트, 스크립트 없음.
 * - 공급자 한 줄 + 공급자별 '본문 생성 모델' 한 줄(Gemini는 이미지 모델 한 줄 더). 예전에는 AI 키 카드 안에 흩어져 있었다.
 * - 목록은 공용 src/kits/shared/ai/content-models.ts 순서(최신순). 미리 골라 둔 값은 저장된 값, 없으면 맨 위 stable.
 * - 키·키 상태 외의 값(모델 이름)만 다룬다. 저장은 POST 서버 동작(ai-preference-actions.ts 그대로).
 */
export function AiProviderChoice({ prefs, keys }: { prefs: AiPrefReadResult; keys: readonly ApiKeyStatusDto[] }) {
  if (prefs.status !== "ok") return null;
  const writable = prefs.storage === "ready";
  const hasKey = (p: ContentProvider) => keys.find((k) => k.provider === CONTENT_PROVIDER_KEY[p])?.state !== "missing";
  return (
    <section id="cn-ai" aria-labelledby="cn-ai-title" className={`dc-card ${styles.section}`}>
      <h3 id="cn-ai-title">글 생성에 쓸 AI</h3>
      <p className={styles.note}>콘텐츠 배포 글 생성과 세 자동화 키트가 같은 선택을 씁니다. 모델 목록은 {CONTENT_MODELS_VERIFIED_AT}에 공급사 모델 목록으로 확인한 것입니다.</p>
      {writable ? null : (
        <StatusNotice tone="warning" title="저장 준비 전">
          <p>서버 저장 연결이 준비되지 않아 지금은 바꿀 수 없습니다.</p>
        </StatusNotice>
      )}
      <form className={`${styles.row} ${styles.pick}`} action={saveAiPreferenceAction}>
        <input type="hidden" name="key" value="content_provider" />
        <label htmlFor="ai-provider" className={styles.pickLabel}>공급자</label>
        <select id="ai-provider" name="value" defaultValue={prefs.prefs.provider} disabled={!writable} className={styles.select}>
          {CONTENT_PROVIDERS.map((p) => (
            <option key={p} value={p} disabled={!hasKey(p)}>
              {hasKey(p) ? CONTENT_PROVIDER_LABELS[p] : `${CONTENT_PROVIDER_LABELS[p]} (키 등록 필요)`}
            </option>
          ))}
        </select>
        {writable ? (
          <button className={`ds-button ds-button--primary ${styles.small}`} type="submit">공급자 저장</button>
        ) : null}
      </form>
      {CONTENT_PROVIDERS.map((p) => (
        <AiModelForms key={p} provider={p} prefs={prefs} label={CONTENT_PROVIDER_LABELS[p]} />
      ))}
    </section>
  );
}

/** 공급자별 '본문 생성 모델' 한 줄(Gemini는 이미지 모델 한 줄 더). */
export function AiModelForms({ provider, prefs, label }: { provider: ContentProvider; prefs: AiPrefReadResult; label: string }) {
  if (prefs.status !== "ok" || prefs.storage !== "ready") return null;
  const id = `ai-model-${provider}`;
  const saved = prefs.prefs.saved.includes(`model_${provider}`);
  return (
    <>
      <form className={`${styles.row} ${styles.pick}`} action={saveAiPreferenceAction}>
        <input type="hidden" name="key" value={`model_${provider}`} />
        <label htmlFor={id} className={styles.pickLabel}>{label} 본문 생성 모델</label>
        <select id={id} name="value" defaultValue={prefs.prefs.models[provider]} aria-describedby={`${id}-help`} className={styles.select}>
          {getContentModels(provider).map((m) => (
            <option key={m.value} value={m.value}>
              {modelOptionText(m)}
            </option>
          ))}
        </select>
        <button className={`ds-button ds-button--secondary ${styles.small}`} type="submit">모델 저장<span className="ds-visually-hidden">{` — ${label}`}</span></button>
        <p id={`${id}-help`} className={styles.help}>
          {saved ? "저장한 모델을 씁니다." : `아직 저장하지 않았습니다. 목록 맨 위(${getDefaultContentModel(provider)})를 골라 두었습니다.`} 미리보기 모델은 기본값이 되지 않습니다.
        </p>
      </form>
      {provider === "gemini" ? (
        <form className={`${styles.row} ${styles.pick}`} action={saveAiPreferenceAction}>
          <input type="hidden" name="key" value="image_model" />
          <label htmlFor="ai-image-model" className={styles.pickLabel}>{label} 이미지 생성 모델</label>
          <select id="ai-image-model" name="value" defaultValue={prefs.prefs.imageModel} className={styles.select}>
            {IMAGE_MODEL_OPTIONS.map((m) => (
              <option key={m.value} value={m.value}>
                {imageModelLabel(m)}
              </option>
            ))}
          </select>
          <button className={`ds-button ds-button--secondary ${styles.small}`} type="submit">이미지 모델 저장</button>
        </form>
      ) : null}
    </>
  );
}
