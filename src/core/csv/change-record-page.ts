// SPDX-License-Identifier: MIT
/**
 * The fixed style and script of a change record's page
 * (`change-record-html.ts`). Both are written into every record as they are
 * here, and the page's Content-Security-Policy allows them by their SHA-256
 * hashes and nothing else, so they never hold a value from the file.
 *
 * The script only checks files: it reads the record's JSON block and the
 * messages block, hashes each file dropped on the page or chosen with
 * `crypto.subtle.digest`, and says whether it is the file before or the one
 * after. It writes with `textContent` only and sends nothing anywhere
 * (the policy has no `connect-src`). It is plain ES2017 so that any current
 * browser runs it, and it never runs inside the app.
 */

/** The page's style: readable on screen and on paper, light or dark. */
export const CHANGE_RECORD_STYLE = `
:root { color-scheme: light dark; --line: #8a8a8a80; --mark: #8a8a8a24; --ok: #1a7f37; --bad: #b3261e; }
@media (prefers-color-scheme: dark) { :root { --ok: #6fdd8b; --bad: #ff8a80; } }
body { font: 15px/1.6 system-ui, sans-serif; margin: 2rem auto; max-width: 72rem; padding: 0 1rem; }
h1 { font-size: 1.5rem; line-height: 1.3; margin: 0 0 0.25rem; overflow-wrap: anywhere; }
h2 { font-size: 1.15rem; margin: 2rem 0 0.5rem; }
p { margin: 0.5rem 0; }
ul { margin: 0.5rem 0; padding-inline-start: 1.25rem; }
li { overflow-wrap: anywhere; }
table { border-collapse: collapse; margin: 0.5rem 0; }
th, td { border: 1px solid var(--line); padding: 0.25rem 0.5rem; text-align: start; vertical-align: top; }
thead th { position: sticky; top: 0; background: Canvas; }
tbody th { white-space: nowrap; }
.hash { font-family: ui-monospace, monospace; overflow-wrap: anywhere; }
.v { white-space: pre-wrap; overflow-wrap: anywhere; unicode-bidi: isolate; background: var(--mark); border-radius: 2px; }
.cc { font-size: 0.8em; border: 1px solid var(--line); border-radius: 2px; padding: 0 0.15em; margin: 0 0.05em; }
.empty { color: GrayText; font-style: italic; }
.note { white-space: pre-wrap; overflow-wrap: anywhere; border-inline-start: 3px solid var(--line); padding-inline-start: 0.75rem; }
.values { display: flex; flex-wrap: wrap; gap: 0.25rem 0.5rem; }
#drop { border: 2px dashed var(--line); border-radius: 0.5rem; padding: 1.25rem; text-align: center; }
#drop.over { border-color: Highlight; }
.ok { color: var(--ok); }
.bad { color: var(--bad); }
@media print { #checker { display: none; } thead th { position: static; } }
`;

/** The page's script: checks dropped or chosen files against the record's two hashes. */
export const CHANGE_RECORD_SCRIPT = `
(function () {
  'use strict';
  function read(id) { return JSON.parse(document.getElementById(id).textContent); }
  var record = read('change-record');
  var text = read('change-record-text');
  var box = document.getElementById('checker');
  var drop = document.getElementById('drop');
  var pick = document.getElementById('pick');
  var results = document.getElementById('results');
  var subtle = window.crypto && window.crypto.subtle;
  function say(template, name, hash) {
    return template.replace(/\\{(name|hash)\\}/g, function (whole, key) { return key === 'name' ? name : hash; });
  }
  function line(kind, message) {
    var item = document.createElement('li');
    item.className = kind;
    item.textContent = message;
    results.appendChild(item);
    return item;
  }
  function hex(buffer) {
    var bytes = new Uint8Array(buffer);
    var out = '';
    for (var i = 0; i < bytes.length; i++) { out += (bytes[i] < 16 ? '0' : '') + bytes[i].toString(16); }
    return out;
  }
  function check(file) {
    var item = line('', say(text.checking, file.name, ''));
    return file.arrayBuffer().then(function (buffer) {
      return subtle.digest('SHA-256', buffer);
    }).then(function (digest) {
      var hash = hex(digest);
      var before = hash === record.before.sha256;
      var after = hash === record.after.sha256;
      var key = before && after ? 'both' : before ? 'before' : after ? 'after' : 'neither';
      item.className = key === 'neither' ? 'bad' : 'ok';
      item.textContent = say(text[key], file.name, hash);
    }, function () {
      item.className = 'bad';
      item.textContent = say(text.failed, file.name, '');
    });
  }
  function checkAll(files) {
    var list = Array.prototype.slice.call(files || []);
    if (list.length === 0) { return; }
    if (!subtle) { line('bad', text.noCrypto); return; }
    list.reduce(function (done, file) { return done.then(function () { return check(file); }); }, Promise.resolve());
  }
  pick.addEventListener('change', function () { checkAll(pick.files); pick.value = ''; });
  document.addEventListener('dragover', function (event) { event.preventDefault(); drop.classList.add('over'); });
  document.addEventListener('dragleave', function (event) { if (!event.relatedTarget) { drop.classList.remove('over'); } });
  document.addEventListener('drop', function (event) {
    event.preventDefault();
    drop.classList.remove('over');
    checkAll(event.dataTransfer && event.dataTransfer.files);
  });
  box.hidden = false;
  if (!subtle) { line('bad', text.noCrypto); }
})();
`;
