import { readOrigin } from '../../packages/local/git';
import { parseRemote } from '../domain/remote-origin';

export { parseRemote };

export function localRemote(checkoutPath: string) {
  return readOrigin(checkoutPath, parseRemote);
}
