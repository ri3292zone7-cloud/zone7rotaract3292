import { useEffect, useRef, useState } from 'react';
import { CATALOG, money, STORE } from '../../data/merch-catalog';
import { useStoreCart } from '../../context/useStoreCart';

export default function CartDrawer() {
  const cart = useStoreCart();
  const open = cart.open;
  const closeRef = useRef(null);
  const [blocked, setBlocked] = useState(null);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') cart.setOpen(false); };
    document.addEventListener('keydown', onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    if (closeRef.current) closeRef.current.focus();
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [open, cart]);

  useEffect(() => { if (!open) setBlocked(null); }, [open]);

  const lines = cart.lines
    .map((l) => {
      const p = CATALOG.find((x) => x.id === l.id);
      return p ? { ...l, p, key: l.id + (l.size ? '::' + l.size : '') } : null;
    })
    .filter(Boolean);

  const order = () => {
    const res = cart.checkout();
    if (res && !res.ok && res.url) setBlocked(res.url);
  };

  return (
    <>
      <div className={`st-drawer-scrim ${open ? 'on' : ''}`} onClick={() => cart.setOpen(false)}></div>
      <aside className={`st-drawer ${open ? 'on' : ''}`} aria-hidden={!open} aria-label="Your cart">
        <div className="st-drawer-head">
          <h3>{cart.count ? `Your cart, ${cart.count} item${cart.count === 1 ? '' : 's'}` : 'Your cart'}</h3>
          <button ref={closeRef} type="button" className="st-drawer-close" aria-label="Close cart" onClick={() => cart.setOpen(false)}>
            ×
          </button>
        </div>

        {lines.length === 0 ? (
          <div className="st-drawer-empty">
            <span className="st-drawer-empty-ico">🛍️</span>
            <p>Nothing in your cart yet.</p>
            <p className="sub">Swipe the models up top and grab a drop.</p>
            <button type="button" className="btn btn-primary" onClick={() => cart.setOpen(false)}>
              Browse the drop
            </button>
          </div>
        ) : (
          <>
            <div className="st-drawer-lines">
              {lines.map((l, idx) => (
                <div className="st-drawer-line" style={{ '--i': idx }} key={l.key}>
                  <span className="st-drawer-dot" style={{ background: l.p.color }}></span>
                  <div className="st-drawer-info">
                    <strong>{l.p.name}</strong>
                    <span>{l.size ? 'Size ' + l.size + ' · ' : ''}{money(l.p.price)} each</span>
                  </div>
                  <span className="st-drawer-price">{money(l.p.price * l.qty)}</span>
                  <div className="st-drawer-qty">
                    <button type="button" aria-label={`One less ${l.p.name}`} onClick={() => cart.setQty(l.key, -1)}>
                      −
                    </button>
                    <b>{l.qty}</b>
                    <button type="button" aria-label={`One more ${l.p.name}`} onClick={() => cart.setQty(l.key, 1)}>
                      +
                    </button>
                  </div>
                  <button type="button" className="st-drawer-x" aria-label={`Remove ${l.p.name}`} onClick={() => cart.remove(l.key)}>
                    ×
                  </button>
                </div>
              ))}
            </div>
            <div className="st-drawer-foot">
              <div className="st-drawer-total">
                <span>Total</span>
                <b>{money(cart.total)}</b>
              </div>
              <button type="button" className="btn btn-primary st-checkout" onClick={order}>
                💬 Order on WhatsApp · {money(cart.total)}
              </button>
              {blocked && (
                <a className="st-drawer-fallback" href={blocked} target="_blank" rel="noopener">
                  WhatsApp did not open — tap here to send your order →
                </a>
              )}
              <div className="st-drawer-foot-links">
                <button type="button" className="st-drawer-link" onClick={() => cart.setOpen(false)}>
                  ← Keep shopping
                </button>
                <button type="button" className="st-drawer-link" onClick={cart.clear}>
                  Clear cart
                </button>
              </div>
            </div>
          </>
        )}
        <p className="st-drawer-note">{STORE.deliveryNote}</p>
      </aside>
    </>
  );
}
