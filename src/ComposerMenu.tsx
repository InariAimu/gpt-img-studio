import { tr } from './i18n';
import { useEffect, useId, useLayoutEffect, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';

type MenuName = 'size' | 'compression' | 'quality' | 'ai';
export type OpenComposerMenu = MenuName | null;

type Props = {
  name: MenuName;
  label: string;
  trigger: ReactNode;
  openMenu: OpenComposerMenu;
  setOpenMenu: (menu: OpenComposerMenu) => void;
  disabled?: boolean;
  hint?: string;
  children: ReactNode | ((close: () => void) => ReactNode);
};

export default function ComposerMenu({ name, label, trigger, openMenu, setOpenMenu, disabled, hint, children }: Props) {
  const id = useId();
  const anchor = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLElement>(null);
  const open = openMenu === name && !disabled;

  function close() {
    setOpenMenu(null);
    button.current?.focus();
  }

  useLayoutEffect(() => {
    if (!open || !anchor.current || !panel.current) return;
    const parent = anchor.current, menu = panel.current;
    const position = () => {
      const left = parent.getBoundingClientRect().left;
      menu.style.left = Math.max(8 - left, Math.min(0, window.innerWidth - 8 - left - menu.offsetWidth)) + 'px';
    };
    position();
    window.addEventListener('resize', position);
    return () => window.removeEventListener('resize', position);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const dismiss = (event: PointerEvent) => {
      const target = event.target as Element;
      if (!anchor.current?.contains(target) && !target.closest('.select-content')) setOpenMenu(null);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented && !document.querySelector('.select-content')) {
        setOpenMenu(null);
        button.current?.focus();
      }
    };
    window.addEventListener('pointerdown', dismiss);
    window.addEventListener('keydown', escape);
    return () => { window.removeEventListener('pointerdown', dismiss); window.removeEventListener('keydown', escape); };
  }, [open, setOpenMenu]);

  return <div className="composer-options-anchor" ref={anchor}>
    <button type="button" className="composer-tool" ref={button} disabled={disabled} title={hint || label}
      aria-label={label} aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? id : undefined}
      onClick={() => setOpenMenu(open ? null : name)}>{trigger}</button>
    {open && <section ref={panel} id={id} role="dialog" aria-label={label} className={name === 'ai' ? 'ai-options' : 'generation-options menu-' + name}>
      <div className="panel-label"><span>{label}</span><button type="button" className="icon-button" aria-label={tr("关闭{0}", label)} onClick={close}><X/></button></div>
      {typeof children === 'function' ? children(close) : children}
    </section>}
  </div>;
}
