import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { supabase } from '../features/auth/services/auth.service';
import { MODEL_HEADER, withSelectedModel } from '../features/models/services/model-request';
import { selectedModelKey } from '../features/models/services/model-selection';
import { installChromeStorage } from './helpers/memory-storage';

const USER = '44444444-4444-4444-4444-444444444444';
let local: ReturnType<typeof installChromeStorage>['local'];

const signedIn = (user: unknown = { id: USER }) =>
  vi.spyOn(supabase.auth, 'getSession').mockResolvedValue({ data: { session: { access_token: 't', user } }, error: null } as never);
const choose = (model: string) => { local.data[selectedModelKey(USER)] = model; };
const sent = async (init?: RequestInit) => new Headers((await withSelectedModel(init)).headers).get(MODEL_HEADER);

beforeEach(() => { ({ local } = installChromeStorage()); });
afterEach(() => vi.restoreAllMocks());

describe('the chosen model travels with each AI request', () => {
  it('adds the chosen model as a header', async () => {
    signedIn();
    choose('claude-sonnet-5.5');
    expect(await sent()).toBe('claude-sonnet-5.5');
  });

  it('keeps the request own headers and body', async () => {
    signedIn();
    choose('qwen3.7-flash');
    const init = await withSelectedModel({ method: 'POST', body: '{"a":1}', headers: { 'Content-Type': 'application/json' } });
    expect(init.method).toBe('POST');
    expect(init.body).toBe('{"a":1}');
    const headers = new Headers(init.headers);
    expect(headers.get('Content-Type')).toBe('application/json');
    expect(headers.get(MODEL_HEADER)).toBe('qwen3.7-flash');
  });

  it('sends nothing for Auto, so the backend uses the plan default', async () => {
    signedIn();
    expect(await sent()).toBeNull(); // nothing chosen yet
    choose('auto');
    expect(await sent()).toBeNull();
  });

  it('sends nothing for a stored value that is not a valid model id', async () => {
    signedIn();
    choose('<script>alert(1)</script>');
    expect(await sent()).toBeNull();
  });

  it('sends nothing when signed out, and tolerates a session with no user', async () => {
    vi.spyOn(supabase.auth, 'getSession').mockResolvedValue({ data: { session: null }, error: null } as never);
    choose('claude-sonnet-5.5');
    expect(await sent()).toBeNull();
    signedIn(null);
    expect(await sent()).toBeNull();
  });
});
