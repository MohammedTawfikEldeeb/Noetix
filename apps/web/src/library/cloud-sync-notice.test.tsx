import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { CloudSyncNotice } from './CloudSyncNotice';

const render = (included: boolean) => renderToStaticMarkup(<CloudSyncNotice included={included} busy={false} onSave={() => undefined} />);

describe('what saving a PDF to the cloud tells the user', () => {
  it('explains the button on a plan with cloud storage', () => {
    const html = render(true);
    expect(html).toContain('only in this browser');
    expect(html).toContain('keep your own copy');
    expect(html).toContain('open it on your other devices');
    expect(html).toContain('Save to cloud');
  });

  it('says it is a paid feature before the user tries, and links to the plans', () => {
    const html = render(false);
    expect(html).toContain('included in paid plans');
    expect(html).toContain('href="/pricing"');
    expect(html).not.toContain('Save to cloud');
  });
});
