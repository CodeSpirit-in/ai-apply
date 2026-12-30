import React, { useEffect, useRef, useState } from 'react';
import { extensionApi, getTokens, tokenUserId } from '../lib/api';
import { canUseApplicationPreview, publicApplicationUrl, publishedEmails, type ApplicationPreview, type HiringPost } from '../lib/hiring-post';
import { waitForTabLoad } from '../lib/wait';

interface GmailStatus {
  connected: boolean;
  email?: string;
  serverConfigured?: boolean;
}

interface EmailDraft {
  subject: string;
  body: string;
  resume?: { id: string; fileName: string } | null;
}

interface Props {
  post: HiringPost;
  userId: string;
  profileId: string;
  profileName?: string;
  resumeName?: string;
  busy: boolean;
  onBack: () => void;
  onApply: (target: ApplicationPreview, emailStatus: string) => Promise<void>;
}

const errorText = (err: unknown) => err instanceof Error ? err.message : 'The action could not be completed.';

export function HiringPostScreen({ post, userId, profileId, profileName, resumeName, busy, onBack, onApply }: Props) {
  const [link, setLink] = useState(post.links.length === 1 ? post.links[0].url : '');
  const [target, setTarget] = useState<ApplicationPreview | null>(null);
  const [pageEmails, setPageEmails] = useState<string[]>([]);
  const [recipient, setRecipient] = useState(post.emails.length === 1 ? post.emails[0] : '');
  const [gmail, setGmail] = useState<GmailStatus | null>(null);
  const [includeResume, setIncludeResume] = useState(true);
  const [draft, setDraft] = useState<EmailDraft>({ subject: '', body: '' });
  const [sentTo, setSentTo] = useState('');
  const [task, setTask] = useState('');
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const running = useRef(false);
  const emails = [...new Set([...post.emails, ...pageEmails])];
  const locked = busy || Boolean(task);
  const canSend = Boolean(recipient && gmail?.connected && draft.subject.trim() && draft.body.trim().length >= 10 && !sentTo);

  useEffect(() => {
    const controller = new AbortController();
    const refresh = () => void extensionApi<GmailStatus>('/outreach/gmail/status', { signal: controller.signal })
      .then(setGmail).catch(() => undefined);
    refresh();
    window.addEventListener('focus', refresh);
    return () => {
      controller.abort();
      window.removeEventListener('focus', refresh);
    };
  }, []);

  const requireAccount = async () => {
    const { accessToken } = await getTokens();
    if (!accessToken || tokenUserId(accessToken) !== userId) throw new Error('The JobSpirit account changed. Open the hiring post again.');
  };

  const run = async (label: string, action: () => Promise<void>) => {
    if (busy || running.current) return;
    running.current = true;
    setTask(label);
    setError('');
    try {
      await requireAccount();
      await action();
    } catch (err) {
      setError(errorText(err));
    } finally {
      running.current = false;
      setTask('');
    }
  };

  const previewApplication = () => run('Opening application link…', async () => {
    if (!publicApplicationUrl(link)) throw new Error('Choose a public HTTPS application link.');
    const existing = target ? await chrome.tabs.get(target.tabId).catch(() => null) : null;
    setTarget(null);
    const tab = existing ?? await chrome.tabs.create({ url: link, active: false });
    if (tab.id == null) throw new Error('Could not open an application tab.');
    await waitForTabLoad(tab.id);
    const loaded = await chrome.tabs.get(tab.id);
    if (loaded.pendingUrl || !loaded.url || !publicApplicationUrl(loaded.url)) {
      throw new Error('The link did not open a supported HTTPS application page.');
    }
    const result = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      args: [loaded.url],
      func: (expectedUrl) => {
        if (location.href !== expectedUrl) return null;
        const section = document.querySelector<HTMLElement>('main, [role="main"], article') ?? document.body;
        return {
          text: (section?.innerText ?? '').slice(0, 12000),
          mailto: Array.from(section?.querySelectorAll<HTMLAnchorElement>('a[href^="mailto:" i]') ?? []).slice(0, 20).map((a) => a.href),
        };
      },
    }).then((results) => results[0]?.result).catch(() => null);
    const destinationEmails = result ? publishedEmails(result.text, result.mailto) : [];
    setPageEmails(destinationEmails);
    const options = [...new Set([...post.emails, ...destinationEmails])];
    setRecipient((prev) => options.includes(prev) ? prev : options.length === 1 ? options[0] : '');
    setTarget({ tabId: tab.id, url: loaded.url });
    setStatus('Application destination ready to review.');
  });

  const connectGmail = () => run('Opening Gmail authorization…', async () => {
    const auth = await extensionApi<{ url: string }>('/outreach/gmail/auth-url');
    if (new URL(auth.url).origin !== 'https://accounts.google.com') throw new Error('The Gmail connection link is invalid.');
    await chrome.tabs.create({ url: auth.url });
  });

  const generateEmail = () => run('Writing your email draft…', async () => {
    const result = await extensionApi<EmailDraft>('/outreach/generate', {
      method: 'POST',
      body: JSON.stringify({ channel: 'EMAIL', intent: 'COLD', tone: 'concise', profileId, context: post.text, contextKind: 'POST', attachResume: includeResume }),
    });
    setDraft(result);
    setStatus('Email draft ready. Review the recipient, message and attachment before sending.');
  });

  const sendEmail = () => navigator.locks.request(`jobspirit:outreach:${userId}:${recipient}`, async () => {
    await requireAccount();
    const result = await extensionApi<{ attached: boolean }>('/outreach/send', {
      method: 'POST',
      body: JSON.stringify({
        to: recipient,
        subject: draft.subject.trim(),
        body: draft.body.trim(),
        contextKind: 'POST',
        sourceUrl: post.sourceUrl,
        attachResume: Boolean(includeResume && draft.resume),
        resumeId: includeResume ? draft.resume?.id : undefined,
      }),
    });
    setSentTo(recipient);
    const message = `Email sent to ${recipient}${result.attached ? ' with your resume' : ''}.`;
    setStatus(message);
    return message;
  });

  const submit = (email: boolean, form: boolean) => run(form ? 'Starting application…' : 'Sending email…', async () => {
    if (form && (!target || !canUseApplicationPreview(target, await chrome.tabs.get(target.tabId)))) {
      throw new Error('The application tab changed. Preview the link again before continuing.');
    }
    let emailStatus = sentTo ? `Email sent to ${sentTo}.` : '';
    if (email) {
      try {
        emailStatus = await sendEmail();
      } catch (err) {
        if (!form) throw err;
        emailStatus = `Email send not confirmed. ${errorText(err)}`;
        setStatus(emailStatus);
      }
    }
    if (form && target) await onApply(target, emailStatus);
  });

  return (
    <section className="card hiring-post" aria-labelledby="hiring-post-heading">
      <button type="button" className="btn ghost sm" onClick={onBack} disabled={locked}>Back</button>
      <h1 id="hiring-post-heading" className="card-title">Apply from LinkedIn post</h1>
      {profileName && <p className="muted">Using {profileName}{resumeName ? ` · ${resumeName}` : ''}</p>}
      {!profileId && <p className="muted">Choose a candidate profile in JobSpirit to apply.</p>}
      {post.text && <details><summary>Selected post</summary><p className="hiring-post-text">{post.text}</p></details>}
      {post.links.length > 0 && (
        <div className="hiring-post-group">
          <label htmlFor="post-application-url">Application link</label>
          <select id="post-application-url" className="select" value={link} disabled={locked} onChange={(e) => {
            setLink(e.target.value);
            setTarget(null);
            setPageEmails([]);
            setRecipient((prev) => post.emails.includes(prev) ? prev : post.emails.length === 1 ? post.emails[0] : '');
          }}>
            <option value="">Choose a link</option>
            {post.links.map(({ url, label }) => <option key={url} value={url}>{label ? `${label} · ` : ''}{url}</option>)}
          </select>
          <button type="button" className="btn secondary" disabled={!link || locked} onClick={() => void previewApplication()}>Preview application link</button>
          {target && <>
            <p className="hiring-post-text">Application destination<br />{target.url}</p>
            <button type="button" className="btn ghost" disabled={locked} onClick={() => void run('Opening application tab…', async () => {
              const tab = await chrome.tabs.get(target.tabId);
              if (!canUseApplicationPreview(target, tab)) throw new Error('The application tab changed. Preview the link again.');
              await chrome.tabs.update(target.tabId, { active: true });
              await chrome.windows.update(tab.windowId, { focused: true });
            })}>Open application tab</button>
          </>}
        </div>
      )}
      {emails.length > 0 && (
        <div className="hiring-post-group">
          <label htmlFor="post-recipient">Recruiter email</label>
          <select id="post-recipient" className="select" value={recipient} disabled={locked || Boolean(sentTo)} onChange={(e) => setRecipient(e.target.value)}>
            <option value="">Choose an email</option>
            {emails.map((email) => <option key={email}>{email}</option>)}
          </select>
          {gmail?.connected ? <p className="muted">Send from {gmail.email || 'your connected Gmail'}</p> : (
            <button type="button" className="btn secondary" disabled={locked || gmail?.serverConfigured === false} onClick={() => void connectGmail()}>Connect Gmail to send</button>
          )}
          {gmail?.serverConfigured === false && <p className="muted">Gmail connection is unavailable on this server.</p>}
          <label className="row"><input type="checkbox" checked={includeResume} disabled={locked || Boolean(sentTo)} onChange={(e) => setIncludeResume(e.target.checked)} /> Include a resume when writing the draft</label>
          {includeResume && draft.resume && <p className="muted">Attachment · {draft.resume.fileName}</p>}
          <button type="button" className="btn secondary" disabled={!recipient || !profileId || locked || Boolean(sentTo)} onClick={() => void generateEmail()}>Write email draft</button>
          <label htmlFor="post-email-subject">Subject</label>
          <input id="post-email-subject" className="input" maxLength={200} value={draft.subject} disabled={locked || Boolean(sentTo)} onChange={(e) => setDraft({ ...draft, subject: e.target.value })} />
          <label htmlFor="post-email-body">Email</label>
          <textarea id="post-email-body" className="textarea" rows={5} maxLength={8000} value={draft.body} disabled={locked || Boolean(sentTo)} onChange={(e) => setDraft({ ...draft, body: e.target.value })} />
        </div>
      )}
      {!post.links.length && !emails.length && <p className="muted">No email or application link found. Highlight the part of the post that includes them and try again.</p>}
      {target && emails.length === 0 && <p className="muted">No email found in the post or application page.</p>}
      <div className="hiring-post-group">
        {canSend && <button type="button" className="btn secondary" disabled={locked} onClick={() => void submit(true, false)}>Send email</button>}
        {target && <button type="button" className="btn" disabled={locked || !profileId} onClick={() => void submit(false, true)}>Fill &amp; submit application</button>}
        {target && canSend && <button type="button" className="btn primary" disabled={locked || !profileId} onClick={() => void submit(true, true)}>Send email &amp; submit application</button>}
      </div>
      <p role="status" aria-atomic="true">{task || status}</p>
      {error && <p className="banner error" role="alert">{error}</p>}
    </section>
  );
}
