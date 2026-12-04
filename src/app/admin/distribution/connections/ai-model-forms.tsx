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

/**
 * 글 생성 AI 고르기(블로그 키트 설정 화면의 '본문 생성 모델' 줄을 사이트 카드에 옮김). 서버 컴포넌트, 스크립트 없음.
 * - 목록은 공용 src/kits/shared/ai/content-models.ts 순서(최신순). 미리 골라 둔 값은 저장된 값, 없으면 맨 위 stable.
 * - 키·키 상태 외의 값(모델 이름)만 다룬다. 저장은 POST 서버 동작.
 */
export function AiProviderChoice({ prefs, keys }: { prefs: AiPrefReadResult; keys: readonly ApiKeyStatusDto[] }) {
  if (prefs.status !== "ok") return null;
  const writable = prefs.storage === "ready";
  const hasKey = (p: ContentProvider) => keys.find((k) => k.provider === CONTENT_PROVIDER_KEY[p])?.state !== "missing";
  return (
    <section id="cn-ai" aria-labelledby="cn-ai-title" className="dc-card">
      <h3 id="cn-ai-title">글 생성에 쓸 AI</h3>
      <p className="ds-muted">콘텐츠 배포 글 생성과 세 자동화 키트가 같은 선택을 씁니다. 모델 목록은 {CONTENT_MODELS_VERIFIED_AT}에 공급사 모델 목록으로 확인한 것입니다.</p>
      {writable ? null : (
        <StatusNotice tone="warning" title="저장 준비 전">
          <p>서버 저장 연결이 준비되지 않아 지금은 바꿀 수 없습니다.</p>
        </StatusNotice>
      )}
      <form className="ds-editor-fields" action={saveAiPreferenceAction}>
        <input type="hidden" name="key" value="content_provider" />
        <label htmlFor="ai-provider">공급자</label>
        <select id="ai-provider" name="value" defaultValue={prefs.prefs.provider} disabled={!writable}>
          {CONTENT_PROVIDERS.map((p) => (
            <option key={p} value={p} disabled={!hasKey(p)}>
              {hasKey(p) ? CONTENT_PROVIDER_LABELS[p] : `${CONTENT_PROVIDER_LABELS[p]} (키 등록 필요)`}
            </option>
          ))}
        </select>
        {writable ? (
          <div className="ds-actions">
            <button className="ds-button ds-button--primary" type="submit">공급자 저장</button>
          </div>
        ) : null}
      </form>
    </section>
  );
}

/** AI 키 카드 안 '본문 생성 모델' 고르기(Gemini는 이미지 모델도). */
export function AiModelForms({ provider, prefs, label }: { provider: ContentProvider; prefs: AiPrefReadResult; label: string }) {
  if (prefs.status !== "ok" || prefs.storage !== "ready") return null;
  const id = `ai-model-${provider}`;
  const saved = prefs.prefs.saved.includes(`model_${provider}`);
  return (
    <>
      <form className="ds-editor-fields" action={saveAiPreferenceAction}>
        <input type="hidden" name="key" value={`model_${provider}`} />
        <label htmlFor={id}>본문 생성 모델</label>
        <select id={id} name="value" defaultValue={prefs.prefs.models[provider]} aria-describedby={`${id}-help`}>
          {getContentModels(provider).map((m) => (
            <option key={m.value} value={m.value}>
              {modelOptionText(m)}
            </option>
          ))}
        </select>
        <p id={`${id}-help`} className="ds-muted">
          {saved ? "저장한 모델을 씁니다." : `아직 저장하지 않았습니다. 목록 맨 위(${getDefaultContentModel(provider)})를 골라 두었습니다.`} 미리보기 모델은 기본값이 되지 않습니다.
        </p>
        <div className="ds-actions">
          <button className="ds-button ds-button--secondary" type="submit">모델 저장<span className="ds-visually-hidden">{` — ${label}`}</span></button>
        </div>
      </form>
      {provider === "gemini" ? (
        <form className="ds-editor-fields" action={saveAiPreferenceAction}>
          <input type="hidden" name="key" value="image_model" />
          <label htmlFor="ai-image-model">이미지 생성 모델</label>
          <select id="ai-image-model" name="value" defaultValue={prefs.prefs.imageModel}>
            {IMAGE_MODEL_OPTIONS.map((m) => (
              <option key={m.value} value={m.value}>
                {imageModelLabel(m)}
              </option>
            ))}
          </select>
          <div className="ds-actions">
            <button className="ds-button ds-button--secondary" type="submit">이미지 모델 저장</button>
          </div>
        </form>
      ) : null}
    </>
  );
}
