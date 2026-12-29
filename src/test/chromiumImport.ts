/**
 * An `import()` that behaves like Chromium's in tests: a file that could not be fetched is remembered
 * as broken for the life of the page, and never asked for again.
 */
export function chromiumImport<T>(module: T) {
  const file = {
    there: true,
    /** What the site answers when the file is asked for. */
    fetches: 0,
    failed: false,
    importer: async (): Promise<T> => {
      if (!file.failed) {
        file.fetches += 1;
        file.failed = !file.there;
      }
      if (file.failed) throw new TypeError(`Failed to fetch dynamically imported module: ${FILE}`);
      return module;
    },
  };
  return file;
}

export const FILE = 'http://localhost/assets/Part-abc.js';

/** `fetch` for a site: no connection, the file is there, or it is gone (404, or the start page with 200). */
export const site = (state: () => 'down' | 'there' | 'gone' | 'startpage') => async (): Promise<Response> => {
  const now = state();
  if (now === 'down') throw new TypeError('Failed to fetch');
  return {
    ok: now !== 'gone',
    status: now === 'gone' ? 404 : 200,
    headers: new Headers({ 'content-type': now === 'there' ? 'text/javascript' : 'text/html' }),
  } as Response;
};
