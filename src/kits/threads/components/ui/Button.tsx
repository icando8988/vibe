import { type ButtonHTMLAttributes } from "react";
import { clsx } from "@/kits/threads/lib/clsx";

type Variant = "primary" | "secondary" | "danger" | "ghost" | "amber" | "dark";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
}

const variantClasses: Record<Variant, string> = {
  primary: "bg-white text-neutral-950 font-semibold hover:bg-neutral-200 disabled:bg-neutral-800 disabled:text-neutral-600 shadow-sm",
  secondary: "bg-neutral-800 text-neutral-200 border border-neutral-700 hover:bg-neutral-700 hover:text-white disabled:opacity-50",
  danger: "bg-red-600 text-white hover:bg-red-700 disabled:opacity-50",
  ghost: "bg-transparent text-neutral-400 hover:bg-neutral-800 hover:text-white",
  // 흰 카드 위 주 단추(12-06 주인님 "글씨 잘보이게 버튼배경색 채워"): primary(흰 바탕)는 흰 카드에서 바탕이 안 보여 짙은 바탕으로.
  dark: "bg-neutral-900 text-white font-semibold hover:bg-neutral-700 disabled:bg-neutral-300 disabled:text-neutral-700 shadow-sm",
  amber: "bg-gradient-to-r from-amber-700 to-amber-800 text-white font-semibold hover:from-amber-800 hover:to-amber-900 disabled:opacity-50 shadow-xs",
};

export function Button({ variant = "primary", className, ...props }: ButtonProps) {
  return (
    <button
      className={clsx(
        "inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2 max-sm:min-h-[44px] text-sm font-medium transition-colors disabled:cursor-not-allowed",
        variantClasses[variant],
        className,
      )}
      {...props}
    />
  );
}
