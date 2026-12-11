import type { ComponentChildren } from 'preact';
import { useRef, useState } from 'preact/hooks';
import { WiredGlyphApprovalCard } from '#code-oss/ui/GlyphApprovalCard/GlyphApprovalCard.wired.tsx';
import { WiredGlyphQuestionCard } from '#code-oss/ui/GlyphQuestionCard/GlyphQuestionCard.wired.tsx';
import { GlyphRunStatus } from '#src/desktop/protocol/events/GlyphRunProjection.js';
import { GlyphTranscriptRole } from '#src/desktop/workbench/GlyphTranscriptEntry.js';
import type { GlyphWorkbenchState } from '#src/desktop/workbench/GlyphWorkbenchState.js';
import type { GlyphWorkbenchViewActions } from '#src/desktop/workbench/GlyphWorkbenchView.js';
import type { GlyphDelegation } from '#src/desktop/protocol/events/GlyphDelegation.js';
import {
  GlyphAgentDelivery,
  GlyphDelegationCard,
  GlyphDelegationDrawer,
  GlyphDelegationHeader,
  GlyphDelegationResult,
} from './GlyphCollaboration.presentational.tsx';

export function useGlyphCollaboration(state: GlyphWorkbenchState, actions: GlyphWorkbenchViewActions) {
  const [error, setError] = useState('');
  const stopping = useRef(new Set<string>());
  const chatId = state.selectedChatId;
  const tasks = state.delegations ?? [];
  const children = tasks.filter(task => task.parentChatId === chatId);
  const child = tasks.find(task => task.childChatId === chatId);
  const title = (id: string) => state.chats.find(chat => chat.id === id)?.title ?? 'Chat';
  const open = (id: string, messageId?: string) => {
    setError('');
    void actions
      .openChat(id)
      .then(() => {
        if (messageId) {
          requestAnimationFrame(() => {
            const element = document.querySelector(`#${CSS.escape(`glyph-delivery-${messageId}`)}`);
            if (!(element instanceof HTMLDetailsElement)) return;
            element.open = true;
            element.scrollIntoView({ block: 'nearest' });
            element.querySelector('summary')?.focus();
          });
        }
      })
      .catch((cause: unknown) => {
        setError(String(cause));
      });
  };
  const properties = (task: GlyphDelegation) => {
    const run = state.runs.findLast(value => value.chatId === task.childChatId);
    const status =
      run?.status === GlyphRunStatus.WAITING_FOR_APPROVAL
        ? 'Waiting for your approval'
        : run?.status === GlyphRunStatus.WAITING_FOR_QUESTION
          ? 'Waiting for your answer'
          : undefined;
    return {
      task,
      ...(status ? { status } : {}),
      open: state.chats.some(chat => chat.id === task.childChatId)
        ? () => {
            open(task.childChatId);
          }
        : undefined,
      stop:
        !state.readOnly && actions.stopDelegation
          ? () => {
              if (stopping.current.has(task.id)) return;
              stopping.current.add(task.id);
              setError('');
              void actions
                .stopDelegation?.(task.parentChatId, task.id)
                .catch((cause: unknown) => {
                  setError(String(cause));
                })
                .finally(() => {
                  stopping.current.delete(task.id);
                });
            }
          : undefined,
    };
  };

  const cards = new Map<string, ComponentChildren[]>();
  const before = new Map<string, ComponentChildren[]>();
  const unattached: ComponentChildren[] = [];
  const entries = new Set(
    state.transcript.filter(entry => entry.role === GlyphTranscriptRole.ASSISTANT).map(entry => entry.id),
  );
  const attach = (groups: Map<string, ComponentChildren[]>, runId: string | undefined, element: ComponentChildren) => {
    if (!runId || !entries.has(runId)) {
      unattached.push(element);
      return;
    }
    const group = groups.get(runId) ?? [];
    group.push(element);
    groups.set(runId, group);
  };
  for (const task of children) {
    const run = state.runs.findLast(run => run.chatId === task.childChatId);
    const props = properties(task);
    attach(
      cards,
      task.parentRunId,
      <div key={task.id}>
        <GlyphDelegationCard {...props} />
        {run?.approval && (
          <WiredGlyphApprovalCard
            key={run.approval.id}
            request={run.approval}
            chatId={run.chatId}
            runId={run.runId}
            actions={actions}
            disabled={state.readOnly}
          />
        )}
        {run?.question && (
          <WiredGlyphQuestionCard
            key={run.question.id}
            request={run.question}
            chatId={run.chatId}
            runId={run.runId}
            actions={actions}
            disabled={state.readOnly}
            initialAnswers={[]}
            onDraftChange={() => {}}
          />
        )}
      </div>,
    );
    if (task.mode === 'background' && task.settledAt)
      attach(
        before,
        `delegation-result:result:${task.id}`,
        <GlyphDelegationResult key={`result:${task.id}`} {...props} />,
      );
  }
  for (const message of state.agentMessages ?? []) {
    const sending = message.fromChatId === chatId;
    if (!sending && (message.toChatId !== chatId || message.status !== 'sent')) continue;
    const otherId = sending ? message.toChatId : message.fromChatId;
    attach(
      sending ? cards : before,
      sending ? message.fromRunId : message.toRunId,
      <GlyphAgentDelivery
        key={message.id}
        message={message}
        sending={sending}
        title={title(otherId)}
        parent={child?.parentChatId === otherId}
        open={
          message.status === 'sent'
            ? () => {
                open(otherId, message.id);
              }
            : undefined
        }
      />,
    );
  }
  return {
    child,
    error,
    transcript: {
      before,
      cards,
      unattached,
      toolCallIds: new Set(children.flatMap(task => (task.parentToolCallId ? [task.parentToolCallId] : []))),
      openSubagent: (id: string) => {
        if (children.some(task => task.childChatId === id)) open(id);
      },
    },
    drawer: (
      <GlyphDelegationDrawer
        tasks={children
          .filter(task => task.mode === 'background' && ['starting', 'running', 'stopping'].includes(task.status))
          .map(task => properties(task))}
      />
    ),
    header: child && (
      <GlyphDelegationHeader
        task={child}
        parentTitle={title(child.parentChatId)}
        openParent={() => {
          open(child.parentChatId);
        }}
      />
    ),
  };
}
