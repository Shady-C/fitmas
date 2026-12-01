// A tiny fetch() stand-in that shells out to curl, for machines where Node's own fetch cannot
// reach the network (for example behind an HTTPS proxy that only curl is set up for).
// Used by tools/check-demos.mjs and tools/dev-worker.mjs when USE_CURL=1. Development only.
import { execFile } from 'node:child_process';

export function curlFetch(url, init = {}) {
  const args = ['-sS', '-i', '--max-time', '20'];
  for (const [k, v] of new Headers(init.headers || {})) args.push('-H', `${k}: ${v}`);
  args.push(String(url));
  return new Promise((resolve, reject) => {
    execFile('curl', args, { encoding: 'buffer', maxBuffer: 8 * 1024 * 1024 }, (err, stdout) => {
      if (err) { reject(new TypeError(`curl failed: ${err.message}`)); return; }
      let rest = stdout.toString('utf8');
      let head = '';
      // Skip proxy preambles ("HTTP/1.1 200 Connection Established") and 1xx blocks.
      while (/^HTTP\/[\d.]+ \d{3}/.test(rest)) {
        const end = rest.indexOf('\r\n\r\n');
        if (end < 0) break;
        head = rest.slice(0, end);
        rest = rest.slice(end + 4);
        const code = Number(head.split(' ')[1]);
        if (!(code === 200 && /Connection Established/i.test(head)) && !(code >= 100 && code < 200)) break;
      }
      const [statusLine, ...lines] = head.split('\r\n');
      const status = Number(statusLine.split(' ')[1]) || 502;
      const headers = new Headers();
      for (const l of lines) {
        const i = l.indexOf(':');
        if (i > 0) headers.append(l.slice(0, i).trim(), l.slice(i + 1).trim());
      }
      headers.delete('content-length');
      headers.delete('content-encoding');
      resolve(new Response(status === 204 ? null : rest, { status, headers }));
    });
  });
}
