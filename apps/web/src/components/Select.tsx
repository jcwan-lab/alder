import { type CSSProperties, type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Check, ChevronDown } from "lucide-react";
import "./select.css";

export type SelectOption = {
  value: string;
  label: string;
  badge?: string;
  meta?: string;
  icon?: ReactNode;
};

type Props = {
  value: string;
  options: readonly SelectOption[];
  disabled?: boolean;
  onChange: (value: string) => void;
  ariaLabel?: string;
  ariaLabelledBy?: string;
  size?: "default" | "compact";
  className?: string;
  placeholder?: string;
};

export function Select({
  value,
  options,
  disabled,
  onChange,
  ariaLabel,
  ariaLabelledBy,
  size = "default",
  className,
  placeholder,
}: Props) {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(() =>
    Math.max(0, options.findIndex((o) => o.value === value)),
  );
  const [menuStyle, setMenuStyle] = useState<CSSProperties>();
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const listboxId = useId();

  const selectedOption = options.find((o) => o.value === value);

  useLayoutEffect(() => {
    if (!open || !triggerRef.current) return;
    const updatePosition = () => {
      const rect = triggerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const gap = 6;
      const maxMenuHeight = 264;
      const estimatedHeight = Math.min(maxMenuHeight, options.length * 36 + 14);
      const spaceBelow = window.innerHeight - rect.bottom - gap - 8;
      const spaceAbove = rect.top - gap - 8;
      const openUpward = spaceBelow < estimatedHeight && spaceAbove > spaceBelow;
      const width = Math.max(rect.width, size === "compact" ? 156 : 180);
      const left = Math.min(Math.max(8, rect.left), Math.max(8, window.innerWidth - width - 8));

      setMenuStyle(
        openUpward
          ? {
              left,
              width,
              bottom: window.innerHeight - rect.top + gap,
              maxHeight: Math.min(maxMenuHeight, Math.max(120, spaceAbove)),
            }
          : {
              left,
              width,
              top: rect.bottom + gap,
              maxHeight: Math.min(maxMenuHeight, Math.max(120, spaceBelow)),
            },
      );
    };
    updatePosition();
    const onResize = () => updatePosition();
    const onScroll = (event: Event) => {
      if (menuRef.current && event.target instanceof Node && menuRef.current.contains(event.target)) {
        return;
      }
      setOpen(false);
    };
    window.addEventListener("resize", onResize);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      window.removeEventListener("resize", onResize);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [open, options.length, size]);

  useEffect(() => {
    if (!open) return;
    setActiveIndex(Math.max(0, options.findIndex((o) => o.value === value)));
    const onPointerDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open, options, value]);

  function choose(nextValue: string) {
    onChange(nextValue);
    setOpen(false);
    triggerRef.current?.focus();
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLButtonElement>) {
    if (disabled || options.length === 0) return;
    if (
      !open &&
      (event.key === "ArrowDown" ||
        event.key === "ArrowUp" ||
        event.key === "Enter" ||
        event.key === " ")
    ) {
      event.preventDefault();
      setOpen(true);
      return;
    }
    if (!open) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((i) => (i + 1) % options.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((i) => (i - 1 + options.length) % options.length);
    } else if (event.key === "Home") {
      event.preventDefault();
      setActiveIndex(0);
    } else if (event.key === "End") {
      event.preventDefault();
      setActiveIndex(options.length - 1);
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      const target = options[activeIndex];
      if (target) choose(target.value);
    }
  }

  return (
    <div
      className={className ? `alder-select ${className}` : "alder-select"}
      ref={rootRef}
      data-open={open}
      data-size={size}
      onClick={(e) => e.stopPropagation()}
    >
      <button
        ref={triggerRef}
        type="button"
        className="alder-select-trigger"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listboxId}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        onClick={() => setOpen((v) => !v)}
        onKeyDown={handleKeyDown}
      >
        {selectedOption?.icon}
        <span
          className="alder-select-name"
          data-placeholder={!selectedOption && !!placeholder}
        >
          {selectedOption?.label ?? placeholder ?? value}
        </span>
        {selectedOption?.badge && <span className="alder-select-badge">{selectedOption.badge}</span>}
        <ChevronDown className="alder-select-chevron" size={14} aria-hidden="true" />
      </button>
      {open && (
        <div
          ref={menuRef}
          className="alder-select-menu"
          style={menuStyle}
          id={listboxId}
          role="listbox"
          aria-label={ariaLabel}
          aria-labelledby={ariaLabelledBy}
          onClick={(e) => e.stopPropagation()}
        >
          {options.map((option, index) => {
            const selected = option.value === value;
            const highlighted = index === activeIndex;
            return (
              <button
                key={option.value || `__empty_${index}`}
                type="button"
                role="option"
                aria-selected={selected}
                data-highlighted={highlighted}
                className="alder-select-option"
                onMouseEnter={() => setActiveIndex(index)}
                onClick={() => choose(option.value)}
              >
                {option.icon}
                <span className="alder-select-option-name">{option.label}</span>
                {option.meta && <span className="alder-select-option-meta">{option.meta}</span>}
                {selected && <Check className="alder-select-check" size={14} aria-hidden="true" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
