import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { Check, ChevronDown } from "lucide-react";
import "./theme-select.css";

type Option = { value: string; label: string };
type Popup = { index: number; above: boolean; maxHeight: number };

export default function ThemeSelect({ label, labelText = label, className = "", value, options, onChange }: {
  label: string;
  labelText?: string;
  className?: string;
  value: string;
  options: Option[];
  onChange: (value: string) => void;
}) {
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const listbox = useRef<HTMLDivElement>(null);
  const [popup, setPopup] = useState<Popup | null>(null);
  const selectedIndex = Math.max(0, options.findIndex((option) => option.value === value));
  const activeIndex = popup ? Math.min(popup.index, options.length - 1) : null;
  const open = activeIndex !== null;

  useEffect(() => {
    if (!open) return;
    function dismiss(event: PointerEvent) {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setPopup(null);
    }
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [open]);

  useEffect(() => {
    if (activeIndex === null) return;
    const list = listbox.current;
    const option = list?.children[activeIndex] as HTMLElement | undefined;
    if (!list || !option) return;
    const bottom = option.offsetTop + option.offsetHeight;
    if (option.offsetTop < list.scrollTop) list.scrollTop = option.offsetTop;
    if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
  }, [activeIndex]);

  function show(button: HTMLButtonElement, index: number) {
    button.focus({ preventScroll: true });
    const bounds = button.getBoundingClientRect();
    const below = window.innerHeight - bounds.bottom - 12;
    const above = bounds.top - 12;
    const openAbove = below < 220 && above > below;
    setPopup({ index, above: openAbove, maxHeight: Math.min(244, Math.max(80, openAbove ? above : below)) });
  }

  function select(index: number) {
    setPopup(null);
    const next = options[index]?.value;
    if (next !== undefined && next !== value) onChange(next);
  }

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    switch (event.key) {
      case "Escape":
        if (open) {
          event.preventDefault();
          event.stopPropagation();
          setPopup(null);
        }
        break;
      case "Enter":
      case " ":
        if (activeIndex !== null) {
          event.preventDefault();
          select(activeIndex);
        }
        break;
      case "ArrowDown":
      case "ArrowUp":
      case "Home":
      case "End": {
        event.preventDefault();
        let index = selectedIndex;
        if (event.key === "Home") index = 0;
        else if (event.key === "End") index = options.length - 1;
        else if (activeIndex !== null) {
          const direction = event.key === "ArrowDown" ? 1 : -1;
          index = Math.min(options.length - 1, Math.max(0, activeIndex + direction));
        }
        if (popup) setPopup({ ...popup, index });
        else show(event.currentTarget, index);
        break;
      }
    }
  }

  return <div className={`theme-select ${className}`.trim()} ref={root}
    onBlur={(event) => {
      if (!event.currentTarget.contains(event.relatedTarget)) setPopup(null);
    }}>
    <label htmlFor={id + "-trigger"}>{labelText}</label>
    <div className="theme-select-control">
      <button className="theme-select-trigger" type="button" role="combobox" id={id + "-trigger"}
        aria-label={label} aria-expanded={open}
        aria-controls={open ? id + "-options" : undefined}
        aria-activedescendant={open ? id + "-option-" + activeIndex : undefined}
        onKeyDown={onKeyDown}
        onClick={(event) => { if (open) setPopup(null); else show(event.currentTarget, selectedIndex); }}>
        <span>{options[selectedIndex]?.label}</span>
        <ChevronDown size={16} aria-hidden="true" />
      </button>
      {popup && <div role="listbox" id={id + "-options"} aria-label={label} tabIndex={-1}
        className="theme-select-options" data-above={popup.above} ref={listbox} style={{ maxHeight: popup.maxHeight }}>
        {options.map((option, index) => <div key={option.value} id={id + "-option-" + index} role="option"
          className="theme-select-option" aria-selected={option.value === value} data-active={index === activeIndex}
          onMouseDown={(event) => event.preventDefault()} onClick={() => select(index)}>
          <span>{option.label}</span>
          {option.value === value && <Check size={15} aria-hidden="true" />}
        </div>)}
      </div>}
    </div>
  </div>;
}
