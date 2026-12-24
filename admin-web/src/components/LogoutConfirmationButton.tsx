import { type ButtonHTMLAttributes, type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

type Props = Pick<ButtonHTMLAttributes<HTMLButtonElement>, 'className' | 'title' | 'aria-label'> & {
  children: ReactNode;
  onLogout: () => void | Promise<void>;
};

function ModalLogoutIcon() {
  return (
    <svg className="portal-logout-confirm-icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M10 5H6.8A1.8 1.8 0 0 0 5 6.8v10.4A1.8 1.8 0 0 0 6.8 19H10" />
      <path d="M14 8l4 4-4 4M9 12h9" />
    </svg>
  );
}

export default function LogoutConfirmationButton({ children, onLogout, ...buttonProps }: Props) {
  const [open, setOpen] = useState(false);
  const confirmingRef = useRef(false);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const titleId = useId();
  const messageId = useId();

  function dismiss() {
    if (confirmingRef.current) return;
    setOpen(false);
    requestAnimationFrame(() => returnFocusRef.current?.focus());
  }

  function requestLogout() {
    if (confirmingRef.current) return;
    returnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setOpen(true);
  }

  function confirmLogout() {
    if (confirmingRef.current) return;
    confirmingRef.current = true;
    setOpen(false);
    void onLogout();
  }

  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        dismiss();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    requestAnimationFrame(() => cancelRef.current?.focus());
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open]);

  return (
    <>
      <button type="button" {...buttonProps} onClick={requestLogout}>{children}</button>
      {open ? createPortal(
        <div className="portal-logout-confirm-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) dismiss(); }}>
          <div className="portal-logout-confirm-card" role="alertdialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={messageId}>
            <div className="portal-logout-confirm-icon-wrap"><ModalLogoutIcon /></div>
            <h2 id={titleId} className="portal-logout-confirm-title">Confirm Logout</h2>
            <p id={messageId} className="portal-logout-confirm-message">Are you sure you want to log out of your account?</p>
            <div className="portal-logout-confirm-actions">
              <button ref={cancelRef} type="button" className="portal-logout-confirm-cancel" onClick={dismiss}>Cancel</button>
              <button type="button" className="portal-logout-confirm-submit" onClick={confirmLogout}>Yes, Logout</button>
            </div>
          </div>
        </div>,
        document.body,
      ) : null}
    </>
  );
}
