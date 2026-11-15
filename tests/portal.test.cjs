'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { parseHTML } = require('linkedom');

const portalRoot = path.resolve(__dirname, '../hot');
const source = (name) => fs.readFileSync(path.join(portalRoot, name), 'utf8');
const tick = () => new Promise((resolve) => setImmediate(resolve));

function fragment(data = {}, chap) {
  const defaults = { action: 'onLoginStart', loggedIn: 'no', loginUrl: '/login', statusUrl: '/status', logoutUrl: '/logout' };
  const attributes = Object.entries({ ...defaults, ...data }).map(([key, value]) => {
    const name = key.replace(/[A-Z]/g, (letter) => '-' + letter.toLowerCase());
    return `data-${name}="${encodeURIComponent(String(value))}"`;
  }).join(' ');
  const challenge = chap ? `<script type="text/plain" id="router-chap-id">${chap.id}</script><script type="text/plain" id="router-chap-challenge">${chap.challenge}</script>` : '';
  return `<!doctype html><html><body><div id="router-response" ${attributes}></div>${challenge}</body></html>`;
}

function reply(data, chap) {
  return { ok: true, status: 200, text: async () => fragment(data, chap) };
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function harness(options = {}) {
  const { window } = parseHTML(source('index.html'));
  const document = window.document;
  const createdFrames = [];
  const createElement = document.createElement.bind(document);
  document.createElement = function (name, ...args) {
    const element = createElement(name, ...args);
    if (String(name).toLowerCase() === 'iframe') createdFrames.push(element);
    return element;
  };
  const values = new Map(Object.entries(options.storage || {}));
  const storage = {
    getItem: (key) => values.has(key) ? values.get(key) : null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key)
  };
  const href = options.href || 'http://hotspot.test/index.html';
  const location = new URL(href);
  const requests = [];
  const timers = new Map();
  let timerId = 0;
  let responder = options.respond || (() => reply());
  function fetch(url, init) {
    const request = { url: new URL(url), init, method: init.method, fields: init.body ? new URLSearchParams(init.body) : null };
    requests.push(request);
    let result;
    try { result = responder(request, requests.length); } catch (error) { result = Promise.reject(error); }
    return new Promise((resolve, reject) => {
      const abort = () => reject(new DOMException('Aborted', 'AbortError'));
      init.signal.addEventListener('abort', abort, { once: true });
      Promise.resolve(result).then(resolve, reject).finally(() => init.signal.removeEventListener('abort', abort));
    });
  }
  const context = vm.createContext({
    window, document, location, localStorage: storage,
    navigator: options.navigator || {}, DOMParser: window.DOMParser, URL, URLSearchParams,
    AbortController, DOMException, TypeError, fetch,
    setTimeout(callback, delay) { const id = ++timerId; timers.set(id, { callback, delay }); return id; },
    clearTimeout(id) { timers.delete(id); },
    console
  });
  vm.runInContext(source('assets/js/network-config-2027.js'), context);
  Object.assign(window.siteConfig, options.config || {});
  vm.runInContext(source('assets/js/md5-2027.js'), context);
  if (options.initialize) options.initialize(window, document);
  vm.runInContext(source('assets/js/portal-2027.js'), context);
  const $ = (id) => document.getElementById(id);
  function event(id, type) { $(id).dispatchEvent(new window.Event(type, { bubbles: true, cancelable: true })); }
  return {
    $, window, document, requests, values, timers, createdFrames,
    setResponder(next) { responder = next; },
    async settle() { await tick(); },
    async submit(username = 'card-2027', password = '') {
      $('username').value = username;
      $('password').value = password;
      event('login-form', 'submit');
      await tick();
    },
    async click(id) { event(id, 'click'); await tick(); },
    change(id) { event(id, 'change'); },
    fireTimer(delay) {
      const found = Array.from(timers).find(([, timer]) => timer.delay === delay);
      assert.ok(found, `Expected a pending ${delay}ms timer`);
      timers.delete(found[0]);
      found[1].callback();
    }
  };
}

function successRoute(request) {
  if (request.url.pathname === '/status') return reply({ action: 'onStatusQuery', loggedIn: 'yes', username: 'card-2027', bytesIn: '1024', bytesOut: '2048', remainingData: '4096', domain: '2M/4M|*no**' });
  if (request.method === 'POST') return reply({ action: 'onLoggedIn', loggedIn: 'yes' });
  return reply();
}

test('a confirmed cookie session remains visible when its first status refresh fails', async () => {
  const app = harness({ respond: (request) => request.url.pathname === '/status'
    ? { ok: false, status: 503, text: async () => '' }
    : reply({ loggedIn: 'yes', username: 'cookie-card' }) });
  await app.settle();
  assert.equal(app.$('status-panel').hidden, false);
  assert.equal(app.$('login-panel').hidden, true);
  assert.match(app.$('status-message').textContent, /تعذر تحديث الرصيد/);
});

test('a RouterOS logged-in="no" response keeps the login form visible', async () => {
  const app = harness();
  await app.settle();
  assert.equal(app.$('login-panel').hidden, false);
  assert.equal(app.$('status-panel').hidden, true);
  assert.equal(app.requests.length, 1);
  assert.equal(app.requests[0].method, 'GET');
  assert.equal(app.requests[0].url.searchParams.get('var'), 'callBack');
  assert.equal(app.$('connection-label').textContent, 'بوابة الشبكة');
  assert.equal(app.$('connection-mode').hidden, true);
});

test('speed selection and the update-blocking switch announce their current choices', async () => {
  const app = harness();
  await app.settle();
  assert.equal(app.$('selected-speed').textContent, 'تم اختيار سرعة متوسطة');
  app.$('speed-options').querySelectorAll('button')[4].dispatchEvent(new app.window.Event('click'));
  assert.equal(app.$('selected-speed').textContent, 'تم اختيار سرعة عالية جداً VIP');
  assert.equal(app.$('login-domain').value, '10M/20M|*no**');
  app.$('data-saver').checked = true;
  app.change('data-saver');
  assert.equal(app.$('login-domain').value, '10M/20M|*yes**');
});

test('quick links open one service view at a time without authenticating or expanding the other panels', async () => {
  const app = harness();
  await app.settle();
  for (const id of ['packages', 'qr-section', 'sales-section', 'help']) {
    assert.equal(Boolean(app.$(id).open), false);
    const anchor = app.document.querySelector('a[data-open-panel="' + id + '"]');
    assert.ok(anchor, 'Missing quick link for ' + id);
    anchor.dispatchEvent(new app.window.Event('click', { bubbles: true, cancelable: true }));
    assert.equal(app.$(id).open, true);
    assert.equal(app.document.body.classList.contains('panel-view'), true);
    for (const other of app.document.querySelectorAll('.content-panel')) {
      if (other.id !== id) assert.equal(Boolean(other.open), false, other.id + ' must stay closed');
    }
  }
  assert.equal(app.requests.length, 1);
  assert.equal(app.requests[0].method, 'GET');
});

test('the service back button and Escape both restore the compact login view', async () => {
  const app = harness();
  await app.settle();
  const open = (id) => app.document.querySelector('a[data-open-panel="' + id + '"]')
    .dispatchEvent(new app.window.Event('click', { bubbles: true, cancelable: true }));
  const assertHome = () => {
    assert.equal(app.document.body.classList.contains('panel-view'), false);
    assert.equal(app.$('login-panel').hidden, false);
    assert.equal(app.$('status-panel').hidden, true);
    for (const panel of app.document.querySelectorAll('.content-panel')) assert.equal(Boolean(panel.open), false);
    assert.equal(app.requests.length, 1);
  };
  open('packages');
  const back = app.$('packages').querySelector('.panel-back');
  assert.ok(back, 'The service panel needs a visible return control');
  assert.equal(back.type, 'button');
  back.dispatchEvent(new app.window.Event('click', { bubbles: true, cancelable: true }));
  assertHome();
  open('help');
  const escape = new app.window.Event('keydown', { bubbles: true, cancelable: true });
  escape.key = 'Escape';
  app.document.dispatchEvent(escape);
  assertHome();
});

test('PAP uses POST body encoding and retains the original speed|block-updates protocol', async () => {
  const app = harness({ respond: successRoute });
  await app.settle();
  assert.equal(app.$('login-domain').value, '2M/4M|*no**');
  const buttons = app.$('speed-options').querySelectorAll('button');
  buttons[4].dispatchEvent(new app.window.Event('click'));
  app.$('data-saver').checked = true;
  app.change('data-saver');
  await app.submit('٧٥a+&=%', 'p+&= %?/');
  const request = app.requests.find((item) => item.method === 'POST');
  assert.ok(request);
  assert.equal(request.fields.get('username'), '75a+&=%');
  assert.equal(request.fields.get('password'), 'p+&= %?/');
  assert.equal(request.fields.get('domain'), '10M/20M|*yes**');
  assert.equal(request.fields.get('popup'), 'true');
  assert.equal(request.url.searchParams.has('username'), false);
  assert.equal(request.url.searchParams.has('password'), false);
  assert.equal(app.$('status-panel').hidden, false);
  assert.equal(app.$('password').value, '');
});

for (const origin of ['http://h.net', 'http://172.26.1.1']) {
  test('native login, status and logout stay on the opened gateway ' + origin, async () => {
    const gatewayLinks = { loginUrl: 'http://h.net/login', statusUrl: 'http://h.net/status', logoutUrl: 'http://h.net/logout' };
    const app = harness({ href: origin + '/index.html', respond: (request) => {
      if (request.url.pathname === '/logout') return reply({ ...gatewayLinks, action: 'onLoggedOut', loggedIn: 'no' });
      if (request.url.pathname === '/status') return reply({ ...gatewayLinks, action: 'onStatusQuery', loggedIn: 'yes', username: 'native-card' });
      if (request.method === 'POST') return reply({ ...gatewayLinks, action: 'onLoggedIn', loggedIn: 'yes' });
      return reply(gatewayLinks);
    } });
    await app.settle();
    await app.submit('native-card', 'native-password');
    assert.equal(app.$('status-panel').hidden, false);
    await app.click('logout-button');
    assert.equal(app.$('login-panel').hidden, false);
    assert.equal(app.$('status-panel').hidden, true);
    assert.deepEqual(app.requests.map((request) => request.method + ' ' + request.url.pathname), [
      'GET /login', 'GET /login', 'POST /login', 'GET /status', 'POST /logout'
    ]);
    for (const request of app.requests) {
      assert.equal(request.url.origin, origin);
      assert.equal(request.init.credentials, 'same-origin');
      assert.equal(request.url.searchParams.has('password'), false);
    }
  });
}

test('five speed choices retain ascending order with VIP fifth after high and medium selected by default', async () => {
  const app = harness();
  await app.settle();
  const buttons = Array.from(app.$('speed-options').querySelectorAll('button'));
  assert.equal(buttons.length, 5);
  assert.deepEqual(buttons.map((button) => button.value), ['1M/3M', '2M/4M', '2M/6M', '5M/10M', '10M/20M']);
  assert.deepEqual(buttons.map((button) => button.firstChild.textContent), ['اقتصادية', 'متوسطة', 'عادية', 'عالية', 'عالية جداً VIP']);
  assert.equal(buttons[1].getAttribute('aria-pressed'), 'true');
  assert.equal(buttons.filter((button) => button.getAttribute('aria-pressed') === 'true').length, 1);
  assert.equal(app.$('login-domain').value, '2M/4M|*no**');
});

test('RouterOS login failure shows the Arabic error, clears secrets, and permits another attempt', async () => {
  const app = harness({ respond: (request) => request.method === 'POST' ? reply({ action: 'onLoginError', loggedIn: 'no', error: 'invalid password' }) : reply() });
  await app.settle();
  app.$('save-card').checked = true;
  await app.submit('card-2027', 'incorrect-secret');
  assert.match(app.$('login-error').textContent, /كلمة المرور غير صحيحة/);
  assert.equal(app.$('login-error').hidden, false);
  assert.equal(app.$('login-panel').hidden, false);
  assert.equal(app.$('login-submit').disabled, false);
  assert.equal(app.$('password').value, '');
  assert.equal(app.values.has('hala2027.cards'), false);
  app.setResponder(successRoute);
  await app.submit('card-2027', 'correct-secret');
  assert.equal(app.$('status-panel').hidden, false);
});

test('a contradictory login-success action cannot override an explicit logged-in=no response', async () => {
  const app = harness({ respond: (request) => request.method === 'POST'
    ? reply({ action: 'onLoggedIn', loggedIn: 'no' }) : reply() });
  await app.settle();
  app.$('save-card').checked = true;
  await app.submit('unconfirmed-card', 'do-not-save');
  assert.equal(app.$('login-panel').hidden, false);
  assert.equal(app.$('status-panel').hidden, true);
  assert.equal(app.$('login-error').hidden, false);
  assert.equal(app.$('login-submit').disabled, false);
  assert.equal(app.values.has('hala2027.cards'), false);
  assert.equal(app.requests.filter((request) => request.url.pathname === '/status').length, 0);
  assert.equal(app.requests.filter((request) => request.method === 'POST').length, 1);
});

test('a timed-out login shows an actionable error and releases the form', async () => {
  const pending = deferred();
  const app = harness({ respond: (request) => request.method === 'POST' ? pending.promise : reply() });
  await app.settle();
  await app.submit('card-2027', 'timeout-secret');
  assert.equal(app.$('login-submit').disabled, true);
  app.fireTimer(12000);
  await app.settle();
  assert.match(app.$('login-error').textContent, /انتهت مهلة الاتصال/);
  assert.equal(app.$('login-submit').disabled, false);
  assert.equal(app.$('password').value, '');
  assert.equal(app.$('status-panel').hidden, true);
});

test('unexpected or unsuccessful HTTP responses do not authenticate the client', async () => {
  const app = harness({ respond: (request) => request.method === 'POST' ? { ok: false, status: 503, text: async () => 'Unavailable' } : reply() });
  await app.settle();
  await app.submit();
  assert.match(app.$('login-error').textContent, /503/);
  assert.equal(app.$('status-panel').hidden, true);
  app.setResponder((request) => request.method === 'POST' ? { ok: true, status: 200, text: async () => '<html><body>Wrong router page</body></html>' } : reply());
  await app.submit();
  assert.match(app.$('login-error').textContent, /تعذر الاتصال الآن/);
  assert.equal(app.$('status-panel').hidden, true);
});

test('status maps RouterOS bytes-in to upload and bytes-out to download, distinguishing zero from unknown', async () => {
  let remaining = '0';
  const app = harness({ respond: (request) => request.url.pathname === '/status'
    ? reply({ action: 'onStatusQuery', loggedIn: 'yes', username: '123456789', ip: '10.0.0.27', bytesIn: '1048576', bytesOut: '2097152', remainingData: remaining, remainingTime: '', uptime: '1h2m', domain: '2M/4M|*no**' })
    : reply({ loggedIn: 'yes', username: '123456789' }) });
  await app.settle();
  assert.equal(app.$('status-upload').textContent, '1.0 ميجابايت');
  assert.equal(app.$('status-download').textContent, '2.0 ميجابايت');
  assert.equal(app.$('status-remaining-data').textContent, '0 بايت');
  assert.equal(app.$('status-remaining-time').textContent, 'غير محدد');
  assert.equal(app.$('status-username').textContent.includes('12345'), false);
  assert.equal(app.$('status-ip'), null);
  assert.doesNotMatch(app.document.body.textContent, /10\.0\.0\.27/);
  remaining = '';
  await app.click('refresh-status');
  assert.equal(app.$('status-remaining-data').textContent, 'غير محدد');
  remaining = '-1';
  await app.click('refresh-status');
  assert.equal(app.$('status-remaining-data').textContent, 'غير متاح');
});

test('card saving is opt-in, occurs after successful authentication, and stores usernames only', async () => {
  const pending = deferred();
  const app = harness({ storage: { usernamesAndPasswords: '{"usernames":["legacy"],"passwords":["legacy-secret"]}' }, respond: (request) => request.method === 'POST' ? pending.promise : successRoute(request) });
  await app.settle();
  assert.equal(app.values.has('usernamesAndPasswords'), false);
  app.$('save-card').checked = true;
  await app.submit('saved-card', 'do-not-store-this');
  assert.equal(app.values.has('hala2027.cards'), false);
  pending.resolve(reply({ action: 'onLoggedIn', loggedIn: 'yes' }));
  await app.settle();
  assert.deepEqual(JSON.parse(app.values.get('hala2027.cards')), ['saved-card']);
  assert.equal(Array.from(app.values.values()).join('').includes('do-not-store-this'), false);
  assert.equal(app.$('saved-cards-row').hidden, false);
});

test('successful login without opt-in does not save a card or password', async () => {
  const app = harness({ respond: successRoute });
  await app.settle();
  await app.submit('unsaved-card', 'never-store');
  assert.equal(app.values.has('hala2027.cards'), false);
});

test('saved card numbers never trigger frontend authentication or supply a stored password', async () => {
  const app = harness({ storage: { 'hala2027.cards': '["saved-card"]' } });
  await app.settle();
  assert.equal(app.requests.length, 1);
  assert.equal(app.requests[0].method, 'GET');
  assert.equal(app.$('login-panel').hidden, false);
  assert.equal(app.$('username').value, '');
  assert.equal(app.$('password').value, '');
  app.$('saved-cards').querySelector('option[value="saved-card"]').selected = true;
  app.change('saved-cards');
  await app.settle();
  assert.equal(app.$('username').value, 'saved-card');
  assert.equal(app.$('password').value, '');
  assert.equal(app.requests.length, 1);
  assert.deepEqual(JSON.parse(app.values.get('hala2027.cards')), ['saved-card']);
});

test('CHAP decodes octal and hexadecimal bytes before hashing with the actual MD5 implementation', async () => {
  const chap = { id: String.raw`\001`, challenge: String.raw`\000\177\200\377\x0a` };
  const password = 'pass+&=42';
  const app = harness({ respond: (request) => request.method === 'POST' ? reply({ action: 'onLoginError', error: 'invalid password' }) : reply({}, chap) });
  await app.settle();
  await app.submit('chap-card', password);
  const request = app.requests.find((item) => item.method === 'POST');
  const input = Buffer.concat([Buffer.from([1]), Buffer.from(password, 'latin1'), Buffer.from([0, 127, 128, 255, 10])]);
  assert.equal(request.fields.get('password'), crypto.createHash('md5').update(input).digest('hex'));
  assert.notEqual(request.fields.get('password'), password);
  assert.equal(request.fields.get('domain'), '2M/4M|*no**');
});

test('CHAP decodes each original byte once, including escaped backslashes, quotes, controls and boundary spaces', async () => {
  const vectors = [
    { id: String.raw`\001`, challenge: String.raw`\134\170\064\061`, idBytes: [1], bytes: [92, 120, 52, 49] },
    { id: String.raw`\x02`, challenge: [String.raw`\\`, String.raw`\"`, String.raw`\'`, String.raw`\n`, String.raw`\r`, String.raw`\t`, String.raw`\b`, String.raw`\f`, String.raw`\v`].join(''), idBytes: [2], bytes: [92, 34, 39, 10, 13, 9, 8, 12, 11] },
    { id: ' ', challenge: ' ' + String.raw`\x41` + ' ', idBytes: [32], bytes: [32, 65, 32] },
    { id: String.raw`\003`, challenge: String.raw`\u0041\u00ff`, idBytes: [3], bytes: [65, 255] }
  ];
  for (const vector of vectors) {
    const password = 'chap-byte-check';
    const app = harness({ respond: (request) => request.method === 'POST'
      ? reply({ action: 'onLoginError', loggedIn: 'no', error: 'invalid password' })
      : reply({}, { id: vector.id, challenge: vector.challenge }) });
    await app.settle();
    await app.submit('byte-card', password);
    const requests = app.requests.filter((request) => request.method === 'POST');
    assert.equal(requests.length, 1, JSON.stringify(vector));
    const bytes = Buffer.concat([Buffer.from(vector.idBytes), Buffer.from(password, 'latin1'), Buffer.from(vector.bytes)]);
    assert.equal(requests[0].fields.get('password'), crypto.createHash('md5').update(bytes).digest('hex'), JSON.stringify(vector));
  }
});

test('a manual login refreshes CHAP metadata and uses the latest challenge in one POST', async () => {
  let probes = 0;
  const password = 'fresh-secret';
  const app = harness({ respond: (request) => {
    if (request.url.pathname === '/status') return successRoute(request);
    if (request.method === 'POST') return reply({ action: 'onLoggedIn', loggedIn: 'yes' });
    probes++;
    return reply({}, { id: String.raw`\001`, challenge: probes === 1 ? String.raw`\020` : String.raw`\040` });
  } });
  await app.settle();
  assert.equal(probes, 1);
  await app.submit('fresh-card', password);
  assert.equal(probes, 2);
  const posts = app.requests.filter((request) => request.method === 'POST');
  assert.equal(posts.length, 1);
  const expected = crypto.createHash('md5').update(Buffer.concat([Buffer.from([1]), Buffer.from(password, 'latin1'), Buffer.from([32])])).digest('hex');
  assert.equal(posts[0].fields.get('password'), expected);
  assert.equal(app.$('status-panel').hidden, false);
});

test('repeated submit events while fresh metadata or login is pending do not duplicate authentication', async () => {
  const metadata = deferred();
  const authentication = deferred();
  let probes = 0;
  const app = harness({ respond: (request) => {
    if (request.url.pathname === '/status') return successRoute(request);
    if (request.method === 'POST') return authentication.promise;
    probes++;
    return probes === 1 ? reply() : metadata.promise;
  } });
  await app.settle();
  await app.submit('first-card', 'first-password');
  await app.submit('second-card', 'second-password');
  assert.equal(probes, 2);
  assert.equal(app.requests.filter((request) => request.method === 'POST').length, 0);
  metadata.resolve(reply());
  await app.settle();
  const posts = app.requests.filter((request) => request.method === 'POST');
  assert.equal(posts.length, 1);
  assert.equal(posts[0].fields.get('username'), 'first-card');
  assert.equal(posts[0].fields.get('password'), 'first-password');
  await app.submit('third-card', 'third-password');
  assert.equal(app.requests.filter((request) => request.method === 'POST').length, 1);
  authentication.resolve(reply({ action: 'onLoggedIn', loggedIn: 'yes' }));
  await app.settle();
  assert.equal(app.$('status-panel').hidden, false);
  assert.equal(app.requests.filter((request) => request.method === 'POST').length, 1);
});

test('missing or malformed CHAP metadata never downgrades to posting a plaintext password', async () => {
  const cases = [
    { id: '', challenge: String.raw`\001` },
    { id: String.raw`\001`, challenge: '' },
    { id: String.raw`\001`, challenge: String.raw`\xG1` },
    { id: String.raw`\001`, challenge: String.raw`\u0100` },
    { id: String.raw`\001`, challenge: String.raw`\x01`, remove: 'router-chap-challenge' },
    { id: String.raw`\001`, challenge: String.raw`\x01`, remove: 'router-chap-id' }
  ];
  for (const chap of cases) {
    const app = harness({ respond: () => {
      const html = fragment({}, chap);
      const response = chap.remove ? html.replace(new RegExp('<script[^>]*id="' + chap.remove + '">[^<]*<\\/script>'), '') : html;
      return { ok: true, status: 200, text: async () => response };
    } });
    await app.settle();
    await app.submit('guarded-card', 'must-not-send-plaintext');
    assert.equal(app.requests.filter((request) => request.method === 'POST').length, 0, JSON.stringify(chap));
    assert.equal(app.$('status-panel').hidden, true, JSON.stringify(chap));
    assert.equal(app.$('login-error').hidden, false, JSON.stringify(chap));
    assert.notEqual(app.$('login-error').textContent, '', JSON.stringify(chap));
    assert.equal(app.$('login-submit').disabled, false, JSON.stringify(chap));
  }
});

test('native cookie authentication discovered during fresh metadata lookup avoids a redundant credential POST', async () => {
  let probes = 0;
  const app = harness({ respond: (request) => {
    if (request.url.pathname === '/status') return successRoute(request);
    if (request.method === 'POST') throw new Error('Native cookie already authenticated this client');
    probes++;
    return probes === 1 ? reply() : reply({ action: 'onLoggedIn', loggedIn: 'yes', username: 'native-cookie-card' });
  } });
  await app.settle();
  app.$('save-card').checked = true;
  await app.submit('typed-card', 'unused-password');
  assert.equal(probes, 2);
  assert.equal(app.requests.filter((request) => request.method === 'POST').length, 0);
  assert.equal(app.$('status-panel').hidden, false);
  assert.equal(app.values.has('hala2027.cards'), false);
});

test('pasting a username-only QR clears any password left by a previous card without navigating or logging in', async () => {
  const app = harness();
  await app.settle();
  const openQR = () => app.document.querySelector('a[data-open-panel="qr-section"]')
    .dispatchEvent(new app.window.Event('click', { bubbles: true, cancelable: true }));
  openQR();
  assert.equal(app.document.body.classList.contains('panel-view'), true);
  app.$('password').value = 'stale-secret';
  app.$('qr-input').value = 'next-card';
  await app.click('qr-apply');
  assert.equal(app.$('username').value, 'next-card');
  assert.equal(app.$('password').value, '');
  assert.equal(app.$('qr-input').value, '');
  assert.equal(app.document.body.classList.contains('panel-view'), false);
  assert.equal(app.$('qr-section').open, false);
  assert.equal(app.$('login-panel').hidden, false);
  assert.equal(app.$('status-panel').hidden, true);
  assert.equal(app.requests.length, 1);
  openQR();
  app.$('qr-input').value = 'https://unknown.example/?username=qr-user&password=a%2Bb%26c';
  await app.click('qr-apply');
  assert.equal(app.$('username').value, 'qr-user');
  assert.equal(app.$('password').value, 'a+b&c');
  assert.equal(app.$('password-fields').hidden, false);
  assert.equal(app.$('password-fields').closest('details').open, true);
  assert.equal(app.document.body.classList.contains('panel-view'), false);
  assert.equal(app.$('qr-section').open, false);
  assert.equal(app.requests.length, 1);
});

test('blank and unsafe optional service URLs hide their links', async () => {
  const app = harness({ config: { moba: '', estr: 'javascript:alert(1)' } });
  await app.settle();
  assert.equal(app.$('stream-link').hidden, true);
  assert.equal(app.$('lounge-link').hidden, true);
});

test('preview mode clearly labels demonstration data and never contacts the router or saves cards', async () => {
  const app = harness({ href: 'http://hotspot.test/index.html?preview=1', respond: () => { throw new Error('Preview must not fetch'); } });
  await app.settle();
  assert.equal(app.$('portal-notice').hidden, true);
  assert.equal(app.$('connection-mode').hidden, false);
  assert.match(app.$('connection-mode-label').textContent, /تجريبية|وهمية/);
  app.$('save-card').checked = true;
  await app.submit('demo-card', 'demo-secret');
  assert.match(app.$('connection-label').textContent, /معاينة/);
  assert.equal(app.$('status-message').textContent, '');
  assert.equal(app.$('connection-mode').hidden, true);
  assert.match(app.$('demo-status-note').textContent, /لم يُنشأ اتصال/);
  assert.equal(app.$('demo-status-note').hidden, false);
  assert.match(app.$('demo-status-note').textContent, /تجريبية/);
  assert.equal(app.requests.length, 0);
  assert.equal(app.values.has('hala2027.cards'), false);
  await app.click('logout-button');
  assert.equal(app.$('login-panel').hidden, false);
  assert.equal(app.requests.length, 0);
});

test('opening index directly as a local file never treats a card as authenticated or contacts a router', async () => {
  const app = harness({ href: 'file:///downloaded/hot/index.html', respond: () => { throw new Error('A local static page must not fetch'); } });
  await app.settle();
  await app.submit('any-card', 'any-password');
  assert.equal(app.requests.length, 0);
  assert.equal(app.$('login-panel').hidden, false);
  assert.equal(app.$('status-panel').hidden, true);
  assert.match(app.$('portal-notice').textContent, /محلي|الراوتر|الميكروتك/);
  assert.equal(app.$('connection-mode').hidden, false);
  assert.match(app.$('connection-mode-label').textContent, /محلي/);
  assert.equal(app.$('local-preview-link').hidden, false);
  assert.equal(app.$('local-preview-link').getAttribute('href'), 'preview.html');
  assert.equal(app.$('demo-status-note').hidden, true);
  assert.doesNotMatch(app.$('connection-label').textContent, /جلسة متصلة/);
  assert.equal(app.values.has('hala2027.cards'), false);
});

test('only an explicit local preview can show a clearly labeled demonstration after one nonempty card submission', async () => {
  const app = harness({ href: 'file:///downloaded/hot/index.html?preview=1', respond: () => { throw new Error('Explicit preview must not fetch'); } });
  await app.settle();
  assert.equal(app.$('portal-notice').hidden, true);
  assert.equal(app.$('connection-mode').hidden, false);
  assert.equal(app.$('local-preview-link').hidden, true);
  assert.match(app.$('login-submit').textContent, /تجريبية/);
  await app.submit('one-demo-attempt');
  assert.equal(app.requests.length, 0);
  assert.equal(app.$('status-panel').hidden, false);
  assert.match(app.$('connection-label').textContent, /معاينة/);
  assert.equal(app.$('status-message').textContent, '');
  assert.equal(app.$('connection-mode').hidden, true);
  assert.match(app.$('demo-status-note').textContent, /لم يُنشأ اتصال/);
  assert.equal(app.$('demo-status-note').hidden, false);
  assert.equal(app.values.has('hala2027.cards'), false);
});

test('a stale status response cannot reopen a session after a successful logout', async () => {
  const pendingStatus = deferred();
  let statusCount = 0;
  const app = harness({ respond: (request) => {
    if (request.url.pathname === '/logout') return reply({ action: 'onLoggedOut', loggedIn: 'no' });
    if (request.url.pathname === '/status') {
      statusCount++;
      if (statusCount === 2) return pendingStatus.promise;
      return successRoute(request);
    }
    return successRoute(request);
  } });
  await app.settle();
  await app.submit();
  await app.click('refresh-status');
  assert.equal(statusCount, 2);
  await app.click('logout-button');
  assert.equal(app.$('login-panel').hidden, false);
  pendingStatus.resolve(reply({ action: 'onStatusQuery', loggedIn: 'yes', username: 'stale-session', bytesOut: '999999' }));
  await app.settle();
  assert.equal(app.$('login-panel').hidden, false);
  assert.equal(app.$('status-panel').hidden, true);
  assert.match(app.$('portal-notice').textContent, /قطع الاتصال/);
  const logoutRequest = app.requests.find((item) => item.url.pathname === '/logout');
  assert.equal(logoutRequest.method, 'POST');
  assert.equal(logoutRequest.url.searchParams.get('erase-cookie'), 'on');
});

test('ordinary logout revokes native auto-login while retaining locally saved card numbers', async () => {
  const app = harness({ storage: { 'hala2027.cards': '["card-2027"]' }, respond: (request) => request.url.pathname === '/logout'
    ? reply({ action: 'onLoggedOut', loggedIn: 'no' }) : successRoute(request) });
  await app.settle();
  await app.submit();
  await app.click('logout-button');
  const logoutRequest = app.requests.find((item) => item.url.pathname === '/logout');
  assert.equal(logoutRequest.method, 'POST');
  assert.equal(logoutRequest.url.searchParams.get('erase-cookie'), 'on');
  assert.deepEqual(JSON.parse(app.values.get('hala2027.cards')), ['card-2027']);
  assert.equal(app.$('saved-cards-row').hidden, false);
  assert.equal(app.$('login-panel').hidden, false);
  assert.match(app.$('portal-notice').textContent, /قطع الاتصال/);
  assert.equal(app.requests.filter((request) => request.url.pathname === '/login' && request.method === 'GET').length, 2);
});

test('a logout response without confirmed disconnection keeps the session and saved cards visible', async () => {
  const app = harness({ storage: { 'hala2027.cards': '["card-2027"]' }, respond: (request) => request.url.pathname === '/logout'
    ? reply({ action: 'onLoggedOut', loggedIn: '' }) : successRoute(request) });
  await app.settle();
  await app.submit();
  await app.click('logout-forget-button');
  assert.deepEqual(JSON.parse(app.values.get('hala2027.cards')), ['card-2027']);
  assert.equal(app.$('status-panel').hidden, false);
  assert.equal(app.$('login-panel').hidden, true);
  assert.match(app.$('status-message').textContent, /لم يكتمل تسجيل الخروج/);
  assert.doesNotMatch(app.$('portal-notice').textContent, /قطع الاتصال بنجاح/);
});

test('logout-and-forget erases saved cards only after the router confirms disconnection', async () => {
  let allowLogout = false;
  const app = harness({ storage: { 'hala2027.cards': '["card-2027"]' }, respond: (request) => request.url.pathname === '/logout'
    ? reply({ action: 'onLoggedOut', loggedIn: allowLogout ? 'no' : 'yes' }) : successRoute(request) });
  await app.settle();
  await app.submit();
  await app.click('logout-forget-button');
  assert.equal(app.values.has('hala2027.cards'), true);
  assert.equal(app.$('status-panel').hidden, false);
  assert.equal(app.$('login-panel').hidden, true);
  assert.match(app.$('status-message').textContent, /لم يكتمل تسجيل الخروج/);
  assert.doesNotMatch(app.$('portal-notice').textContent, /قطع الاتصال بنجاح/);
  allowLogout = true;
  await app.click('logout-forget-button');
  assert.equal(app.values.has('hala2027.cards'), false);
  assert.equal(app.$('login-panel').hidden, false);
  const requests = app.requests.filter((item) => item.url.pathname === '/logout');
  assert.ok(requests.every((request) => request.url.searchParams.get('erase-cookie') === 'on'));
});

test('a camera stream arriving after pagehide is stopped without opening video or scanning', async () => {
  const pendingCamera = deferred();
  let stopped = 0;
  let detected = 0;
  let played = 0;
  let requested = 0;
  const stream = { getTracks: () => [{ stop: () => { stopped++; } }] };
  const app = harness({
    navigator: { mediaDevices: { getUserMedia: () => { requested++; return pendingCamera.promise; } } },
    initialize(window, document) {
      window.isSecureContext = true;
      window.BarcodeDetector = class { async detect() { detected++; return []; } };
      document.getElementById('qr-video').play = async () => { played++; };
    }
  });
  await app.settle();
  await app.click('scan-card');
  assert.equal(requested, 1);
  app.window.dispatchEvent(new app.window.Event('pagehide'));
  pendingCamera.resolve(stream);
  await app.settle();
  assert.equal(stopped, 1);
  assert.equal(detected, 0);
  assert.equal(played, 0);
  assert.equal(app.$('qr-video').hidden, true);
  assert.equal(app.$('qr-video').srcObject, null);
  assert.equal(Array.from(app.timers.values()).some((timer) => timer.delay === 350 || timer.delay === 45000), false);
});

// A DOM harness observes iframe creation and lifecycle; it does not play media or
// prove that the remote stream server can be reached by a real network client.
function streamFrame(app) { return app.$('stream-screen').querySelector('iframe'); }
function assertNoStream(app) {
  assert.equal(streamFrame(app), null);
  assert.equal(app.$('live-stream').hidden, true);
}

function pageEvent(app, type, values = {}) {
  const event = new app.window.Event(type);
  Object.assign(event, values);
  app.window.dispatchEvent(event);
}

test('the live player is never created before authentication, after failed cards, or in local and preview modes', async () => {
  for (const result of [
    { action: 'onLoginError', loggedIn: 'no', error: 'invalid password' },
    { action: 'onLoggedIn', loggedIn: 'no' }
  ]) {
    const app = harness({ respond: (request) => request.method === 'POST' ? reply(result) : reply() });
    await app.settle();
    assertNoStream(app);
    await app.click('stream-reload');
    await app.submit('invalid-card', 'invalid-password');
    assertNoStream(app);
    assert.equal(app.createdFrames.length, 0, 'Failed authentication must never briefly create a player');
  }
  for (const href of ['file:///downloaded/hot/index.html', 'file:///downloaded/hot/index.html?preview=1', 'http://h.net/index.html?preview=1']) {
    const app = harness({ href });
    await app.settle();
    await app.submit('demo-or-local-card');
    await app.click('stream-reload');
    assert.equal(streamFrame(app), null);
    if(href.includes('preview=1')) {
      assert.equal(app.$('live-stream').hidden, false);
      assert.ok(app.$('stream-screen').querySelector('.stream-preview'));
      assert.equal(app.$('stream-badge-label').textContent, 'معاينة');
      assert.equal(app.$('stream-reload').hidden, true);
      pageEvent(app, 'pagehide');
      assertNoStream(app);
      pageEvent(app, 'pageshow', { persisted: true });
      assert.equal(app.$('live-stream').hidden, false);
      assert.ok(app.$('stream-screen').querySelector('.stream-preview'));
      assert.equal(streamFrame(app), null);
    } else assertNoStream(app);
    assert.equal(app.createdFrames.length, 0, href);
    assert.equal(app.requests.length, 0, href);
  }
});

test('confirmed card login immediately embeds the original player while the first balance request is still pending', async () => {
  const authentication = deferred();
  const balance = deferred();
  const app = harness({ respond: (request) => {
    if (request.url.pathname === '/status') return balance.promise;
    if (request.method === 'POST') return authentication.promise;
    return reply();
  } });
  await app.settle();
  await app.submit('stream-card', 'stream-password');
  assertNoStream(app);
  authentication.resolve(reply({ action: 'onLoggedIn', loggedIn: 'yes' }));
  await app.settle();
  const frame = streamFrame(app);
  assert.ok(frame, 'A successful login must not wait for the slower balance request to show the player');
  assert.equal(frame.src, 'http://192.168.88.2:8888/live/stream/');
  assert.equal(frame.getAttribute('referrerpolicy'), 'no-referrer');
  assert.match(frame.title, /هلا سبورت/);
  assert.match(frame.getAttribute('allow'), /autoplay/);
  assert.match(frame.getAttribute('allow'), /fullscreen/);
  assert.equal(frame.hasAttribute('allowfullscreen'), true);
  assert.equal(app.$('live-stream').hidden, false);
  assert.equal(app.$('status-panel').hidden, false);
  assert.equal(app.createdFrames.length, 1);
  assert.equal(new URL(frame.src).searchParams.has('username'), false);
  assert.equal(new URL(frame.src).searchParams.has('password'), false);
  balance.resolve(reply({ action: 'onStatusQuery', loggedIn: 'yes', remainingData: '4096' }));
  await app.settle();
  assert.equal(streamFrame(app), frame, 'The first balance response must not restart the stream');
  assert.equal(app.$('status-remaining-data').textContent, '4.0 كيلوبايت');
  assert.equal(app.$('status-message').textContent, '');
});

test('native cookie login starts one player and ordinary balance polling never reloads it', async () => {
  const app = harness({ respond: (request) => request.url.pathname === '/status'
    ? successRoute(request) : reply({ action: 'onLoggedIn', loggedIn: 'yes', username: 'cookie-card' }) });
  await app.settle();
  const frame = streamFrame(app);
  assert.ok(frame);
  await app.click('refresh-status');
  app.fireTimer(15000);
  await app.settle();
  assert.equal(streamFrame(app), frame);
  assert.equal(app.createdFrames.length, 1);
  assert.equal(app.requests.filter((request) => request.method === 'POST').length, 0);
});

test('explicit logout stops the player before the router reply and no stale or successful response can restore it', async () => {
  const logout = deferred();
  const staleStatus = deferred();
  let statusCount = 0;
  const app = harness({ respond: (request) => {
    if (request.url.pathname === '/logout') return logout.promise;
    if (request.url.pathname === '/status' && ++statusCount === 2) return staleStatus.promise;
    return successRoute(request);
  } });
  await app.settle();
  await app.submit();
  assert.ok(streamFrame(app));
  await app.click('refresh-status');
  await app.click('logout-button');
  assertNoStream(app);
  const before = app.requests.length;
  await app.click('stream-reload');
  await app.click('refresh-status');
  assert.equal(app.requests.length, before, 'Logout must block new balance probes until it completes');
  staleStatus.resolve(reply({ action: 'onStatusQuery', loggedIn: 'yes' }));
  await app.settle();
  assertNoStream(app);
  logout.resolve(reply({ action: 'onLoggedOut', loggedIn: 'no' }));
  await app.settle();
  assertNoStream(app);
  assert.equal(app.$('login-panel').hidden, false);
  assert.equal(app.createdFrames.length, 1);
});

test('failed logout retains the active session and restores its player without replaying credentials', async () => {
  const logout = deferred();
  const app = harness({ respond: (request) => request.url.pathname === '/logout' ? logout.promise : successRoute(request) });
  await app.settle();
  await app.submit();
  const first = streamFrame(app);
  await app.click('logout-button');
  assertNoStream(app);
  logout.resolve(reply({ action: 'onLoggedOut', loggedIn: 'yes' }));
  await app.settle();
  assert.ok(streamFrame(app));
  assert.notEqual(streamFrame(app), first);
  assert.equal(app.$('status-panel').hidden, false);
  assert.equal(app.requests.filter((request) => request.method === 'POST' && request.url.pathname === '/login').length, 1);
});

test('expired sessions remove the player and return to the login form', async () => {
  const app = harness({ respond: successRoute });
  await app.settle();
  await app.submit();
  assert.ok(streamFrame(app));
  app.setResponder(() => reply({ action: 'onStatusQuery', loggedIn: 'no' }));
  await app.click('refresh-status');
  assertNoStream(app);
  assert.equal(app.$('login-panel').hidden, false);
  await app.click('stream-reload');
  assertNoStream(app);
  assert.equal(app.createdFrames.length, 1);
});

test('returning from pagehide requires a new confirmed status before recreating the player', async () => {
  const hiddenBalance = deferred();
  const returnBalance = deferred();
  let statusCount = 0;
  const app = harness({ respond: (request) => {
    if (request.url.pathname === '/status') {
      statusCount++;
      if (statusCount === 2) return hiddenBalance.promise;
      if (statusCount === 3) return returnBalance.promise;
    }
    return successRoute(request);
  } });
  await app.settle();
  await app.submit();
  await app.click('refresh-status');
  pageEvent(app, 'pagehide');
  assertNoStream(app);
  hiddenBalance.resolve(reply({ action: 'onStatusQuery', loggedIn: 'yes' }));
  await app.settle();
  assertNoStream(app);
  await app.click('stream-reload');
  assertNoStream(app);
  pageEvent(app, 'pageshow', { persisted: true });
  await app.settle();
  assert.equal(statusCount, 3);
  assertNoStream(app);
  returnBalance.resolve(reply({ action: 'onStatusQuery', loggedIn: 'yes' }));
  await app.settle();
  assert.ok(streamFrame(app));
  assert.equal(app.createdFrames.length, 2);
});

test('a status response started before pagehide cannot serve as revalidation after a quick pageshow', async () => {
  const staleBalance = deferred();
  const revalidation = deferred();
  let statusCount = 0;
  const app = harness({ respond: (request) => {
    if (request.url.pathname === '/status') {
      statusCount++;
      if (statusCount === 2) return staleBalance.promise;
      if (statusCount === 3) return revalidation.promise;
    }
    return successRoute(request);
  } });
  await app.settle();
  await app.submit();
  await app.click('refresh-status');
  pageEvent(app, 'pagehide');
  pageEvent(app, 'pageshow', { persisted: true });
  await app.settle();
  staleBalance.resolve(reply({ action: 'onStatusQuery', loggedIn: 'yes' }));
  await app.settle();
  assertNoStream(app);
  assert.equal(statusCount, 3, 'Returning must request fresh status even when a pre-hide poll is still pending');
  revalidation.resolve(reply({ action: 'onStatusQuery', loggedIn: 'yes' }));
  await app.settle();
  assert.ok(streamFrame(app));
});

test('invalid player configuration never embeds an unsafe or credential-bearing URL', async () => {
  for (const moba of ['', 'javascript:alert(1)', 'data:text/html,test', 'http://user:secret@192.168.88.2/stream']) {
    const app = harness({ config: { moba }, respond: successRoute });
    await app.settle();
    await app.submit();
    await app.click('stream-reload');
    assert.equal(app.$('status-panel').hidden, false);
    assertNoStream(app);
    assert.equal(app.createdFrames.length, 0, moba);
  }
});

test('manual player reload replaces only the frame and does not submit credentials or reset the balance', async () => {
  const app = harness({ respond: successRoute });
  await app.settle();
  await app.click('stream-reload');
  assertNoStream(app);
  await app.submit();
  const first = streamFrame(app);
  const balance = app.$('status-remaining-data').textContent;
  const requests = app.requests.length;
  await app.click('stream-reload');
  assert.ok(streamFrame(app));
  assert.notEqual(streamFrame(app), first);
  assert.equal(app.$('stream-screen').querySelectorAll('iframe').length, 1);
  assert.equal(app.createdFrames.length, 2);
  assert.equal(app.requests.length, requests);
  assert.equal(app.$('status-remaining-data').textContent, balance);
});


test('customer views do not display gateway or device addresses, including unexpected router messages', async () => {
  const app = harness({ respond: () => reply({ action: 'onLoginError', error: 'backend failure at 172.26.1.1 on h.net' }) });
  await app.settle();
  assert.equal(app.$('status-ip'), null);
  assert.doesNotMatch(app.document.body.textContent, /h\.net|172\.26\.1\.1|عنوان الجهاز|عنوان البوابة/);
  assert.match(app.$('login-error').textContent, /تواصل مع خدمة العملاء/);
  app.setResponder(request => request.url.pathname === '/status'
    ? reply({ action: 'onStatusQuery', loggedIn: 'yes', ip: '172.28.10.24', domain: '172.26.1.1|*no**' })
    : successRoute(request));
  await app.submit('address-private-card');
  assert.equal(app.$('status-panel').hidden, false);
  assert.equal(app.$('status-speed').textContent, 'حسب الاشتراك');
  assert.doesNotMatch(app.document.body.textContent, /172\.28\.10\.24|172\.26\.1\.1|h\.net/);
});

test('the stream service stays inside the portal and cannot open the player before login', async () => {
  const app = harness({ respond: successRoute });
  await app.settle();
  assert.equal(app.$('stream-link').getAttribute('href'), '#live-stream');
  app.$('services').open = true;
  app.document.body.classList.add('panel-view');
  await app.click('stream-link');
  assert.equal(app.$('login-panel').hidden, false);
  assert.equal(app.document.body.classList.contains('panel-view'), false);
  assert.equal(app.createdFrames.length, 0);
  await app.submit('stream-card');
  const frame = streamFrame(app);
  app.$('services').open = true;
  app.document.body.classList.add('panel-view');
  await app.click('stream-link');
  assert.equal(app.document.body.classList.contains('panel-view'), false);
  assert.equal(streamFrame(app), frame);
  assert.equal(app.createdFrames.length, 1);
});
