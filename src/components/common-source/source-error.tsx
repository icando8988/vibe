import { errorView } from "./labels";
import type { SourceError } from "./types";

/** 저장 요청 키 숨은 칸. 값은 requestKeyFor(이전 키, 직전 오류)로 정한다(다시 시도 = 같은 키). */
export function RequestKeyField({ value }: { value: string }) {
  return <input type="hidden" name="request_key" value={value} />;
}

/**
 * 원문 저장·초안 만들기 오류 안내(BE 계약 3절 고정 코드, R2 보완 1 사진 가져오기).
 * 다시 시도할 수 있는 오류(사진 옮기기 실패, 사진 정리 중)만 [다시 시도](intent=retry). 키는 바깥 form의 RequestKeyField가 같은 값을 유지한다.
 */
export function SourceErrorNotice({ error }: { error: SourceError }) {
  const v = errorView(error);
  return (
    <div className={`ds-notice ds-notice--${v.tone} ds-cs-error`} role="alert">
      <strong className="ds-notice-title">{v.title}</strong>
      <p>{v.body}</p>
      {v.retry ? (
        <p className="ds-cs-error-act">
          <button className="ds-button ds-button--secondary" type="submit" name="intent" value="retry">다시 시도</button>
        </p>
      ) : null}
    </div>
  );
}
