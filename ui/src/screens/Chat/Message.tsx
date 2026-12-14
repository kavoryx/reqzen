import { useEffect, useRef } from 'react';
import type { ChatMessage } from './types.ts';

// Messages are plain text. Nothing a model or a server wrote is ever rendered as HTML.
export function MessageLog({ messages }: { messages: ChatMessage[] }) {
  const end = useRef<HTMLLIElement>(null);
  useEffect(() => { end.current?.scrollIntoView?.({ block: 'end' }); }, [messages.length]);
  return (
    <ol className="chat-log" role="log" aria-live="polite" aria-relevant="additions" aria-label="Conversation">
      {messages.map((message) => (
        <li key={message.id} className={`chat-message chat-${message.role} chat-kind-${message.kind}`}>
          <span className="chat-who">{message.role === 'user' ? 'You' : message.role === 'agent' ? 'Reqzen' : 'Note'}</span>
          <p>{message.text}</p>
        </li>
      ))}
      <li ref={end} className="chat-end" aria-hidden="true" />
    </ol>
  );
}
