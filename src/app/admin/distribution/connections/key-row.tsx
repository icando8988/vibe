"use client";

/**
 * API 키 한 줄(쓰레드 설정 화면 ApiKeyRow 배열을 사이트 모양으로 옮김, IT12master msg_1ed4abf8cad2).
 * - 줄: 이름 · 가린 값(또는 미등록) · 상태 / 오른쪽 수정·삭제. 미등록이면 입력칸+저장이 바로 보인다.
 * - 브라우저 부품은 펼침 상태만 갖는다. 저장·삭제는 지금 서버 동작(api-key-actions.ts) 그대로 POST하고,
 *   결과는 서버가 허용 목록 notice로 화면 위에 알린다(키 값은 주소·응답에 없음).
 * - 받는 값은 가린 글자뿐이다(원문은 서버 api-key-preview.ts 안에서만 쓰임). 입력칸은 늘 빈칸·password.
 * - 브라우저 확인 창 없음. 삭제는 줄 안에서 한 번 더 누르는 확인 단계.
 */
import { useId, useState } from "react";
import type { ApiKeyProvider } from "@/server/distribution/api-keys/core";
import { deleteApiKeyAction, saveApiKeyAction } from "./api-key-actions";
import styles from "./keys.module.css";

export type KeyRowItem = {
  provider: ApiKeyProvider;
  anchor: string;
  label: string;
  stateText: string;
  missing: boolean;
  registered: boolean;
  masked?: string;
  usedBy: string;
  issueUrl?: string;
  deleteText: string;
};

export function KeyRow({ item, writable }: { item: KeyRowItem; writable: boolean }) {
  const inputId = useId();
  const helpId = `${inputId}-help`;
  const [mode, setMode] = useState<"edit" | "delete" | null>(null);
  const keyName = ` — ${item.label}`;
  const showSave = writable && (item.missing || mode === "edit");

  return (
    <div id={item.anchor} data-provider={item.provider} className={styles.row}>
      <div className={styles.head}>
        <div className={styles.info}>
          <p className={styles.name}>{item.label}</p>
          <p className={styles.meta}>
            {item.masked ? `${item.masked} · ${item.stateText}` : item.stateText}
          </p>
          <p className={styles.uses}>
            쓰는 곳: {item.usedBy}
            {item.issueUrl ? (
              <>
                {" · "}
                <a href={item.issueUrl} rel="noopener noreferrer">공식 발급 화면<span className="ds-visually-hidden">{keyName}</span></a>
              </>
            ) : null}
          </p>
        </div>
        {writable && !item.missing && mode === null ? (
          <div className={styles.actions}>
            <button type="button" className={`ds-button ds-button--secondary ${styles.small}`} onClick={() => setMode("edit")}>수정<span className="ds-visually-hidden">{keyName}</span></button>
            {item.registered ? (
              <button type="button" className={`ds-button ds-button--danger ${styles.small}`} onClick={() => setMode("delete")}>삭제<span className="ds-visually-hidden">{keyName}</span></button>
            ) : null}
          </div>
        ) : null}
      </div>
      {showSave ? (
        <form className={styles.form} action={saveApiKeyAction}>
          <input type="hidden" name="provider" value={item.provider} />
          <label htmlFor={inputId} className="ds-visually-hidden">{`새 ${item.label}`}</label>
          <input id={inputId} name="value" type="password" autoComplete="off" spellCheck={false} autoCapitalize="off" required maxLength={512} autoFocus={mode === "edit"} placeholder={`${item.label} 입력`} aria-describedby={helpId} className={styles.input} />
          <button className={`ds-button ds-button--primary ${styles.small}`} type="submit">저장<span className="ds-visually-hidden">{keyName}</span></button>
          {mode === "edit" ? (
            <button className={`ds-button ds-button--secondary ${styles.small}`} type="button" onClick={() => setMode(null)}>취소<span className="ds-visually-hidden">{keyName}</span></button>
          ) : null}
          <p id={helpId} className={styles.help}>저장한 키는 앞 4자 정도만 보이게 가립니다. 시크릿 코드는 전부 가립니다.</p>
        </form>
      ) : null}
      {writable && mode === "delete" ? (
        <form className={styles.form} action={deleteApiKeyAction}>
          <input type="hidden" name="provider" value={item.provider} />
          <input type="hidden" name="confirm" value="yes" />
          <p className={styles.warn}>{item.deleteText}</p>
          <button className={`ds-button ds-button--danger ${styles.small}`} type="submit" autoFocus>삭제 확인<span className="ds-visually-hidden">{keyName}</span></button>
          <button className={`ds-button ds-button--secondary ${styles.small}`} type="button" onClick={() => setMode(null)}>취소<span className="ds-visually-hidden">{keyName}</span></button>
        </form>
      ) : null}
    </div>
  );
}
