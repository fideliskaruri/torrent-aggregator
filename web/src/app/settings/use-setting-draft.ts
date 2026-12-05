import { useState, type Dispatch, type SetStateAction } from "react";

/** Refresh pristine fields without replacing unsaved or in-flight edits. */
export function useSettingDraft<T>(saved: T, saving = false): [T, Dispatch<SetStateAction<T>>] {
  const [state, setState] = useState({ saved, value: saved, edited: false });
  let current = state;
  if (!Object.is(state.saved, saved)) {
    const value = state.edited ? state.value : saved;
    current = { saved, value, edited: !Object.is(value, saved) };
  } else if (!saving && state.edited && Object.is(state.value, saved)) {
    current = { ...state, edited: false };
  }
  // Adjust during render so a refresh cannot paint an outdated pristine value.
  // This updates this component only, without remounting its focused controls.
  if (current !== state) setState(current);
  const setValue: Dispatch<SetStateAction<T>> = (value) => setState((previous) => {
    const next = typeof value === "function"
      ? (value as (previous: T) => T)(previous.value)
      : value;
    return { ...previous, value: next, edited: saving || !Object.is(next, previous.saved) };
  });
  return [current.value, setValue];
}
