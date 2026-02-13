// Paths are JSON Pointers, so keys containing dots, slashes and tildes stay unambiguous.
function child(path, key) {
  return path + '/' + String(key).replaceAll('~', '~0').replaceAll('/', '~1');
}

function kind(value) {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}

function childrenOf(value) {
  const type = kind(value);
  if (type === 'array') return Object.keys(value);
  if (type === 'object') return Object.keys(value).sort();
  return [];
}

/**
 * Return a multiset of interpolation slots, preserving syntax and occurrence count.
 * Position of a plain printf slot matters, but numbered printf slots may move.
 */
export function slots(message) {
  const tokens = [];
  const syntax = /\{\{\s*([\p{L}\p{M}\p{N}_.-]+)\s*\}\}|([$%]?)\{\s*([\p{L}\p{M}\p{N}_.-]+)\s*\}|%%|%(?:([1-9]\d*)\$)?([sdif])/gu;
  let index = 0;
  for (const match of message.matchAll(syntax)) {
    if (match[0] === '%%') continue;
    // An odd number of consecutive backslashes marks an escaped lexical token.
    let start = match.index;
    while (start > 0 && message[start - 1] === '\\') start--;
    if ((match.index - start) % 2) continue;
    if (match[1]) tokens.push('{{' + match[1] + '}}');
    else if (match[3]) tokens.push(match[2] + '{' + match[3] + '}');
    else tokens.push('%' + (match[4] ?? ++index) + '$' + match[5]);
  }
  return tokens.sort();
}

function differences(a, b) {
  const missing = [];
  const extra = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (j === b.length || a[i] < b[j]) missing.push(a[i++]);
    else if (i === a.length || b[j] < a[i]) extra.push(b[j++]);
    else { i++; j++; }
  }
  return {missing, extra};
}

function requireObject(tree) {
  if (kind(tree) !== 'object') throw Error('the root of each locale must be a JSON object');
}

export function compare(reference, locale, {ignoreExtra = false} = {}) {
  requireObject(reference);
  requireObject(locale);
  const issues = [];
  const counts = {missing: 0, extra: 0, type: 0, placeholders: 0};
  let checkedStrings = 0;

  function report(code, path, detail = {}) {
    counts[code]++;
    issues.push({code, path, ...detail});
  }

  // Explicit stack avoids a recursion-depth dependency on nested locale files.
  const todo = [{expected: reference, actual: locale, path: ''}];
  while (todo.length) {
    const {expected, actual, path} = todo.pop();
    if (actual === undefined) {
      report('missing', path);
      continue;
    }
    if (expected === undefined) {
      if (!ignoreExtra) report('extra', path);
      continue;
    }
    const type = kind(expected);
    if (kind(actual) !== type) {
      report('type', path, {expected: type, actual: kind(actual)});
      continue;
    }
    if (type === 'string') {
      checkedStrings++;
      const diff = differences(slots(expected), slots(actual));
      if (diff.missing.length || diff.extra.length) report('placeholders', path, diff);
      continue;
    }
    if (type !== 'array' && type !== 'object') continue;
    const keys = new Set([...childrenOf(expected), ...childrenOf(actual)]);
    const order = [...keys];
    if (type === 'object') order.sort();
    for (const key of order.reverse()) {
      todo.push({
        path: child(path, key),
        expected: Object.hasOwn(expected, key) ? expected[key] : undefined,
        actual: Object.hasOwn(actual, key) ? actual[key] : undefined
      });
    }
  }
  return {checkedStrings, counts, issues};
}
