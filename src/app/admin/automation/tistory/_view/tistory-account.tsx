"use client";

import { useActionState } from "react";
import { connectTistoryAction } from "../actions";

export function TistoryAccount({ blogName, expired }: { blogName: string | null; expired: boolean }) {
  const [result, action, pending] = useActionState(connectTistoryAction, { message: "" });
  return (
    <form action={action} className="ds-ph-form">
      {blogName ? <p>등록된 블로그 <strong>{blogName}.tistory.com</strong>{expired ? " · 연결 코드 만료" : ""}</p> : null}
      <label htmlFor="tistory-blog-address">내 티스토리 블로그 주소</label>
      <input id="tistory-blog-address" name="blog" defaultValue={blogName ? `https://${blogName}.tistory.com` : ""} placeholder="https://내블로그.tistory.com" required maxLength={200} />
      <button type="submit" className="ds-button ds-button--secondary" disabled={pending}>{blogName ? "연결 코드 다시 발급" : "블로그 등록 및 연결 코드 발급"}</button>
      <p role="status">{result.message}</p>
      {result.token ? <label>연결 코드<input readOnly value={result.token} onFocus={(event) => event.target.select()} /></label> : null}
    </form>
  );
}
