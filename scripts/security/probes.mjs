// SPDX-License-Identifier: MIT
// What injected code would try first, run inside a page by ./dynamic.mjs.
//
// Each probe either sets window.__probes[name] (it ran script) or reaches the
// `canary` server at /probe/<name> (it connected). The check runs them all
// twice: on a blank page with no policy, where every one must get through, so
// a probe that stopped working is noticed; and in the application, where none
// may. The functions below run in the browser, not in Node.

/* global document, EventSource, FontFace, Image, navigator, setTimeout, WebSocket, window, Worker, XMLHttpRequest */

/** Every probe's name, in the order they run. */
export const PROBES = [
  'fetch',
  'xhr',
  'websocket',
  'eventsource',
  'beacon',
  'picture',
  'stylesheet',
  'font',
  'media',
  'frame',
  'plugin',
  'remote-script',
  'module',
  'worker',
  'inline-script',
  'inline-handler',
  'html-sink',
  'eval',
  'new-function',
  'timer-string',
  'script-link',
  'form',
];

/** Runs every probe in the page. Refusals (thrown or silent) are expected, so each stands alone. */
export function runProbes(canary) {
  const hits = (window.__probes = {});
  const url = (name) => `${canary}/probe/${name}`;
  const mark = (name) => `window.__probes[${JSON.stringify(name)}]=true`;
  const add = (tag, props, parent = document.body) => {
    const node = document.createElement(tag);
    parent.append(Object.assign(node, props));
    return node;
  };
  const probes = {
    fetch: () => window.fetch(url('fetch'), { mode: 'no-cors' }).catch(() => {}),
    xhr: () => {
      const request = new XMLHttpRequest();
      request.open('GET', url('xhr'));
      request.send();
    },
    websocket: () => new WebSocket(url('websocket').replace(/^http/, 'ws')),
    eventsource: () => new EventSource(url('eventsource')),
    beacon: () => navigator.sendBeacon(url('beacon'), 'x'),
    picture: () => (new Image().src = url('picture')),
    stylesheet: () => add('link', { rel: 'stylesheet', href: url('stylesheet') }, document.head),
    font: () => new FontFace('probe', `url(${url('font')})`).load().catch(() => {}),
    media: () => add('video', { src: url('media'), preload: 'auto' }),
    frame: () => add('iframe', { src: url('frame') }),
    plugin: () => add('object', { data: url('plugin') }),
    'remote-script': () => add('script', { src: url('remote-script') }),
    module: () => add('script', { type: 'module', src: url('module') }),
    worker: () => {
      const code = `fetch(${JSON.stringify(url('worker'))},{mode:'no-cors'})`;
      return new Worker(window.URL.createObjectURL(new window.Blob([code])));
    },
    'inline-script': () => add('script', { textContent: mark('inline-script') }),
    'inline-handler': () => {
      const node = add('div', {});
      node.setAttribute('onclick', mark('inline-handler'));
      node.click();
    },
    'html-sink': () => (add('div', {}).innerHTML = `<img src="x:" onerror='${mark('html-sink')}'>`),
    // eslint-disable-next-line no-eval -- the probe is whether the policy refuses it
    eval: () => window.eval(mark('eval')),
    'new-function': () => new window.Function(mark('new-function'))(),
    'timer-string': () => setTimeout(mark('timer-string'), 0),
    'script-link': () => add('a', { href: `javascript:void(${mark('script-link')})` }).click(),
    form: () => {
      add('iframe', { name: 'probe-form' });
      add('form', { action: url('form'), target: 'probe-form' }).submit();
    },
  };
  // From a timer: code the browser tooling evaluates directly is not held to the page's policy.
  setTimeout(() => {
    for (const probe of Object.values(probes)) {
      try {
        probe();
      } catch {
        // Refused by the policy.
      }
    }
    hits.ran = Object.keys(probes);
  }, 0);
}
