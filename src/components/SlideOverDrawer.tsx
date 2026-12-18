import { useEffect, useRef, useState, type ReactNode } from 'react';
import { followGlass } from '@/components/liquid-glass/glass-layer';

interface SlideOverDrawerProps {
  open: boolean;
  onClose: () => void;
  widthClassName?: string;
  panelClassName?: string;
  children: ReactNode;
}

const EXIT_MS = 210;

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
      className={`fixed inset-0 z-40 flex justify-end ${visible ? '' : 'pointer-events-none'}`}
    >
      <div
        onClick={onClose}
        className={`flex-1 bg-black/20 backdrop-blur-[2px] transition-opacity ${
          visible ? 'opacity-100 duration-250 ease-out' : 'opacity-0 duration-200 ease-in'
        }`}
      />
      <aside
        ref={panelRef}
        data-glass-plane=""
        className={`flex h-full ${widthClassName} flex-col border-l border-black/[0.08] shadow-2xl backdrop-blur-2xl will-change-transform transition-[transform,opacity] dark:border-white/[0.1] ${panelClassName} ${
          visible
            ? 'translate-x-0 opacity-100 duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]'
            : 'translate-x-full opacity-95 duration-200 ease-[cubic-bezier(0.4,0,1,1)]'
        }`}
      >
        {children}
      </aside>
    </div>
  );
}
