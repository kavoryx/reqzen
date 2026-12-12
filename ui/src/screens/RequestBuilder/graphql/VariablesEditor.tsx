// The variables as JSON, kept in sync with the arguments form (step S27).
import { useEffect, useState } from 'react';

export function VariablesEditor({ text, onText, unknownKeys }: { text: string; onText: (text: string) => void; unknownKeys: string[] }) {
  const [draft, setDraft] = useState(text);
  const [error, setError] = useState('');
  // The form changed the variables: show the new text unless the user is in the middle of a valid edit of their own.
  useEffect(() => {
    setDraft((current) => {
      // Reformatting what the user is typing would move the cursor: keep the draft when it means the same thing.
      try { if (JSON.stringify(JSON.parse(current || '{}')) === JSON.stringify(JSON.parse(text || '{}'))) return current; } catch { /* a half-typed draft is replaced */ }
      return text;
    });
    setError('');
  }, [text]);
  const edit = (value: string) => {
    setDraft(value);
    try {
      const parsed = JSON.parse(value || '{}') as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Variables must be a JSON object.');
      setError('');
      onText(value);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Not valid JSON.');
    }
  };
  return (
    <div className="gql-variables">
      <textarea aria-label="Variables (JSON)" rows={6} spellCheck={false} value={draft} onChange={(event) => edit(event.target.value)} aria-invalid={Boolean(error)} />
      {error && <small className="gql-error" role="alert">{error}</small>}
      {unknownKeys.length > 0 && <small className="gql-warning" role="status">Not an argument of this operation: {unknownKeys.join(', ')}.</small>}
    </div>
  );
}
