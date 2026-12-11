import { type ButtonHTMLAttributes } from "react";
import { clsx } from "@/kits/wp/lib/clsx";

type Variant = "primary" | "secondary" | "danger" | "ghost" | "muted" | "info";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
}

const variantClasses: Record<Variant, string> = {
  primary: "bg-neutral-900 text-white hover:bg-neutral-700 disabled:bg-neutral-300 disabled:text-neutral-600",
  secondary: "bg-white text-neutral-900 border border-neutral-300 hover:bg-neutral-50",
  danger: "bg-red-600 text-white hover:bg-red-700 disabled:bg-red-300 disabled:text-red-900",
  ghost: "bg-transparent text-neutral-600 hover:bg-neutral-100",
  muted: "bg-neutral-600 text-white border border-neutral-600 hover:bg-neutral-500",
  info: "bg-blue-600 text-white hover:bg-blue-700 disabled:bg-blue-300 disabled:text-blue-900",
};

export function Button({ variant = "primary", className, ...props }: ButtonProps) {
  return (
    <button
      className={clsx(
        "inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition-colors disabled:cursor-not-allowed",
        variantClasses[variant],
        className,
      )}
      {...props}
    />
  );
}
