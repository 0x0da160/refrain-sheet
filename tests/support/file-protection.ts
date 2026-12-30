// SPDX-License-Identifier: MIT
import type { FileProtection } from '../../src/app/ports/ui-port';

/** The protection of a file as a panel follows it, which `turnTo` changes from outside the panel. */
export function fileProtection(isOn = false): FileProtection & { turnTo(value: boolean): void } {
  const listeners = new Set<() => void>();
  const turnTo = (value: boolean): void => {
    isOn = value;
    listeners.forEach((listener) => listener());
  };
  return {
    isOn: () => isOn,
    turnOff: () => turnTo(false),
    onChange(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    turnTo,
  };
}
