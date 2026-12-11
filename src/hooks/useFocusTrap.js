import { useEffect } from 'react';

const focusableSelector = 'button, [href], input, select, textarea, [tabindex]';

export function useFocusTrap(ref, isActive, initialFocusRef) {
  useEffect(() => {
    const container = ref.current;
    if (!isActive || !container) return;

    const previousFocus = document.activeElement;
    const focusable = () => [...container.querySelectorAll(focusableSelector)].filter(
      (element) => element.tabIndex >= 0 && !element.matches(':disabled') && !element.closest('[hidden], [inert]')
        && (!element.checkVisibility || element.checkVisibility())
    );
    (initialFocusRef?.current || focusable()[0])?.focus();

    const handleTab = (event) => {
      if (event.key !== 'Tab') return;
      const elements = focusable();
      if (!elements.length) return;
      const first = elements[0];
      const last = elements.at(-1);
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    container.addEventListener('keydown', handleTab);
    return () => {
      container.removeEventListener('keydown', handleTab);
      if (previousFocus?.isConnected && (document.activeElement === document.body || container.contains(document.activeElement))) {
        previousFocus.focus();
      }
    };
  }, [ref, isActive, initialFocusRef]);
}
