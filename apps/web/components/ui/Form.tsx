"use client";

import { useSyncExternalStore } from "react";

const never = () => () => {};
/** false in the server's HTML and until React has taken over the page, then true. */
export const useReady = () => useSyncExternalStore(never, () => true, () => false);

/**
 * A form handled in the browser. Until the page's script runs, its fields are disabled: on a slow device a press on
 * the submit button before that would make the browser send the form itself (a reload with the fields in the address)
 * and everything typed would be lost.
 */
export function Form({ className = "", children, ...props }: Omit<React.ComponentProps<"form">, "action"> & { onSubmit: React.FormEventHandler<HTMLFormElement> }) {
  const ready = useReady();
  return (
    <form {...props}>
      <fieldset disabled={!ready} className={`min-w-0 ${className}`}>
        {children}
      </fieldset>
    </form>
  );
}
