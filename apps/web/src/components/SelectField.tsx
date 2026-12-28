import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown } from "lucide-react";

export interface SelectOption<T extends string = string> {
  value: T;
  label: string;
}

interface SelectFieldProps<T extends string = string> {
  id: string;
  value: T;
  options: SelectOption<T>[];
  onChange: (value: T) => void;
  ariaLabel?: string;
  buttonClassName?: string;
}

export function SelectField<T extends string = string>({
  id,
  value,
  options,
  onChange,
  ariaLabel,
  buttonClassName,
}: SelectFieldProps<T>) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  const selected = options.find((o) => o.value === value) ?? options[0];

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative">
      <button
        id={id}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        onClick={() => setOpen((v) => !v)}
        className={[
          "flex w-full items-center justify-between gap-2 rounded-[7px] border bg-[var(--uv-card)] px-3 text-left text-[0.8125rem] text-[var(--uv-ink)] transition-colors focus:outline-none",
          buttonClassName ?? "h-[40px]",
          open
            ? "border-[#0B0F17]"
            : "border-[var(--uv-border)] hover:border-[var(--uv-border-strong)] focus:border-[#0B0F17]",
        ].join(" ")}
      >
        <span className="truncate">{selected?.label ?? value}</span>
        <ChevronDown
          className={[
            "h-3.5 w-3.5 shrink-0 text-[var(--uv-muted)] transition-transform",
            open ? "rotate-180" : "",
          ].join(" ")}
        />
      </button>

      {open && (
        <ul
          role="listbox"
          aria-labelledby={id}
          className="absolute left-0 right-0 z-30 mt-1 max-h-60 overflow-auto rounded-[8px] border border-[var(--uv-border)] bg-white py-1 shadow-[0_6px_20px_rgba(11,15,23,0.08)]"
        >
          {options.map((opt) => {
            const active = opt.value === value;
            return (
              <li key={opt.value} role="option" aria-selected={active}>
                <button
                  type="button"
                  onClick={() => {
                    onChange(opt.value);
                    setOpen(false);
                  }}
                  className={[
                    "flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-[0.8125rem] transition-colors",
                    active
                      ? "bg-[var(--uv-subtle)] font-medium text-[var(--uv-ink)]"
                      : "text-[var(--uv-ink-soft)] hover:bg-[var(--uv-subtle)] hover:text-[var(--uv-ink)]",
                  ].join(" ")}
                >
                  <span className="truncate">{opt.label}</span>
                  {active && <Check className="h-3.5 w-3.5 shrink-0 text-[var(--uv-ink)]" />}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
