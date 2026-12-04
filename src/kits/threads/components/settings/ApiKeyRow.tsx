import Link from "next/link";
import type { ApiKeyProvider } from "@/kits/threads/types/database.types";

interface ApiKeyRowProps {
  provider: ApiKeyProvider;
  label: string;
  configured: boolean;
}

export function ApiKeyRow({ provider, label, configured }: ApiKeyRowProps) {
  return (
    <div data-provider={provider} className="flex items-center justify-between gap-3 rounded-lg border border-neutral-200 bg-white p-4">
      <div>
        <p className="text-sm font-medium text-neutral-900">{label}</p>
        <p className="mt-1 text-xs text-neutral-500">{configured ? "공용 연결에 등록됨" : "공용 연결에 미등록"}</p>
      </div>
      <Link className="shrink-0 text-xs font-medium text-emerald-700 underline" href="/admin/distribution/connections#cn-keys">
        공용 설정 열기
      </Link>
    </div>
  );
}
