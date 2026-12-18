import React, { useMemo, useRef, useState } from 'react';
import { Copy, Send, Sparkles } from 'lucide-react';
import { API_BASE_URL } from '../apiConfig';
import { useSound } from '../workspace/useSound';

type Category = { name: string; blurb: string; messages: string[] };

const categories: Category[] = [
  {
    name: 'Greetings',
    blurb: 'Warm hellos',
    messages: [
      'Hello {name}, hope you are having a wonderful day!',
      'Good morning {name}! Wishing you a bright day ahead.',
      'Hi {name}, just thinking of you today.',
    ],
  },
  {
    name: 'Blessings',
    blurb: 'Prayers & peace',
    messages: [
      'Praying for you today, {name}. Stay blessed.',
      'May your day be filled with peace and joy, {name}.',
      'Sending you strength and good thoughts, {name}.',
    ],
  },
  {
    name: 'Gratitude',
    blurb: 'Say thanks',
    messages: [
      'Thank you so much, {name}! It means a lot.',
      '{name}, I really appreciate everything you do.',
    ],
  },
  {
    name: 'Reminders',
    blurb: 'Nudges',
    messages: [
      'Hi {name}, a friendly reminder about our plan.',
      '{name}, don\u2019t forget to confirm when you can.',
    ],
  },
  {
    name: 'Celebrations',
    blurb: 'Good news',
    messages: [
      'Congratulations {name}! So happy for you.',
      'Happy birthday {name}! Have a lovely one.',
    ],
  },
];

const reactions = ['\u{1F64F}', '\u2764\uFE0F', '\u2728', '\u{1F389}', '\u{1F44F}', '\u{1F31F}'];
const floaters = ['\u{1F64F}', '\u2728', '\u2764\uFE0F', '\u{1F31F}', '\u{1F932}'];

type Bubble = {
  id: number;
  dir: 'out' | 'in';
  text: string;
  reaction: string;
  time: string;
  note?: string;
};

const now = () => new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

function FloatingIcons({ reaction, burstKey }: { reaction: string; burstKey: number }) {
  return (
    <div className="sms-floaters" aria-hidden="true">
      {floaters.map((icon, index) => (
        <span key={icon} className="sms-floater" style={{ ['--i' as string]: index }}>
          {icon}
        </span>
      ))}
      {burstKey > 0 && (
        <div className="sms-burst" key={burstKey}>
          {Array.from({ length: 7 }).map((_, index) => (
            <span key={index} className="sms-burst-icon" style={{ ['--i' as string]: index }}>
              {reaction || '\u{1F64F}'}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

const Messages = () => {
  const playSound = useSound();
  const [phone, setPhone] = useState('');
  const [name, setName] = useState('');
  const [text, setText] = useState('Hello there, hope you are having a wonderful day!');
  const [reaction, setReaction] = useState(reactions[0]);
  const [activeCat, setActiveCat] = useState(categories[0].name);
  const [thread, setThread] = useState<Bubble[]>([]);
  const [status, setStatus] = useState('');
  const [sending, setSending] = useState(false);
  const [burstKey, setBurstKey] = useState(0);
  const threadRef = useRef<HTMLDivElement>(null);

  const activeMessages = categories.find((category) => category.name === activeCat)?.messages ?? [];

  const previewText = useMemo(() => text.replace(/\{name\}/g, name.trim() || 'there'), [text, name]);

  const pickMessage = (template: string) => {
    setText(template);
    setStatus('');
  };

  const scrollThread = () => {
    requestAnimationFrame(() => {
      threadRef.current?.scrollTo({ top: threadRef.current.scrollHeight, behavior: 'smooth' });
    });
  };

  const send = async () => {
    if (!previewText.trim()) {
      setStatus('Write a message first.');
      return;
    }
    if (!phone.trim()) {
      setStatus('Enter a phone number, e.g. +15551234567.');
      return;
    }

    setSending(true);
    setStatus('');
    setBurstKey((key) => key + 1);
    playSound('send');

    const sentId = Date.now();
    setThread((current) => [
      ...current,
      { id: sentId, dir: 'out', text: previewText, reaction, time: now(), note: 'Sending\u2026' },
    ]);
    scrollThread();

    const patchSent = (note: string) =>
      setThread((current) => current.map((item) => (item.id === sentId ? { ...item, note } : item)));

    let queued = false;
    try {
      const response = await fetch(`${API_BASE_URL}/send-sms`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ to: phone.trim(), body: previewText }),
      });
      const data = await response.json().catch(() => ({}));
      if (response.ok && data.ok) {
        queued = true;
        patchSent('Queued to carrier');
        setStatus(`Queued to ${phone.trim()} via Twilio \u2713`);
      } else if (response.status === 501 || data.configured === false) {
        patchSent('Not sent \u00b7 preview');
        setStatus('Not sent \u2014 add Twilio credentials to backend/.env to send real texts.');
      } else {
        patchSent('Not sent \u00b7 preview');
        setStatus(data.message || 'Not sent \u2014 the SMS service returned an error.');
      }
    } catch {
      patchSent('Not sent \u00b7 preview');
      setStatus('Not sent \u2014 the backend is not reachable. Start it in backend/ with "npm start".');
    } finally {
      setSending(false);
      // Show how the message looks on the recipient's phone. Real inbound replies
      // are not shown here (they require a public Twilio webhook once deployed).
      window.setTimeout(() => {
        playSound('receive');
        setThread((current) => [
          ...current,
          {
            id: sentId + 1,
            dir: 'in',
            text: previewText,
            reaction: '',
            time: now(),
            note: queued ? 'On their phone (preview)' : 'Preview only',
          },
        ]);
        scrollThread();
      }, 900);
    }
  };

  const copyMessage = async () => {
    try {
      await navigator.clipboard.writeText(previewText);
      setStatus('Message copied to clipboard.');
    } catch {
      setStatus('Could not copy \u2014 select the text and copy manually.');
    }
  };

  return (
    <main className="tool-page sms-page">
      <div className="container">
        <div className="workspace-heading">
          <p className="eyebrow">Message workspace</p>
          <h1>Messages</h1>
          <p className="workspace-note">Pick a message, personalise it, and send it as a text with a little blessing on top.</p>
        </div>

        <div className="sms-shell">
          <section className="sms-main">
            <div className="sms-thread" ref={threadRef}>
              {thread.length === 0 && (
                <p className="sms-empty">No messages yet. Compose one below and send it.</p>
              )}
              {thread.map((bubble) => (
                <div key={bubble.id} className={`sms-row sms-row-${bubble.dir}`}>
                  <div className="sms-bubble">
                    {bubble.dir === 'out' && <FloatingIcons reaction={bubble.reaction} burstKey={0} />}
                    <p>{bubble.text}</p>
                    <span className="sms-time">
                      {bubble.time}
                      {bubble.note ? ` \u00b7 ${bubble.note}` : ''}
                    </span>
                    {bubble.reaction && <span className="sms-reaction">{bubble.reaction}</span>}
                  </div>
                </div>
              ))}

              <div className="sms-row sms-row-out sms-row-preview">
                <div className="sms-bubble sms-bubble-preview">
                  <FloatingIcons reaction={reaction} burstKey={burstKey} />
                  <span className="sms-preview-label">Preview</span>
                  <p>{previewText || 'Your message preview appears here.'}</p>
                  {reaction && <span className="sms-reaction">{reaction}</span>}
                </div>
              </div>
            </div>

            <div className="sms-compose">
              <div className="sms-fields">
                <label className="form-label">
                  To (phone)
                  <input
                    className="form-control mt-1"
                    type="tel"
                    value={phone}
                    onChange={(event) => setPhone(event.target.value)}
                    placeholder="+15551234567"
                  />
                </label>
                <label className="form-label">
                  Name (optional)
                  <input
                    className="form-control mt-1"
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    placeholder="e.g. Alex"
                  />
                </label>
              </div>

              <label className="form-label">
                Message
                <textarea
                  className="form-control mt-1"
                  rows={3}
                  value={text}
                  onChange={(event) => setText(event.target.value)}
                />
              </label>

              <div className="sms-reactions" role="group" aria-label="Choose a reaction">
                <Sparkles size={15} strokeWidth={1.7} />
                {reactions.map((icon) => (
                  <button
                    key={icon}
                    type="button"
                    className={`sms-reaction-pick${reaction === icon ? ' is-active' : ''}`}
                    aria-pressed={reaction === icon}
                    onClick={() => setReaction(icon)}
                  >
                    {icon}
                  </button>
                ))}
              </div>

              <div className="sms-send-row">
                <button className="btn btn-primary workspace-button" type="button" onClick={send} disabled={sending}>
                  <Send size={16} strokeWidth={1.8} /> {sending ? 'Sending...' : 'Send message'}
                </button>
                <button className="btn btn-outline-primary workspace-button" type="button" onClick={copyMessage}>
                  <Copy size={15} strokeWidth={1.8} /> Copy
                </button>
                {status && <p className="status-message sms-status" role="status">{status}</p>}
              </div>
            </div>
          </section>

          <aside className="sms-rail" aria-label="Message library">
            <h2>Message library</h2>
            <div className="sms-cat-tabs">
              {categories.map((category) => (
                <button
                  key={category.name}
                  type="button"
                  className={`sms-cat${activeCat === category.name ? ' is-active' : ''}`}
                  aria-pressed={activeCat === category.name}
                  onClick={() => setActiveCat(category.name)}
                >
                  <strong>{category.name}</strong>
                  <small>{category.blurb}</small>
                </button>
              ))}
            </div>
            <div className="sms-templates">
              {activeMessages.map((template) => (
                <button key={template} type="button" className="sms-template" onClick={() => pickMessage(template)}>
                  {template.replace(/\{name\}/g, name.trim() || 'there')}
                </button>
              ))}
            </div>
          </aside>
        </div>
      </div>
    </main>
  );
};

export default Messages;
