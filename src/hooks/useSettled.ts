import { useEffect, useState } from 'react';

/** The value once it has stayed the same for a moment: the first one at once, then not while someone is typing. */
export function useSettled<T>(value: T, ms = 500): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return settled;
}
