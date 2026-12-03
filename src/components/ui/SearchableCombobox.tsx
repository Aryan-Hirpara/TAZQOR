"use client";

import React, {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";
import { ChevronDown, Search, X } from "lucide-react";
import { cn } from "@/lib/utils";

export interface SearchableComboboxProps<T> {
  id: string;
  name?: string;
  label?: string;
  ariaLabel?: string;
  required?: boolean;
  disabled?: boolean;
  placeholder: string;
  value: string;
  selectedDisplayValue: string;
  items: T[];
  getItemId: (item: T) => string;
  filterItems: (items: T[], query: string) => T[];
  renderItem: (
    item: T,
    state: { selected: boolean; active: boolean }
  ) => React.ReactNode;
  onSelect: (item: T) => void;
  onClear?: () => void;
  emptyMessage: string;
  helperFooter?: React.ReactNode;
  inputRef?: React.RefObject<HTMLInputElement | null>;
  className?: string;
  wrapperClassName?: string;
  dropdownMinWidth?: number;
}

interface FloatingBoxStyle {
  top?: number;
  bottom?: number;
  left: number;
  width: number;
  maxHeight: number;
}

export function SearchableCombobox<T>({
  id,
  name,
  label,
  ariaLabel,
  required = false,
  disabled = false,
  placeholder,
  value,
  selectedDisplayValue,
  items,
  getItemId,
  filterItems,
  renderItem,
  onSelect,
  onClear,
  emptyMessage,
  helperFooter,
  inputRef: externalInputRef,
  className,
  wrapperClassName,
  dropdownMinWidth = 0,
}: SearchableComboboxProps<T>) {
  const internalInputRef = useRef<HTMLInputElement>(null);
  const inputRef = externalInputRef ?? internalInputRef;
  const containerRef = useRef<HTMLDivElement>(null);
  const listboxRef = useRef<HTMLDivElement>(null);
  const listboxId = useId();

  const [isOpen, setIsOpen] = useState(false);
  const [hasTyped, setHasTyped] = useState(false);
  const [draftQuery, setDraftQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [floatingStyle, setFloatingStyle] = useState<FloatingBoxStyle | null>(null);
  const mounted = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false
  );

  const filteredItems = useMemo(() => {
    if (!hasTyped) return items;
    return filterItems(items, draftQuery);
  }, [items, filterItems, hasTyped, draftQuery]);

  const safeActiveIndex =
    filteredItems.length === 0
      ? -1
      : Math.min(Math.max(0, activeIndex), filteredItems.length - 1);

  const activeOptionId =
    isOpen && safeActiveIndex >= 0
      ? `${listboxId}-opt-${safeActiveIndex}`
      : undefined;

  const updatePosition = useCallback(() => {
    const anchor = containerRef.current;
    if (!anchor || typeof window === "undefined") return;
    const rect = anchor.getBoundingClientRect();
    const viewportH = window.innerHeight;
    const viewportW = window.innerWidth;

    const spaceBelow = Math.max(0, viewportH - rect.bottom - 12);
    const spaceAbove = Math.max(0, rect.top - 12);
    const openUpward = spaceBelow < 220 && spaceAbove > spaceBelow;

    const targetWidth = Math.min(
      Math.max(rect.width, dropdownMinWidth),
      Math.max(220, viewportW - 16)
    );
    const clampedLeft = Math.max(8, Math.min(rect.left, viewportW - targetWidth - 8));

    if (openUpward) {
      setFloatingStyle({
        bottom: viewportH - rect.top + 6,
        left: clampedLeft,
        width: targetWidth,
        maxHeight: Math.max(140, Math.min(320, spaceAbove)),
      });
    } else {
      setFloatingStyle({
        top: rect.bottom + 6,
        left: clampedLeft,
        width: targetWidth,
        maxHeight: Math.max(140, Math.min(320, spaceBelow)),
      });
    }
  }, [dropdownMinWidth]);

  useLayoutEffect(() => {
    if (!isOpen) return;
    updatePosition();
    const handleScrollOrResize = () => updatePosition();
    window.addEventListener("resize", handleScrollOrResize);
    window.addEventListener("scroll", handleScrollOrResize, true);
    return () => {
      window.removeEventListener("resize", handleScrollOrResize);
      window.removeEventListener("scroll", handleScrollOrResize, true);
    };
  }, [isOpen, updatePosition, filteredItems.length]);

  useEffect(() => {
    if (!isOpen) return;
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (containerRef.current?.contains(target)) return;
      if (listboxRef.current?.contains(target)) return;
      setIsOpen(false);
      setHasTyped(false);
      setDraftQuery("");
    };
    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || safeActiveIndex < 0) return;
    const activeEl = listboxRef.current?.querySelector<HTMLElement>(
      `[data-option-index="${safeActiveIndex}"]`
    );
    activeEl?.scrollIntoView({ block: "nearest" });
  }, [isOpen, safeActiveIndex]);

  const openMenu = () => {
    if (disabled) return;
    if (!isOpen) {
      setDraftQuery(selectedDisplayValue);
      setHasTyped(false);
      const selectedIdx = value
        ? items.findIndex((item) => getItemId(item) === value)
        : 0;
      setActiveIndex(selectedIdx >= 0 ? selectedIdx : 0);
      setIsOpen(true);
    }
  };

  const closeMenu = () => {
    setIsOpen(false);
    setHasTyped(false);
    setDraftQuery("");
  };

  const handleSelectOption = (item: T) => {
    onSelect(item);
    closeMenu();
  };

  const handleClear = () => {
    if (disabled) return;
    setDraftQuery("");
    setHasTyped(true);
    setActiveIndex(0);
    onClear?.();
    setIsOpen(true);
    inputRef.current?.focus();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing || disabled) return;

    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (!isOpen) {
        openMenu();
        return;
      }
      if (filteredItems.length > 0) {
        setActiveIndex((prev) => (prev + 1) % filteredItems.length);
      }
      return;
    }

    if (e.key === "ArrowUp") {
      e.preventDefault();
      if (!isOpen) {
        openMenu();
        return;
      }
      if (filteredItems.length > 0) {
        setActiveIndex((prev) =>
          prev <= 0 ? filteredItems.length - 1 : prev - 1
        );
      }
      return;
    }

    if (e.key === "Enter") {
      if (isOpen && safeActiveIndex >= 0 && filteredItems[safeActiveIndex]) {
        e.preventDefault();
        handleSelectOption(filteredItems[safeActiveIndex]);
      }
      return;
    }

    if (e.key === "Escape") {
      if (isOpen) {
        e.preventDefault();
        e.stopPropagation();
        closeMenu();
      }
      return;
    }

    if (e.key === "Tab") {
      closeMenu();
    }
  };

  const inputDisplayValue = isOpen
    ? hasTyped
      ? draftQuery
      : selectedDisplayValue
    : selectedDisplayValue;

  const showClearButton = !disabled && Boolean(onClear) && Boolean(value || (isOpen && hasTyped && draftQuery));

  return (
    <div ref={containerRef} className={cn("relative min-w-0 w-full", wrapperClassName)}>
      {label && (
        <label
          htmlFor={id}
          className="block text-[11px] font-light text-neutral-600 mb-1"
        >
          {label} {required && <span aria-hidden="true">*</span>}
        </label>
      )}

      {name && <input type="hidden" name={name} value={value} />}

      <div className="relative flex items-center">
        <Search
          className="w-3.5 h-3.5 text-neutral-400 pointer-events-none absolute left-3.5 z-10 shrink-0"
          aria-hidden="true"
        />

        <input
          ref={inputRef}
          id={id}
          type="text"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={isOpen}
          aria-controls={isOpen ? listboxId : undefined}
          aria-activedescendant={activeOptionId}
          aria-label={label ? undefined : ariaLabel}
          required={required}
          disabled={disabled}
          value={inputDisplayValue}
          placeholder={placeholder}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          enterKeyHint="search"
          onFocus={() => {
            openMenu();
          }}
          onClick={() => {
            openMenu();
          }}
          onChange={(e) => {
            const next = e.target.value;
            setDraftQuery(next);
            setHasTyped(true);
            setActiveIndex(0);
            if (!isOpen) setIsOpen(true);
            if (next === "" && value && onClear) {
              onClear();
            }
          }}
          onKeyDown={handleKeyDown}
          className={cn(
            "w-full min-w-0 h-10 rounded-full bg-white/90 border border-black/10 pl-9 text-xs font-medium text-neutral-900 placeholder:font-normal placeholder:text-neutral-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-black/20 disabled:opacity-60 transition-all truncate",
            showClearButton ? "pr-16" : "pr-9",
            className
          )}
        />

        <div className="absolute right-2 flex items-center gap-0.5">
          {showClearButton && (
            <button
              type="button"
              onClick={handleClear}
              aria-label={`Clear ${label || ariaLabel || "selection"}`}
              className="w-7 h-7 rounded-full flex items-center justify-center text-neutral-400 hover:text-neutral-900 hover:bg-black/5 transition-colors cursor-pointer"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            disabled={disabled}
            tabIndex={-1}
            aria-label={
              isOpen
                ? `Hide ${label || ariaLabel || "options"}`
                : `Show ${label || ariaLabel || "options"}`
            }
            onClick={() => {
              if (disabled) return;
              if (isOpen) {
                closeMenu();
              } else {
                openMenu();
                inputRef.current?.focus();
              }
            }}
            className="w-7 h-7 rounded-full flex items-center justify-center text-neutral-500 hover:text-neutral-900 hover:bg-black/5 disabled:opacity-40 transition-colors cursor-pointer"
          >
            <ChevronDown
              className={cn(
                "w-3.5 h-3.5 transition-transform",
                isOpen && "rotate-180"
              )}
              aria-hidden="true"
            />
          </button>
        </div>
      </div>

      {mounted &&
        isOpen &&
        floatingStyle &&
        createPortal(
          <div
            ref={listboxRef}
            id={listboxId}
            role="listbox"
            aria-label={`${label || ariaLabel || "Search"} options`}
            style={{
              position: "fixed",
              top: floatingStyle.top,
              bottom: floatingStyle.bottom,
              left: floatingStyle.left,
              width: floatingStyle.width,
              maxHeight: floatingStyle.maxHeight,
            }}
            className="z-[120] overflow-y-auto overscroll-contain rounded-2xl bg-white/95 backdrop-blur-2xl border border-black/10 shadow-[0_18px_42px_rgba(15,23,42,0.16)] p-1.5 space-y-1"
          >
            {filteredItems.length === 0 ? (
              <div className="px-3 py-5 text-center text-xs text-neutral-500">
                {emptyMessage}
              </div>
            ) : (
              filteredItems.map((item, idx) => {
                const itemId = getItemId(item);
                const selected = itemId === value;
                const active = idx === safeActiveIndex;
                return (
                  <div
                    key={itemId}
                    id={`${listboxId}-opt-${idx}`}
                    data-option-index={idx}
                    role="option"
                    tabIndex={-1}
                    aria-selected={selected}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => handleSelectOption(item)}
                    className={cn(
                      "w-full text-left rounded-xl px-3 py-2.5 transition-colors cursor-pointer select-none border",
                      selected
                        ? "bg-neutral-900 text-white border-neutral-900"
                        : active
                        ? "bg-neutral-100 text-neutral-900 border-black/5"
                        : "bg-transparent text-neutral-900 border-transparent hover:bg-neutral-100/80"
                    )}
                  >
                    {renderItem(item, { selected, active })}
                  </div>
                );
              })
            )}

            {helperFooter && (
              <div className="sticky bottom-0 mt-1 rounded-xl bg-neutral-50/95 border border-black/5 px-3 py-2 text-[11px] text-neutral-600">
                {helperFooter}
              </div>
            )}
          </div>,
          document.body
        )}
    </div>
  );
}
