"use client";

import { useFormStatus } from "react-dom";
import { Button } from "@/components/kit-instagram/ui/Button";

// 결과 확인 필요(publish_unknown)·멈춘 게시 중 글을 다시 게시하는 단추(BE-INSTA-PUBLISH-SAFETY R2).
// 쓰레드 키트 RetryUnknownPublishButton과 같은 흐름: 인스타그램에서 안 올라간 것을 확인했다는 물음에 "확인"해야 보낸다.
function SubmitButton({ disabled }: { disabled?: boolean }) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" variant="secondary" disabled={disabled || pending}>
      {pending ? "다시 게시 중…" : "안 올라감 확인 — 다시 게시"}
    </Button>
  );
}

export function RetryUnknownPublishButton({
  action,
  postId,
  disabled,
}: {
  action: (formData: FormData) => void | Promise<void>;
  postId: string;
  disabled?: boolean;
}) {
  return (
    <form
      action={action}
      onSubmit={(event) => {
        if (!window.confirm("인스타그램에서 이 글이 올라가지 않은 것을 확인했습니다. 한 번 다시 게시할까요?")) {
          event.preventDefault();
        }
      }}
    >
      <input type="hidden" name="postId" value={postId} />
      <SubmitButton disabled={disabled} />
    </form>
  );
}
