// Learn more: https://github.com/testing-library/jest-dom
import '@testing-library/jest-dom';

if (typeof globalThis.fetch === 'undefined') {
  const http = require('node:http');
  const https = require('node:https');

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input.toString());
    const transport = url.protocol === 'https:' ? https : http;

    const response = await new Promise<{
      ok: boolean;
      status: number;
      statusText: string;
      text: () => Promise<string>;
      json: () => Promise<unknown>;
    }>((resolve, reject) => {
      const request = transport.request(
        url,
        {
          method: init?.method ?? 'GET',
          headers: init?.headers as Record<string, string> | undefined,
        },
        (res) => {
          let body = '';
          res.setEncoding('utf8');
          res.on('data', (chunk) => {
            body += chunk;
          });
          res.on('end', () => {
            resolve({
              ok: res.statusCode !== undefined && res.statusCode >= 200 && res.statusCode < 300,
              status: res.statusCode ?? 0,
              statusText: res.statusMessage ?? '',
              text: async () => body,
              json: async () => JSON.parse(body),
            });
          });
        },
      );
      request.on('error', reject);
      if (init?.body) request.write(init.body);
      request.end();
    });

    return response as unknown as globalThis.Response;
  }) as typeof globalThis.fetch;
}

if (typeof URL.createObjectURL === 'undefined') {
  URL.createObjectURL = jest.fn(() => 'blob:mock');
}
if (typeof URL.revokeObjectURL === 'undefined') {
  URL.revokeObjectURL = jest.fn();
}

if (typeof globalThis.TextEncoder === 'undefined') {
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- dynamic polyfill for jsdom
  const util = require('util');
  globalThis.TextEncoder = util.TextEncoder;
  globalThis.TextDecoder = util.TextDecoder;
}

