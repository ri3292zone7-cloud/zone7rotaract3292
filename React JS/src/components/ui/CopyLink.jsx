import { useEffect, useRef, useState } from 'react';

/* Small "Share" pill that copies an absolute share URL for a page or
   section (e.g. /store#shop). Self-styled so it drops into any section. */
export default function CopyLink({ to, label = 'Share', style }) {
  const [done, setDone] = useState(false);
  const timer = useRef(null);

  useEffect(() => () => clearTimeout(timer.current), []);

  const onClick = async (e) => {
    e.preventDefault();
    e.stopPropagation();
    const url = window.location.origin + to;
    /* Native share sheet first (phones, Windows), clipboard otherwise -
       the button itself never changes. */
    if (navigator.share) {
      try {
        await navigator.share({ title: document.title, url });
        return;
      } catch (err) {
        if (err && err.name === 'AbortError') return;
      }
    }
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(url);
      } else {
        const ta = document.createElement('textarea');
        ta.value = url;
        ta.setAttribute('readonly', '');
        ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
      }
      setDone(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setDone(false), 1400);
    } catch (err) {
      /* clipboard unavailable - leave the label unchanged */
    }
  };

  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`Share link to ${to}`}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 6,
        padding: '9px 16px',
        borderRadius: 999,
        border: '1.5px solid rgba(127,127,127,0.45)',
        background: 'transparent',
        color: 'inherit',
        fontWeight: 800,
        fontSize: '0.82rem',
        cursor: 'pointer',
        fontFamily: 'inherit',
        ...style,
      }}
    >
      <span aria-hidden="true">🔗</span> {done ? 'Copied ✓' : label}
    </button>
  );
}
