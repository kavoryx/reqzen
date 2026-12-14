// The generated GraphQL document (step S27). Editing it switches to "custom document" mode, which stops regeneration.
export function DocumentPreview({ query, custom, onEdit, onReset, includeTypename, onTypename }: {
  query: string;
  custom: boolean;
  onEdit: (query: string) => void;
  onReset: () => void;
  includeTypename: boolean;
  onTypename: (value: boolean) => void;
}) {
  return (
    <div className="gql-document">
      {custom
        ? <textarea aria-label="GraphQL document" rows={12} spellCheck={false} value={query} onChange={(event) => onEdit(event.target.value)} />
        : <pre aria-label="GraphQL document" className="gql-preview" tabIndex={0}>{query}</pre>}
      <div className="gql-document-actions">
        {custom
          ? <><span className="gql-warning">Custom document: Reqzen no longer rewrites it.</span><button type="button" className="text-button" onClick={onReset}>Reset to generated</button></>
          : <><button type="button" className="text-button" onClick={() => onEdit(query)}>Edit document</button><label className="check-row"><input type="checkbox" checked={includeTypename} onChange={(event) => onTypename(event.target.checked)} /><span>Add __typename</span></label></>}
      </div>
    </div>
  );
}
