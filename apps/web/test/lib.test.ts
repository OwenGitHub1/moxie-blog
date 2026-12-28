import test from 'node:test';
import assert from 'node:assert/strict';
import { renderMarkdown, escapeHtml } from '../src/lib/markdown';
import { safeReturn } from '../src/server/auth-core';

test('markdown escapes raw HTML', () => {
  const html = renderMarkdown('<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>');
  assert.ok(!html.includes('<script>'));
  assert.ok(!html.includes('<img'));
  assert.ok(html.includes('&lt;script&gt;'));
});

test('markdown renders common syntax', () => {
  const html = renderMarkdown('# Title\n\n**bold** and *italic* and `code`\n\n- one\n- two\n\n> quote\n\n[link](https://example.com)');
  assert.match(html, /<h1>Title<\/h1>/);
  assert.match(html, /<strong>bold<\/strong>/);
  assert.match(html, /<em>italic<\/em>/);
  assert.match(html, /<code>code<\/code>/);
  assert.match(html, /<ul><li>one<\/li><li>two<\/li><\/ul>/);
  assert.match(html, /<blockquote>quote<\/blockquote>/);
  assert.match(html, /<a href="https:\/\/example\.com"[^>]*>link<\/a>/);
});

test('markdown rejects unsafe link protocols', () => {
  const html = renderMarkdown('[x](javascript:alert(1))');
  assert.ok(!html.includes('href="javascript:'));
});

test('markdown fenced code block is escaped and not formatted', () => {
  const html = renderMarkdown('```js\nconst a = "<b>**x**</b>";\n```');
  assert.match(html, /<pre><code class="lang-js">/);
  assert.ok(html.includes('&lt;b&gt;**x**&lt;/b&gt;'));
  assert.ok(!html.includes('<strong>'));
});

test('escapeHtml handles all special characters', () => {
  assert.equal(escapeHtml(`<>&"'`), '&lt;&gt;&amp;&quot;&#39;');
});

test('safeReturn blocks open redirects', () => {
  assert.equal(safeReturn('/app/'), '/app/');
  assert.equal(safeReturn('//evil.com'), '/app/');
  assert.equal(safeReturn('https://evil.com'), '/app/');
  assert.equal(safeReturn('/\\evil.com'), '/app/');
  assert.equal(safeReturn('/app/\nfoo'), '/app/');
  assert.equal(safeReturn(null), '/app/');
});
