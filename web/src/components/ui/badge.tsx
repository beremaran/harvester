import type { HTMLAttributes } from "react";

interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
    variant?: "default" | "outline" | "success" | "danger";
}

export function Badge({
    variant = "default",
    className,
    ...props
}: BadgeProps) {
    return (
        <span
            className={["badge", `badge-${variant}`, className]
                .filter(Boolean)
                .join(" ")}
            {...props}
        />
    );
}
