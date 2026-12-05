import { type ButtonHTMLAttributes } from "react";
import { clsx } from "@/server/kit-instagram/lib/clsx";

type Variant = "primary" | "secondary" | "danger" | "ghost" | "facebook" | "instagram";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
}

const variantClasses: Record<Variant, string> = {
  primary: "bg-gradient-to-r from-pink-700 via-rose-700 to-purple-600 text-white font-bold shadow-sm hover:opacity-90 disabled:opacity-50",
  secondary: "bg-[#0d0f17] text-slate-200 border border-[#262c3d] hover:bg-[#1f2433] hover:text-white disabled:opacity-50",
  danger: "bg-rose-700 text-white hover:bg-rose-800 font-bold disabled:opacity-50",
  ghost: "bg-transparent text-slate-400 hover:bg-[#1f2433] hover:text-slate-100",
  // 계정 연결 방식 구분용: Facebook 로그인 = 파란색, Instagram 로그인 = 초록색
  // 흰 글자 대비 4.5 이상(2026-12-05 IT12master msg_e2c75a4abe8b): 올렸을 때 밝아지지 않고 한 단계 짙게, Instagram 초록·삭제 빨강은 평소 색부터 한 단계 짙게.
  facebook: "bg-blue-600 text-white hover:bg-blue-700 font-bold shadow-sm disabled:opacity-50",
  instagram: "bg-emerald-700 text-white hover:bg-emerald-800 font-bold shadow-sm disabled:opacity-50",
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
