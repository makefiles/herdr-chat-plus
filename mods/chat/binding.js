// Pane/tab IDs are machine-local and are resolved through their owner at run
// time. Do not persist a client-specific connection alias in the binding key.
export function bindingKey(owner, terminal) {
  const local = value => value?.split('/').pop();
  if (!owner?.owner_tab || !owner?.owner_pane || !terminal) return null;
  return JSON.stringify([local(owner.owner_tab), local(owner.owner_pane), local(terminal)]);
}

export function chooseBinding(previous, result, process) {
  if (!process) return null;
  if (result?.invalidPrevious) previous = null;
  // Several open threads show this name: only a /status pick still says which.
  if (result?.nameShared && previous?.evidence !== "status") previous = null;
  if (result?.file) return { file: result.file, process, evidence: result.evidence };
  // No thread name in the title (a new thread, /new). Keep only a /status pick
  // that is still locked and can be this thread: one without a name, or any
  // while this Codex's title has never shown a name (a title set up without one).
  if (result?.evidence === "new") return previous?.process === process && previous.evidence === "status"
    && result.previousLocked !== false && (result.previousUnnamed || !result.titleShowedName) ? previous : null;
  // Keep a manual selection while that primary is still among the locked threads.
  if (result?.evidence === "writer" && result.previousLocked && previous?.evidence === "status" && previous.process === process) return previous;
  if (previous?.evidence === "writer") return null;
  // An explicit status panel with a different/missing log is contradictory
  // evidence. An ordinary screen with too little matching text is not.
  if (['status', 'title', 'writer'].includes(result?.evidence)) return null;
  return previous?.process === process ? previous : null;
}
