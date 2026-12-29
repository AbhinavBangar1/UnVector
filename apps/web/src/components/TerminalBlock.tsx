interface TerminalBlockProps {
  title?: string;
  children: string;
  className?: string;
}

export function TerminalBlock({
  title = "zsh",
  children,
  className = "",
}: TerminalBlockProps) {
  return (
    <div
      className={[
        "overflow-hidden rounded-[10px] border border-[var(--uv-border-strong)] bg-[#FAF9F6] shadow-xs",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      {/* macOS-style title bar */}
      <div className="flex items-center justify-between border-b border-[var(--uv-border)] bg-[#ECEEF2] px-3.5 py-2 select-none">
        <div className="flex items-center gap-1.5" aria-hidden="true">
          <span className="h-2.5 w-2.5 rounded-full bg-[#FF5F56]" />
          <span className="h-2.5 w-2.5 rounded-full bg-[#FFBD2E]" />
          <span className="h-2.5 w-2.5 rounded-full bg-[#27C93F]" />
        </div>
        <span className="font-mono text-[0.71875rem] font-medium text-[#4B5563]">
          {title}
        </span>
        <span className="w-10" aria-hidden="true" />
      </div>

      <pre className="overflow-x-auto p-4 font-mono text-[0.78125rem] leading-[1.6] text-[#111827]">
        {children}
      </pre>
    </div>
  );
}
