import { useEffect } from 'react';
import { useAppStore } from '../store/appStore';

/**
 * Bootstraps data from the main process into the Zustand store.
 * Call once at the root of the app.
 */
export function useAppInit() {
  const {
    setSettings, setFolders, setSyncJobs,
    setAdapterTypes, setAdapterHealth, setMappings, setWatchStatus,
    addLog, addEvent, upsertSyncJob,
  } = useAppStore();

  useEffect(() => {
    const api = window.electronAPI;
    if (!api) {
      console.error('electronAPI is unavailable. Check preload script loading.');
      return;
    }

    // Load initial data
    api.settings.get().then(setSettings).catch(console.error);
    api.folders.get().then(setFolders).catch(console.error);
    api.sync.getJobs().then(setSyncJobs).catch(console.error);
    api.adapters.getAll().then(setAdapterTypes).catch(console.error);
    api.adapters.healthCheck().then(setAdapterHealth).catch(console.error);
    api.notebooks.getMappings().then(setMappings).catch(console.error);
    api.watch.getStatus().then(setWatchStatus).catch(console.error);
    api.logs.get(200).then((logs) => logs.forEach(addLog)).catch(console.error);

    // Subscribe to live events
    const unsubLog = api.logs.onEntry((e) => addLog(e as Parameters<typeof addLog>[0]));
    const unsubEvent = api.watch.onEvent((e) => addEvent(e as Parameters<typeof addEvent>[0]));
    const unsubSync = api.sync.onProgress((j) => upsertSyncJob(j as Parameters<typeof upsertSyncJob>[0]));

    return () => {
      unsubLog();
      unsubEvent();
      unsubSync();
    };
  }, []);
}
