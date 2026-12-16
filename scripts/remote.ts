import { stdin, stdout } from 'node:process';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import {
  allowEndpoint,
  parseRemoteCommand,
  removeProvider,
  storeProvider,
} from './remote-connection';

async function main(args: string[]) {
  const action = parseRemoteCommand(args);
  if (action.endpoint !== undefined) {
    allowEndpoint(action.endpoint, action.command === 'allow');
    console.log(
      action.command === 'allow' ? 'Version endpoint allowed.' : 'Version endpoint removed.',
    );
    return;
  }
  const { command, provider, owner } = action;
  if (process.platform !== 'darwin' || !stdin.isTTY)
    throw new Error('Use an interactive macOS terminal.');
  if (command === 'remove') {
    removeProvider(provider, owner);
    console.log('Connection removed.');
    return;
  }
  const output = new Writable({
    write(_chunk, _encoding, done) {
      done();
    },
  });
  const ui = createInterface({ input: stdin, output, terminal: true });
  try {
    stdout.write(provider + (owner ? ' for ' + owner : '') + ' read-only token (input hidden) ');
    const token = (await ui.question('')).trim();
    stdout.write('\n');
    ui.close();
    await storeProvider(provider, token, owner);
    console.log('Token stored. Choose Save and check on an assignment to verify provider access.');
  } finally {
    ui.close();
  }
}
main(process.argv.slice(2)).catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
