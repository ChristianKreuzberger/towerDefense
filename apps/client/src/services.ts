import { createSoundEngine } from "./audio/index";
import { setEffectsEnabledProvider } from "./board";
import { diagnostics, downloadDiagnostics } from "./diagnostics";
import { must } from "./dom";
import { createSettingsStore } from "./settings/settings";
import { mountSettingsDialog } from "./settings/settings-dialog";
import { mountTour } from "./tour";
import { createTourStore } from "./tour-data";

// Long-lived presentation services (settings, sound, dialogs) created once at startup.

export const settingsStore = createSettingsStore();
export const soundEngine = createSoundEngine({ settings: settingsStore });
soundEngine.bindUnlock(document);
setEffectsEnabledProvider(() => settingsStore.get().effects);
export const tourStore = createTourStore();
export const tour = mountTour({ root: must<HTMLElement>("tourRoot"), onDismiss: () => tourStore.markSeen() });
diagnostics.installGlobalErrorHandlers();
export { diagnostics };
export const settingsDialog = mountSettingsDialog({
  root: must<HTMLElement>("settingsRoot"),
  settings: settingsStore,
  engine: soundEngine,
  onExportDiagnostics: () => downloadDiagnostics(diagnostics.exportReport())
});
