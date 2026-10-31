import type { ButtonHTMLAttributes } from "react";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
    variant?: "default" | "outline" | "ghost";
    size?: "default" | "sm";
}

export function Button({
    className,
    variant = "default",
    size = "default",
    ...props
}: ButtonProps) {
    return (
        <button
            className={[
                "button",
                `button-${variant}`,
                `button-${size}`,
                className
            ]
                .filter(Boolean)
                .join(" ")}
            {...props}
        />
    );
}
