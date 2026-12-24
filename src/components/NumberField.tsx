"use client";

import { useState } from "react";
import { typedNumber } from "@/lib/typed-number";

type Props = {
  label: string;
  value: number;
  min?: number;
  max?: number;
  disabled?: boolean;
  className?: string;
  onCommit: (value: number) => void;
};

/** Leaves the typing alone and applies the number on Return, on leaving the field, or from the arrows. */
export function NumberField({ label, value, min, max, disabled, className, onCommit }: Props) {
  const [entry, setEntry] = useState<string | null>(null);
  const finish = () => {
    if (entry === null) return;
    const n = typedNumber(entry, min, max);
    setEntry(null);
    if (n !== null && n !== value) onCommit(n);
  };
  return (
    <input
      type="number"
      aria-label={label}
      min={min}
      max={max}
      disabled={disabled}
      className={className}
      value={entry ?? value}
      onChange={(e) => {
        const typed = (e.nativeEvent as InputEvent).inputType;
        // The arrows change the value without typing, so they apply at once.
        if (typed) return setEntry(e.target.value);
        setEntry(null);
        const n = typedNumber(e.target.value, min, max);
        if (n !== null && n !== value) onCommit(n);
      }}
      onBlur={finish}
      onKeyDown={(e) => {
        if (e.key === "Enter") finish();
        if (e.key === "Escape") setEntry(null);
      }}
    />
  );
}
