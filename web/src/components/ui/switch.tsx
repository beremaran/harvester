import type { ButtonHTMLAttributes } from "react";

interface SwitchProps extends Omit<
    ButtonHTMLAttributes<HTMLButtonElement>,
    "onChange"
> {
    checked: boolean;
    onCheckedChange: (checked: boolean) => void;
}

export function Switch({
    checked,
    onCheckedChange,
    className,
    ...props
}: SwitchProps) {
    return (
        <button
            type="button"
            role="switch"
            aria-checked={checked}
            className={["switch", checked ? "is-checked" : "", className]
                .filter(Boolean)
                .join(" ")}
            onClick={() => onCheckedChange(!checked)}
            {...props}
        >
            <span className="switch-thumb" />
        </button>
    );
}
