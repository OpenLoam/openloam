import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleH5pMessage, installH5pResizeListener, MAX_EMBED_HEIGHT, parseEmbedHeight } from './h5pResize';

const ORIGIN = 'https://anna.h5p.com';
const SRC = `${ORIGIN}/content/1234567/embed`;

let iframe: HTMLIFrameElement;
let other: HTMLIFrameElement;
let post: ReturnType<typeof vi.fn>;

function send(data: unknown, origin = ORIGIN, source: MessageEventSource | null = iframe.contentWindow) {
  handleH5pMessage(new MessageEvent('message', { data, origin, source }));
}

beforeEach(() => {
  iframe = document.createElement('iframe');
  iframe.setAttribute('src', SRC);
  other = document.createElement('iframe');
  other.setAttribute('src', 'https://www.youtube.com/embed/abcdefghijk');
  document.body.append(iframe, other);
  post = vi.fn();
  vi.spyOn(iframe.contentWindow!, 'postMessage').mockImplementation(post as never);
});

afterEach(() => {
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('parseEmbedHeight', () => {
  it('accepts positive numbers, rounds up and refuses the rest', () => {
    expect(parseEmbedHeight(400)).toBe(400);
    expect(parseEmbedHeight(400.2)).toBe(401);
    for (const bad of [0, -5, NaN, Infinity, MAX_EMBED_HEIGHT + 1, '400', null, undefined, {}]) {
      expect(parseEmbedHeight(bad)).toBeNull();
    }
  });
});

describe('H5P-resize', () => {
  it('resize with a valid value sets the height', () => {
    send({ context: 'h5p', action: 'resize', scrollHeight: 640 });
    expect(iframe.style.height).toBe('640px');
  });

  it('ignores the wrong origin', () => {
    for (const o of ['https://evil.example', 'http://anna.h5p.com', 'https://a.b.h5p.com', 'https://anna.h5p.com:8443', 'https://h5p.com.evil.example']) {
      send({ context: 'h5p', action: 'resize', scrollHeight: 640 }, o);
    }
    expect(iframe.style.height).toBe('');
  });

  it('ignores the right origin from the wrong window (other iframe, window, null)', () => {
    send({ context: 'h5p', action: 'resize', scrollHeight: 640 }, ORIGIN, other.contentWindow);
    send({ context: 'h5p', action: 'resize', scrollHeight: 640 }, ORIGIN, window);
    send({ context: 'h5p', action: 'hello' }, ORIGIN, null);
    expect(iframe.style.height).toBe('');
    expect(other.style.height).toBe('');
    expect(post).not.toHaveBeenCalled();
  });

  it('ignores an iframe whose src does not match the H5P rule', () => {
    iframe.setAttribute('src', 'https://anna.h5p.com/annat');
    send({ context: 'h5p', action: 'resize', scrollHeight: 640 });
    expect(iframe.style.height).toBe('');
  });

  it('ignores the wrong context and invalid data', () => {
    send({ context: 'annat', action: 'resize', scrollHeight: 640 });
    send('resize');
    send(null);
    send({ context: 'h5p', action: 'okänd', scrollHeight: 640 });
    expect(iframe.style.height).toBe('');
  });

  it('ignores invalid heights', () => {
    for (const h of [-1, 0, NaN, Infinity, MAX_EMBED_HEIGHT + 1, '300', undefined]) {
      send({ context: 'h5p', action: 'resize', scrollHeight: h });
    }
    expect(iframe.style.height).toBe('');
  });

  it('hello is answered only to the right window with the exact origin', () => {
    send({ context: 'h5p', action: 'hello' });
    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith({ context: 'h5p', action: 'hello' }, ORIGIN);
  });

  it('prepareResize sets the height and replies resizePrepared', () => {
    send({ context: 'h5p', action: 'prepareResize', scrollHeight: 500, clientHeight: 300 });
    expect(iframe.style.height).toBe('500px');
    expect(post).toHaveBeenCalledWith({ context: 'h5p', action: 'resizePrepared' }, ORIGIN);
  });

  it('the listener is attached and cleaned up', () => {
    const add = vi.spyOn(window, 'addEventListener');
    const remove = vi.spyOn(window, 'removeEventListener');
    const off = installH5pResizeListener();
    expect(add).toHaveBeenCalledWith('message', handleH5pMessage);
    off();
    expect(remove).toHaveBeenCalledWith('message', handleH5pMessage);
  });
});
