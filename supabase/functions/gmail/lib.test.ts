import { describe, expect, it } from 'vitest';
import { classifyEmailPriority, formatEmailAlert, parseGmailMessage } from './lib';

function b64url(s: string): string {
  return btoa(unescape(encodeURIComponent(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

describe('gmail helper lib', () => {
  it('parses Gmail message headers, labels and base64url plain text body', () => {
    const raw = {
      id: 'msg-1',
      threadId: 'thr-1',
      snippet: 'Your Klarna payment of EUR 43.49 is scheduled.',
      labelIds: ['INBOX', 'UNREAD'],
      payload: {
        headers: [
          { name: 'From', value: 'Klarna <no-reply@klarna.com>' },
          { name: 'Subject', value: 'Upcoming Klarna Autopay €43.49' },
          { name: 'Date', value: 'Mon, 30 Nov 2026 09:00:00 +0000' },
        ],
        parts: [
          { mimeType: 'text/plain', body: { data: b64url('Olá Vinny, sua parcela de € 43,49 vence dia 04/12.') } },
        ],
      },
    };
    const parsed = parseGmailMessage(raw);
    expect(parsed).toMatchObject({
      id: 'msg-1',
      from: 'Klarna <no-reply@klarna.com>',
      subject: 'Upcoming Klarna Autopay €43.49',
      unread: true,
    });
    expect(parsed?.bodyText).toContain('€ 43,49');
  });

  it('classifies work/visa, finance, study and action emails as important and filters newsletters', () => {
    expect(classifyEmailPriority({
      from: 'HR <hr@dslodge.ie>',
      subject: 'Work Permit documents',
      snippet: 'Please review your employment permit',
    })).toMatchObject({ important: true, category: 'visto_trabalho' });

    expect(classifyEmailPriority({
      from: 'Klarna <no-reply@klarna.com>',
      subject: 'Payment due tomorrow',
      snippet: 'Autopay €43.49',
    })).toMatchObject({ important: true, category: 'financas' });

    expect(classifyEmailPriority({
      from: 'NED College <info@ned.ie>',
      subject: 'Attendance report',
      snippet: 'Your attendance this month',
    })).toMatchObject({ important: true, category: 'estudos' });

    expect(classifyEmailPriority({
      from: 'Store <promo@shop.com>',
      subject: 'Black Friday 50% off today',
      snippet: 'Weekly newsletter with huge discounts',
    })).toMatchObject({ important: false, category: 'normal' });
  });

  it('formats a clean WhatsApp Sentinel alert for important emails', () => {
    const msg = {
      from: '"Electric Ireland" <billing@electricireland.ie>',
      subject: 'Your electricity bill is ready',
      snippet: 'Amount due €198.40 by 05/12/2026',
    };
    const cls = classifyEmailPriority(msg);
    const alert = formatEmailAlert(msg, cls);
    expect(alert).toContain('Sentinela · E-mail Importante');
    expect(alert).toContain('Electric Ireland');
    expect(alert).toContain('€198.40');
  });
});
