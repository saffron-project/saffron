export function installDevtoolsShortcut(
  reportError: (error: unknown) => void = console.error,
) {
  if (
    import.meta.env.VITE_BACKEND === 'memory' ||
    import.meta.env.MODE === 'test'
  )
    return () => {};
  let disposed = false,
    dispose = () => {};
  void import('@wailsio/runtime')
    .then(({ System, Window: wailsWindow }) => {
      if (!System.IsDebug() || disposed) return;
      const handler = (event: KeyboardEvent) => {
        if (event.code !== 'F12') return;
        event.preventDefault();
        event.stopImmediatePropagation();
        void wailsWindow.OpenDevTools().catch(reportError);
      };
      window.addEventListener('keydown', handler, { capture: true });
      dispose = () =>
        window.removeEventListener('keydown', handler, { capture: true });
    })
    .catch(reportError);
  return () => {
    disposed = true;
    dispose();
  };
}
