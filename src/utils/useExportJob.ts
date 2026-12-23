import { useRef, useState } from 'react';
import { EXPORT_JOB_KEYS } from '../services/settingsPersist';
import {
  applyExportEvent,
  parseExportJob,
  runBudget,
  serializeExportJob,
  settleItem,
  type ExportJob,
  type ExportTracker,
} from './exportRetry';

const PUBLISH_MS = 250;
const SAVE_MS = 5000;

export interface ExportJobController {
  tracker: ExportTracker;
  current: () => ExportJob | null;
  begin: (job: ExportJob) => void;
  /** Queue a retry; pairs give each item the id of its photo in the list now. */
  beginRetry: (pairs: Array<{ itemId: string; photoId: string }>) => void;
  patch: (patch: Partial<ExportJob>) => void;
  finish: (patch?: Partial<ExportJob>) => ExportJob | null;
  /** The run never started (e.g. folder picker closed): bring back the old job. */
  abandon: () => void;
  clear: () => void;
}

/**
 * Owns one export job. Events are applied to a ref and pushed to React at most
 * every 250 ms, so a 1,200 photo batch does not re-render the app 1,200 times.
 */
export function useExportJob(target: ExportJob['target']): [ExportJob | null, ExportJobController] {
  const [view, setView] = useState<ExportJob | null>(() => {
    try {
      return parseExportJob(localStorage.getItem(EXPORT_JOB_KEYS[target]), target);
    } catch {
      return null;
    }
  });
  const live = useRef<ExportJob | null>(view);

  const [controller] = useState<ExportJobController>(() => {
    let previous: ExportJob | null = null;
    let index = new Map<string, number>();
    let protectedPaths = new Set<string>();
    let timer: number | null = null;
    let savedAt = 0;

    const save = () => {
      savedAt = Date.now();
      try {
        if (live.current) localStorage.setItem(EXPORT_JOB_KEYS[target], serializeExportJob(live.current));
        else localStorage.removeItem(EXPORT_JOB_KEYS[target]);
      } catch {
        // storage full: the job still works, it just will not survive a reload
      }
    };
    const publish = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = null;
      setView(live.current ? { ...live.current, items: [...live.current.items] } : null);
      if (Date.now() - savedAt > SAVE_MS) save();
    };
    const reindex = () => {
      index = new Map((live.current?.items ?? []).map((item, i) => [item.id, i]));
    };
    const item = (id: string) => {
      const i = index.get(id);
      return i === undefined ? undefined : live.current?.items[i];
    };
    reindex();

    return {
      tracker: {
        budget: (id) => runBudget(item(id)),
        item,
        isProtectedPath: (path) => {
          const job = live.current;
          if (!job || job.retryRuns === 0) return false;
          // After a reload the finished paths are unknown: protect everything
          return job.restored || protectedPaths.has(path.toLowerCase());
        },
        emit: (event) => {
          const i = index.get(event.id);
          if (i === undefined || !live.current) return;
          live.current.items[i] = applyExportEvent(live.current.items[i], event);
          if (timer === null) timer = window.setTimeout(publish, PUBLISH_MS);
        },
      },
      current: () => live.current,
      begin: (job) => {
        previous = live.current;
        live.current = job;
        protectedPaths = new Set();
        reindex();
        publish();
      },
      beginRetry: (pairs) => {
        const job = live.current;
        if (!job) return;
        previous = job;
        const ids = new Map(pairs.map((p) => [p.itemId, p.photoId]));
        live.current = {
          ...job,
          items: job.items.map((i) => ({ ...i, id: ids.get(i.id) ?? i.id })),
          running: true,
          cancelled: false,
          retryRuns: job.retryRuns + 1,
        };
        protectedPaths = new Set(
          job.items.flatMap((i) => (i.status === 'success' && i.outPath ? [i.outPath.toLowerCase()] : []))
        );
        reindex();
        publish();
      },
      patch: (patch) => {
        if (!live.current) return;
        live.current = { ...live.current, ...patch };
        save();
        publish();
      },
      finish: (patch) => {
        if (!live.current) return null;
        live.current = {
          ...live.current,
          ...patch,
          items: live.current.items.map(settleItem),
          running: false,
        };
        previous = null;
        save();
        publish();
        return live.current;
      },
      abandon: () => {
        live.current = previous ? { ...previous, running: false } : null;
        previous = null;
        reindex();
        save();
        publish();
      },
      clear: () => {
        live.current = null;
        previous = null;
        reindex();
        save();
        publish();
      },
    };
  });

  return [view, controller];
}
