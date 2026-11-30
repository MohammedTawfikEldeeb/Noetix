import { describe, expect, it } from 'vitest';
import { modelHeaders, readModelChoice, writeModelChoice } from './model-choice';

function memory(initial?: string) {
  const values = new Map<string, string>(initial === undefined ? [] : [['noetix.web.selectedModel.v1', initial]]);
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
}

describe('the model picked in the library', () => {
  it('sends nothing on Auto, so the plan default runs', () => {
    expect(modelHeaders(memory())).toEqual({});
  });

  it('sends the picked model with a request', () => {
    const store = memory();
    writeModelChoice('claude-haiku-5.5', store);
    expect(modelHeaders(store)).toEqual({ 'X-Noetix-Model': 'claude-haiku-5.5' });
  });

  it('ignores a stored value that is not a model id', () => {
    expect(readModelChoice(memory('x\r\nInjected: 1'))).toBe('auto');
  });

  it('falls back to Auto when storage is blocked', () => {
    const blocked = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } };
    expect(readModelChoice(blocked)).toBe('auto');
    expect(() => writeModelChoice('a', blocked)).not.toThrow();
  });
});
