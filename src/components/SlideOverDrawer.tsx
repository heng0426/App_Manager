import { useEffect, useRef, useState, type ReactNode } from 'react';
import { followGlass } from '@/components/liquid-glass/glass-layer';

interface SlideOverDrawerProps {
  open: boolean;
  onClose: () => void;
  widthClassName?: string;
  panelClassName?: string;
  children: ReactNode;
}

const EXIT_MS = 240;

export function SlideOverDrawer({
  open,
  onClose,
  widthClassName = 'w-[460px] max-w-[92vw]',
  panelClassName = 'bg-[#F5F7FB]/92 dark:bg-[#131826]/94',
  children,
}: SlideOverDrawerProps) {
  const [mounted, setMounted] = useState(open);
  const [visible, setVisible] = useState(false);
  const panelRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (open) {
      setMounted(true);
      let raf2 = 0;
      const raf1 = window.requestAnimationFrame(() => {
        raf2 = window.requestAnimationFrame(() => {
          setVisible(true);
          if (panelRef.current) followGlass(panelRef.current);
        });
      });
      return () => {
        window.cancelAnimationFrame(raf1);
        window.cancelAnimationFrame(raf2);
      };
    }

    setVisible(false);
    if (panelRef.current) followGlass(panelRef.current);
    const timer = window.setTimeout(() => setMounted(false), EXIT_MS);
    return () => window.clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
      onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!mounted) return null;

  return (
    <div
      className={`fixed inset-0 z-40 overflow-hidden ${visible ? '' : 'pointer-events-none'}`}
    >
      {/* Full-viewport backdrop so closing never reveals a hard vertical seam */}
      <div
        onClick={onClose}
        style={{
          opacity: visible ? 1 : 0,
          transition: visible ? 'opacity 280ms ease-out' : 'opacity 220ms ease-out',
        }}
        className="absolute inset-0 bg-black/22 backdrop-blur-[2px]"
      />
      <aside
        ref={panelRef}
        data-glass-plane=""
        style={{
          transform: visible ? 'translate3d(0, 0, 0)' : 'translate3d(100%, 0, 0)',
          transition: visible
            ? 'transform 300ms cubic-bezier(0.32, 0.72, 0, 1)'
            : 'transform 220ms cubic-bezier(0.32, 0.72, 0, 1)',
        }}
        className={`absolute top-0 right-0 bottom-0 flex ${widthClassName} flex-col overflow-x-hidden border-l border-black/[0.08] shadow-2xl backdrop-blur-2xl will-change-transform dark:border-white/[0.1] ${panelClassName}`}
      >
        {children}
      </aside>
    </div>
  );
}
