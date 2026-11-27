import type { Attachment, CoreState, EchoAction, EchoFile, Message } from '../types';
import { runEcho } from './echo-engine';
import { llmReady } from './llm';
import { actions, getState } from './store';
import { requestCommand, transferConversation, transferFile } from './devices';
import { now } from './utils';

export type TurnHooks = {
  onState?: (state: CoreState) => void;
  onAssistantDone?: (message: Message) => void;
  onNavigate?: (to: string) => void;
  notify?: (message: string, tone?: 'success' | 'error' | 'info') => void;
};

export type TurnOptions = TurnHooks & {
  conversationId: string;
  text: string;
  attachments?: EchoFile[];
  spreadsheetId?: string;
  sheet?: string;
  voice?: boolean;
  signal?: AbortSignal;
};

export type TurnResult = { conversationId: string; messageId: string; content: string } | null;

function attachmentOf(file: EchoFile): Attachment {
  return { fileId: file.id, name: file.name, kind: file.kind };
}

export function applyActions(list: EchoAction[], hooks: TurnHooks) {
  for (const action of list) {
    switch (action.kind) {
      case 'task:add':
        actions.addTask(action.task);
        hooks.notify?.(`Task added · ${action.task.title}`, 'success');
        break;
      case 'task:complete':
        actions.updateTask(action.id, { done: true, completedAt: now() });
        break;
      case 'memory:add':
        actions.addMemory(action.memory);
        hooks.notify?.(`Saved to memory · ${action.memory.title}`, 'success');
        break;
      case 'file:select':
        actions.selectFile(action.id);
        break;
      case 'navigate':
        hooks.onNavigate?.(action.to);
        break;
      case 'device:send-file': {
        const file = getState().files.find((f) => f.id === action.fileId);
        const device = getState().devices.find((d) => d.id === action.deviceId);
        if (!file) {
          hooks.notify?.('That file is no longer available.', 'error');
          break;
        }
        void transferFile(action.deviceId, file)
          .then(() => hooks.notify?.(`Delivered ${file.name} to ${device?.name ?? 'device'}`, 'success'))
          .catch((err) => hooks.notify?.(err instanceof Error ? err.message : 'Transfer failed.', 'error'));
        break;
      }
      case 'device:send-conversation': {
        const conv = getState().conversations.find((c) => c.id === action.conversationId);
        const device = getState().devices.find((d) => d.id === action.deviceId);
        if (!conv) {
          hooks.notify?.('That conversation is no longer available.', 'error');
          break;
        }
        void transferConversation(action.deviceId, conv)
          .then(() => hooks.notify?.(`Delivered “${conv.title}” to ${device?.name ?? 'device'}`, 'success'))
          .catch((err) => hooks.notify?.(err instanceof Error ? err.message : 'Transfer failed.', 'error'));
        break;
      }
      case 'device:command': {
        requestCommand(action.deviceId, action.command, action.payload)
          .then((res) => hooks.notify?.(res.message, res.ok ? 'success' : 'error'))
          .catch((err) => hooks.notify?.(err instanceof Error ? err.message : 'The device did not respond.', 'error'));
        break;
      }
    }
  }
}

export async function runTurn(opts: TurnOptions): Promise<TurnResult> {
  const state = getState();
  const conversation = state.conversations.find((c) => c.id === opts.conversationId);
  if (!conversation || opts.signal?.aborted) return null;

  const attachments = opts.attachments ?? [];
  const spreadsheetId = opts.spreadsheetId ?? attachments.find((file) => file.kind === 'spreadsheet')?.id;
  const history = [...conversation.messages];

  actions.addMessage(opts.conversationId, {
    role: 'user',
    content: opts.text,
    attachments: attachments.length ? attachments.map(attachmentOf) : undefined,
    spreadsheetId,
    sheet: opts.sheet,
    voice: opts.voice,
  });

  const placeholder = actions.addMessage(opts.conversationId, {
    role: 'assistant',
    content: '',
    status: 'streaming',
    engine: llmReady(state.settings) ? 'llm' : 'local',
  });

  let failed = false;
  let aborted = false;

  try {
    const stream = runEcho({
      input: opts.text,
      attachments,
      spreadsheetId,
      sheet: opts.sheet,
      settings: state.settings,
      files: state.files,
      memories: state.memories,
      tasks: state.tasks,
      devices: state.devices,
      conversations: state.conversations,
      conversationId: opts.conversationId,
      lastFileId: state.lastFileId,
      lastSpreadsheetId: state.lastSpreadsheetId,
      history,
      signal: opts.signal,
    });

    for await (const event of stream) {
      if (opts.signal?.aborted) {
        aborted = true;
        break;
      }
      switch (event.type) {
        case 'state':
          opts.onState?.(event.state);
          break;
        case 'delta':
          actions.appendToMessage(opts.conversationId, placeholder.id, event.text);
          break;
        case 'citations':
          actions.updateMessage(opts.conversationId, placeholder.id, { citations: event.citations });
          break;
        case 'followUps':
          actions.updateMessage(opts.conversationId, placeholder.id, { followUps: event.items });
          break;
        case 'chart':
          actions.updateMessage(opts.conversationId, placeholder.id, { chart: event.chart });
          break;
        case 'engine':
          actions.updateMessage(opts.conversationId, placeholder.id, { engine: event.engine });
          break;
        case 'actions':
          applyActions(event.actions, opts);
          break;
        case 'error':
          failed = true;
          opts.onState?.('error');
          actions.updateMessage(opts.conversationId, placeholder.id, {
            content: event.message,
            status: 'error',
          });
          break;
        case 'done':
          break;
      }
    }
  } catch (err) {
    aborted = (err as { name?: string })?.name === 'AbortError' || Boolean(opts.signal?.aborted);
    failed = !aborted;
    if (!aborted) {
      actions.updateMessage(opts.conversationId, placeholder.id, {
        content: err instanceof Error ? err.message : 'ECHO could not complete that request.',
        status: 'error',
      });
      opts.onState?.('error');
    }
  }

  const final = getState()
    .conversations.find((c) => c.id === opts.conversationId)
    ?.messages.find((m) => m.id === placeholder.id);

  if (aborted || opts.signal?.aborted) {
    actions.updateMessage(opts.conversationId, placeholder.id, {
      content: final?.content ?? '',
      status: 'stopped',
    });
    opts.onState?.('ready');
    return { conversationId: opts.conversationId, messageId: placeholder.id, content: final?.content ?? '' };
  }

  if (!failed && final) {
    actions.updateMessage(opts.conversationId, placeholder.id, { status: 'done' });
    opts.onState?.('ready');
    if (!final.content.trim()) {
      actions.updateMessage(opts.conversationId, placeholder.id, {
        content: 'I could not produce an answer for that. Try rephrasing, or attach a document so I can work from real content.',
        status: 'error',
      });
    } else {
      opts.onAssistantDone?.({ ...final, status: 'done' });
    }
  }

  return { conversationId: opts.conversationId, messageId: placeholder.id, content: final?.content ?? '' };
}

/** The latest instruction the user gave in a conversation (for regenerate). */
export function lastUserMessage(conversationId: string): Message | undefined {
  const conv = getState().conversations.find((c) => c.id === conversationId);
  return [...(conv?.messages ?? [])].reverse().find((m) => m.role === 'user');
}

export function filesFromAttachments(message: Message): EchoFile[] {
  const ids = new Set((message.attachments ?? []).map((a) => a.fileId));
  return getState().files.filter((f) => ids.has(f.id));
}
