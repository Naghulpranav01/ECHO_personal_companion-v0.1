import { useCallback, useEffect, useRef, useState } from 'react';
import type { EchoFile } from '../types';
import { parseFile } from '../lib/parse-files';
import { hasContent } from '../lib/documents';
import { actions } from '../lib/store';
import { toast } from '../components/ui';
import { useRuntimeSuspended } from '../components/PrivacyContext';

type UploadJob = { controller: AbortController; done: number; total: number };

export function useUploader() {
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const jobs = useRef(new Set<UploadJob>());
  const mountedRef = useRef(true);
  const suspended = useRuntimeSuspended();
  const suspendedRef = useRef(suspended);
  suspendedRef.current = suspended;

  const publish = useCallback(() => {
    if (!mountedRef.current) return;
    const active = [...jobs.current];
    setUploading(active.length > 0);
    setProgress({
      done: active.reduce((sum, job) => sum + job.done, 0),
      total: active.reduce((sum, job) => sum + job.total, 0),
    });
  }, []);

  const cancel = useCallback(() => {
    jobs.current.forEach((job) => job.controller.abort());
  }, []);

  useEffect(() => {
    if (suspended) cancel();
  }, [suspended, cancel]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      cancel();
    };
  }, [cancel]);

  const upload = useCallback(async (list: File[]): Promise<EchoFile[]> => {
    if (suspendedRef.current || !list.length) return [];
    const job: UploadJob = { controller: new AbortController(), done: 0, total: list.length };
    jobs.current.add(job);
    publish();
    const added: EchoFile[] = [];
    try {
      for (const file of list) {
        if (job.controller.signal.aborted) break;
        let parsed: EchoFile;
        try {
          parsed = await parseFile(file, job.controller.signal);
        } catch (err) {
          if (job.controller.signal.aborted || (err as { name?: string })?.name === 'AbortError') break;
          toast(`${file.name} could not be read`, { description: err instanceof Error ? err.message : 'Upload failed.', tone: 'error' });
          job.done += 1;
          publish();
          continue;
        }
        if (job.controller.signal.aborted) break;
        actions.addFile(parsed);
        added.push(parsed);
        job.done += 1;
        publish();
        if (parsed.status === 'error') {
          toast(`${parsed.name} could not be read`, { description: parsed.error, tone: 'error' });
        }
      }
    } finally {
      job.done = job.total;
      jobs.current.delete(job);
      publish();
    }

    const ready = added.filter((file) => file.status === 'ready');
    const indexed = ready.filter(hasContent).length;
    if (ready.length && mountedRef.current && !suspendedRef.current) {
      toast(`${ready.length} file${ready.length === 1 ? '' : 's'} added`, {
        description: indexed
          ? `${indexed} searchable. Open Document Intelligence, Data Lab, or attach to a chat.`
          : 'Preview/metadata only. Open the file for Global transcription or OCR guidance.',
        tone: 'success',
      });
    }
    return added;
  }, [cancel, publish]);

  return { uploading, progress, upload, cancel };
}

export function pickFiles(accept: string, onFiles: (files: File[]) => void, multiple = true) {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = accept;
  input.multiple = multiple;
  input.onchange = () => {
    const files = Array.from(input.files ?? []);
    if (files.length) onFiles(files);
  };
  input.click();
}
