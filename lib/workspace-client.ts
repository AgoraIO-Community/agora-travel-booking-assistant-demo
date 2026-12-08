let bootstrap: Promise<void> | undefined;

export function ensureWorkspaceSession() {
  bootstrap ??= fetch('/api/workspace', { method: 'HEAD', cache: 'no-store' })
    .then((response) => {
      if (!response.ok) throw new Error('Could not start the sandbox workspace.');
    })
    .catch((error: unknown) => {
      bootstrap = undefined;
      throw error;
    });

  return bootstrap;
}
