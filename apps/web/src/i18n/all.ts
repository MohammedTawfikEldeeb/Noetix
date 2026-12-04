/** Every dictionary at once, for the build and the tests. The browser loads only its own. */
import { DICTIONARIES, type Locale } from './index';

const files = import.meta.glob<Record<string, string>>('./dictionaries/*.ts', { eager: true, import: 'default' });
for (const [path, words] of Object.entries(files)) DICTIONARIES[path.slice('./dictionaries/'.length, -'.ts'.length) as Locale] = words;
