import { type InputHTMLAttributes } from "react";
import { clsx } from "@/kits/threads/lib/clsx";

export function Input({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      className={clsx(
        "w-full rounded-lg border border-neutral-300 px-3 py-2 max-sm:min-h-[44px] text-sm text-neutral-900 outline-none focus:border-neutral-900",
        className,
      )}
      {...props}
    />
  );
}
