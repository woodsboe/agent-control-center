import { lookup } from 'node:dns/promises';
import type { IncomingMessage } from 'node:http';
import { get } from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import { validProductionEndpoint } from '../domain/production';
import { isAllowedEndpoint } from './remote-connections';

const blocked = new BlockList();
for (const subnet of [
  '0.0.0.0/8',
  '10.0.0.0/8',
  '100.64.0.0/10',
  '127.0.0.0/8',
  '169.254.0.0/16',
  '172.16.0.0/12',
  '192.0.0.0/24',
  '192.0.2.0/24',
  '192.88.99.0/24',
  '192.168.0.0/16',
  '198.18.0.0/15',
  '198.51.100.0/24',
  '203.0.113.0/24',
  '224.0.0.0/3',
  '2001::/23',
  '2001:db8::/32',
  '2002::/16',
  '3fff::/20',
]) {
  const [address, bits] = subnet.split('/');
  blocked.addSubnet(address, Number(bits), isIP(address) === 6 ? 'ipv6' : 'ipv4');
}
const globalV6 = new BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');

// Validate the addresses given directly to the socket, avoiding a second DNS lookup.
const publicLookup: LookupFunction = (hostname, options, done) => {
  lookup(hostname, { all: true }).then(
    (addresses) => {
      const safe = addresses.every(({ address, family }) =>
        family === 4
          ? isIP(address) === 4 && !blocked.check(address)
          : family === 6 && globalV6.check(address, 'ipv6') && !blocked.check(address, 'ipv6'),
      );
      if (!safe || !addresses.length) return done(new Error('Invalid public address.'), '');
      if (options.all) return done(null, addresses);
      done(null, addresses[0].address, addresses[0].family);
    },
    (error) => done(error, ''),
  );
};

export async function readVersionEndpoint(endpoint: string, signal: AbortSignal): Promise<unknown> {
  if (!validProductionEndpoint(endpoint) || !isAllowedEndpoint(endpoint))
    throw new Error('Production endpoint unavailable.');
  // A fresh unauthenticated GET never follows redirects or reuses another request's socket.
  const response = await new Promise<IncomingMessage>((resolve, reject) => {
    get(
      endpoint,
      {
        agent: false,
        lookup: publicLookup,
        signal,
        headers: { Accept: 'application/json', 'Cache-Control': 'no-cache' },
      },
      resolve,
    ).on('error', reject);
  });
  if (
    response.statusCode !== 200 ||
    Number(response.headers.age ?? 0) !== 0 ||
    !/^application\/json(?:;|$)/i.test(response.headers['content-type'] ?? '')
  ) {
    response.destroy();
    throw new Error('Expected fresh version JSON.');
  }
  const body: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of response) {
    bytes += chunk.length;
    if (bytes > 64 * 1024) throw new Error('Version response too large.');
    body.push(chunk);
  }
  return JSON.parse(Buffer.concat(body).toString('utf8'));
}
