"use client";

import { useFormStatus } from "react-dom";
import { Button } from "@/kits/threads/components/ui/Button";

function SubmitButton() {
  const { pending } = useFormStatus();
  return <Button type="submit" variant="secondary" disabled={pending}>{pending ? "재게시 중…" : "안 올라감 확인 — 다시 게시"}</Button>;
}

export function RetryUnknownPublishButton({ action, postId }: { action: (formData: FormData) => void | Promise<void>; postId: string }) {
  return (
    <form action={action} onSubmit={(event) => {
      if (!window.confirm("Threads에서 이 글이 게시되지 않은 것을 확인했습니다. 한 번 다시 게시할까요?")) {
        event.preventDefault();
      }
    }}>
      <input type="hidden" name="postId" value={postId} />
      <SubmitButton />
    </form>
  );
}
