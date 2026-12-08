"use client";

import * as RadixSelect from "@radix-ui/react-select";
import * as Tooltip from "@radix-ui/react-tooltip";
import { useState } from "react";
import { fieldHelp } from "../../application/review-settings-copy";

type DashboardSelectOption = {
  readonly value: string;
  readonly label: string;
  readonly description?: string;
};

function DashboardFieldLabel({
  label,
  helpText,
}: {
  readonly label: string;
  readonly helpText: string;
}): React.ReactElement {
  return (
    <span className="relative block w-full min-w-0 pr-5">
      <span className="block min-w-0 truncate">{label}</span>
      <DashboardFieldHelp label={label} helpText={helpText} />
    </span>
  );
}

function DashboardFieldHelp({
  label,
  helpText,
}: {
  readonly label: string;
  readonly helpText: string;
}): React.ReactElement {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger asChild>
        <span
          role="button"
          tabIndex={0}
          aria-label={`${label} help`}
          onClick={(event) => event.stopPropagation()}
          className="absolute right-0 top-0 grid h-3.5 w-3.5 shrink-0 place-items-center rounded-full border border-slate-600/55 text-[0.55rem] font-bold lowercase leading-none tracking-normal text-slate-500 transition hover:border-slate-400/70 hover:text-slate-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-200"
        >
          i
        </span>
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content
          side="top"
          align="start"
          sideOffset={8}
          collisionPadding={12}
          className="z-[80] max-w-72 rounded-lg border border-cyan-200/20 bg-[var(--rr-surface-menu)] px-3 py-2 text-xs font-medium normal-case leading-5 tracking-normal text-slate-200 shadow-[0_18px_60px_rgba(0,0,0,0.62),0_0_44px_-30px_rgba(103,232,249,0.8)]"
        >
          {helpText}
          <Tooltip.Arrow className="fill-[var(--rr-surface-menu)]" />
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

const reviewLanguageSuggestions = [
  "English",
  "Russian",
  "Ukrainian",
  "Spanish",
  "Portuguese",
  "French",
  "German",
  "Italian",
  "Chinese",
  "Japanese",
  "Korean",
] as const;

export function DashboardReviewLanguageField({
  defaultValue,
  disabled,
}: {
  readonly defaultValue: string;
  readonly disabled: boolean;
}): React.ReactElement {
  const [value, setValue] = useState(defaultValue);
  const listId = "review-language-suggestions";
  return (
    <label className="grid min-w-0 gap-2 text-sm text-slate-300">
      <span className="font-mono text-xs font-semibold uppercase tracking-[0.14em] text-slate-400">
        <DashboardFieldLabel
          label="Review language"
          helpText={fieldHelp.reviewLanguage}
        />
      </span>
      <input
        name="reviewLanguage"
        type="text"
        value={value}
        onChange={(event) => setValue(event.target.value)}
        placeholder="English (default)"
        maxLength={40}
        autoComplete="off"
        spellCheck={false}
        list={listId}
        disabled={disabled}
        className={dashboardInputClassName}
      />
      <datalist id={listId}>
        {reviewLanguageSuggestions.map((language) => (
          <option key={language} value={language} />
        ))}
      </datalist>
    </label>
  );
}

export function DashboardNumberField({
  name,
  label,
  helpText,
  value,
  min,
  max,
  disabled,
  onValueChange,
}: {
  readonly name: string;
  readonly label: string;
  readonly helpText: string;
  readonly value: number;
  readonly min: number;
  readonly max: number;
  readonly disabled: boolean;
  readonly onValueChange: (value: number) => void;
}): React.ReactElement {
  return (
    <label className="grid min-w-0 gap-2 text-sm text-slate-300">
      <span className="font-mono text-xs font-semibold uppercase tracking-[0.14em] text-slate-400">
        <DashboardFieldLabel label={label} helpText={helpText} />
      </span>
      <input
        name={name}
        type="number"
        min={min}
        max={max}
        value={Math.min(value, max)}
        disabled={disabled}
        onChange={(event) => {
          const parsed = Number(event.target.value);
          if (Number.isFinite(parsed)) {
            onValueChange(Math.min(Math.max(parsed, min), max));
          }
        }}
        className={dashboardInputClassName}
      />
    </label>
  );
}

export function DashboardSelectField({
  name,
  label,
  helpText,
  value,
  disabled,
  options,
}: {
  readonly name: string;
  readonly label: string;
  readonly helpText: string;
  readonly value: string;
  readonly disabled: boolean;
  readonly options: readonly DashboardSelectOption[];
}): React.ReactElement {
  const [currentValue, setCurrentValue] = useState(value);
  const selectedOption = options.find(
    (option) => option.value === currentValue,
  );

  return (
    <label className="grid min-w-0 gap-2 text-sm text-slate-300">
      <span className="font-mono text-xs font-semibold uppercase tracking-[0.14em] text-slate-400">
        <DashboardFieldLabel label={label} helpText={helpText} />
      </span>
      <RadixSelect.Root
        name={name}
        value={currentValue}
        disabled={disabled}
        onValueChange={setCurrentValue}
      >
        <RadixSelect.Trigger
          aria-label={label}
          className={[
            dashboardInputClassName,
            "flex items-center justify-between gap-3 text-left",
          ].join(" ")}
        >
          <RadixSelect.Value>
            <span className="min-w-0 truncate">
              {selectedOption?.label ?? currentValue}
            </span>
          </RadixSelect.Value>
          <RadixSelect.Icon className="grid h-7 w-7 shrink-0 place-items-center text-cyan-100/80">
            <ChevronIcon open={false} />
          </RadixSelect.Icon>
        </RadixSelect.Trigger>
        <RadixSelect.Portal>
          <RadixSelect.Content
            position="popper"
            sideOffset={8}
            collisionPadding={12}
            className="z-[90] max-h-80 min-w-[var(--radix-select-trigger-width)] overflow-hidden rounded-xl border border-cyan-200/20 bg-[var(--rr-surface-menu)] p-1 text-cyan-50 shadow-[0_20px_70px_rgba(0,0,0,0.62),0_0_50px_-34px_rgba(103,232,249,0.8)]"
          >
            <RadixSelect.Viewport>
              {options.map((option) => (
                <RadixSelect.Item
                  key={option.value}
                  value={option.value}
                  textValue={option.label}
                  className="group flex cursor-pointer items-start gap-3 rounded-lg px-3 py-2 text-sm text-slate-300 outline-none transition data-[highlighted]:bg-cyan-300/[0.08] data-[highlighted]:text-cyan-50 data-[state=checked]:bg-cyan-300/[0.1]"
                >
                  <RadixSelect.ItemIndicator className="mt-0.5 grid h-4 w-4 shrink-0 place-items-center text-emerald-300">
                    ✓
                  </RadixSelect.ItemIndicator>
                  <RadixSelect.ItemText>
                    <span className="block font-semibold">{option.label}</span>
                    {option.description ? (
                      <span className="mt-0.5 block text-xs leading-5 text-slate-400">
                        {option.description}
                      </span>
                    ) : null}
                  </RadixSelect.ItemText>
                </RadixSelect.Item>
              ))}
            </RadixSelect.Viewport>
          </RadixSelect.Content>
        </RadixSelect.Portal>
      </RadixSelect.Root>
    </label>
  );
}

export function DashboardSwitchField({
  name,
  label,
  helpText,
  checked,
  disabled,
  onCheckedChange,
}: {
  readonly name: string;
  readonly label: string;
  readonly helpText: string;
  readonly checked: boolean;
  readonly disabled: boolean;
  readonly onCheckedChange: (checked: boolean) => void;
}): React.ReactElement {
  return (
    <label className="grid min-w-0 gap-2 text-sm text-slate-300">
      <span className="font-mono text-xs font-semibold uppercase tracking-[0.14em] text-slate-400">
        <DashboardFieldLabel label={label} helpText={helpText} />
      </span>
      <span className="flex min-h-11 w-full min-w-0 items-center justify-between gap-4 rounded-xl border border-cyan-200/15 bg-slate-950/80 px-3 py-2 text-cyan-50 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] transition hover:border-cyan-200/30 has-[:focus-visible]:border-cyan-300/55 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-cyan-300/20 has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50">
        <span className="min-w-0 truncate">
          {checked ? "Enabled" : "Disabled"}
        </span>
        <span className="relative shrink-0">
          <input
            className="peer sr-only"
            type="checkbox"
            name={name}
            aria-label={label}
            value="true"
            checked={checked}
            disabled={disabled}
            onChange={(event) => onCheckedChange(event.target.checked)}
          />
          <input type="hidden" name={name} value="false" disabled={disabled} />
          <span
            aria-hidden="true"
            className="relative block h-7 w-12 rounded-full border border-cyan-200/20 bg-slate-900 transition after:absolute after:left-1 after:top-1 after:block after:h-5 after:w-5 after:translate-x-0 after:rounded-full after:bg-slate-600 after:shadow-[0_8px_22px_rgba(0,0,0,0.32)] after:transition peer-checked:border-cyan-200/60 peer-checked:bg-cyan-300/20 peer-checked:after:translate-x-5 peer-checked:after:bg-cyan-100"
          />
        </span>
      </span>
    </label>
  );
}

const dashboardInputClassName =
  "min-h-11 w-full rounded-xl border border-cyan-200/15 bg-slate-950/80 px-3 py-2 text-cyan-50 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] outline-none transition placeholder:text-slate-500 hover:border-cyan-200/30 focus:border-cyan-300/55 focus:ring-2 focus:ring-cyan-300/20 disabled:cursor-not-allowed disabled:opacity-50";

export function ChevronIcon({
  open,
}: {
  readonly open: boolean;
}): React.ReactElement {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 16 16"
      className={[
        "h-4 w-4 shrink-0 text-cyan-100 transition",
        open ? "rotate-180" : "",
      ].join(" ")}
      fill="none"
    >
      <path
        d="m4 6 4 4 4-4"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
