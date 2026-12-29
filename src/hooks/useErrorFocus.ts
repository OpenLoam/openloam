import { useCallback, useEffect, useRef, useState } from 'react';

/** Ties a field to its error message. Spread on the input; nothing is set while the field is fine. */
export function fieldErrorProps(invalid: boolean, messageId: string) {
  return invalid ? { 'aria-invalid': true as const, 'aria-describedby': messageId } : {};
}

/**
 * Focus on the first field with an error. Put `formRef` on the form and call `focusFirstError()` in the
 * same step as the error is set: the focus moves once the fields have got their `aria-invalid`.
 * Errors that belong to no field leave the focus where it is.
 */
export function useErrorFocus<T extends HTMLElement = HTMLFormElement>() {
  const formRef = useRef<T>(null);
  const [request, setRequest] = useState(0);
  useEffect(() => {
    if (request) formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [request]);
  const focusFirstError = useCallback(() => setRequest((n) => n + 1), []);
  return { formRef, focusFirstError };
}
