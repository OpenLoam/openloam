import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { pathWithoutLang } from '@/lib/routes';

/** Titles often change twice, first to a loading text: wait until they have settled. */
export const SETTLE_MS = 400;
/** The new page has the same title, or none of its own yet. */
export const SAME_TITLE_MS = 1500;

/**
 * Says the page's title when the visitor goes to another page. The browser does that when a page is loaded,
 * but here the content is only exchanged, and nothing would be said.
 */
export function RouteAnnouncer() {
  const page = pathWithoutLang(useLocation().pathname);
  const [message, setMessage] = useState('');
  const announced = useRef<string | null>(null);
  const firstPath = useRef(page);

  useEffect(() => {
    // The first page is announced by the browser.
    if (firstPath.current === page && announced.current === null) return;
    announced.current = '';
    // Emptied, so that the same title is read out again: only a change is.
    setMessage('');
    const say = () => {
      if (document.title === announced.current) return;
      announced.current = document.title;
      setMessage(document.title);
    };
    let timer = window.setTimeout(say, SAME_TITLE_MS);
    let title = document.title;
    const observer = new MutationObserver(() => {
      if (document.title === title) return;
      title = document.title;
      window.clearTimeout(timer);
      timer = window.setTimeout(say, SETTLE_MS);
    });
    observer.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => { window.clearTimeout(timer); observer.disconnect(); };
  }, [page]);

  return <div aria-live="polite" aria-atomic="true" className="sr-only">{message}</div>;
}
