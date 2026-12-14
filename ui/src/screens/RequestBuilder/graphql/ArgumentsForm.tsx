// Typed inputs for a GraphQL operation's arguments (step S27): scalars, enums as selects, lists with add/remove, input types as sub-forms.
import type { GraphqlSchema } from '../../../types/api.ts';
import { Icon } from '../../../components/Icon/index.tsx';
import { defaultFormValue, emptyValue, isJsonScalar, parseTypeRef, type ArgumentSpec, type FormValue, type ValueError } from '../../../lib/graphql/variables.ts';

interface EditorProps {
  schema: GraphqlSchema | null;
  typeRef: string;
  value: FormValue | undefined;
  onChange: (value: FormValue) => void;
  path: string;
  errors: ValueError[];
  label: string;
  depth?: number;
}

const errorFor = (errors: ValueError[], path: string) => errors.find((e) => e.path === path)?.message;

function ValueEditor({ schema, typeRef, value, onChange, path, errors, label, depth = 0 }: EditorProps) {
  const ref = parseTypeRef(typeRef);
  const def = schema?.types[ref.name];
  const error = errorFor(errors, path);
  const id = `gql-${path.replace(/[^A-Za-z0-9_-]/g, '-')}`;
  if (ref.list) {
    const items = Array.isArray(value) ? value : [];
    const itemRef = ref.itemNonNull ? `${ref.name}!` : ref.name;
    return (
      <fieldset className="gql-list" aria-label={label}>
        {items.map((item, index) => (
          <div className="gql-list-row" key={index}>
            <ValueEditor schema={schema} typeRef={itemRef} value={item} onChange={(next) => onChange(items.map((x, i) => (i === index ? next : x)))} path={`${path}[${index}]`} errors={errors} label={`${label} ${index + 1}`} depth={depth + 1} />
            <button type="button" className="text-button" aria-label={`Remove ${label} ${index + 1}`} onClick={() => onChange(items.filter((_, i) => i !== index))}>Remove</button>
          </div>
        ))}
        <button type="button" className="text-button" onClick={() => onChange([...items, emptyValue(schema, itemRef, depth + 1)])}><Icon name="plus" /> Add {label}</button>
        {error && <small className="gql-error" role="alert">{error}</small>}
      </fieldset>
    );
  }
  if (def?.kind === 'input' && depth < 5) {
    const obj = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
    return (
      <details className="gql-input" open={depth <= 1}>
        <summary>{label} <small>{ref.name}</small></summary>
        {(def.fields || []).map((field) => (
          <label className="gql-field" key={field.name}>
            <span>{field.name}{field.nonNull && field.default === undefined ? <b className="required-mark" aria-label="required"> *</b> : null}{field.default !== undefined ? <small className="gql-default"> default {field.default}</small> : null}</span>
            <ValueEditor schema={schema} typeRef={field.typeRef} value={obj[field.name]} onChange={(next) => onChange({ ...obj, [field.name]: next })} path={`${path}.${field.name}`} errors={errors} label={field.name} depth={depth + 1} />
          </label>
        ))}
      </details>
    );
  }
  const text = typeof value === 'string' ? value : '';
  if (def?.kind === 'enum') {
    return (
      <>
        <select id={id} aria-label={label} value={text} onChange={(event) => onChange(event.target.value)} aria-invalid={Boolean(error)}>
          <option value="">(not set)</option>
          {(def.values || []).map((v) => <option key={v} value={v}>{v}</option>)}
        </select>
        {error && <small className="gql-error" role="alert">{error}</small>}
      </>
    );
  }
  if (ref.name === 'Boolean') {
    return (
      <>
        <select id={id} aria-label={label} value={text} onChange={(event) => onChange(event.target.value)} aria-invalid={Boolean(error)}>
          <option value="">(not set)</option>
          <option value="true">true</option>
          <option value="false">false</option>
        </select>
        {error && <small className="gql-error" role="alert">{error}</small>}
      </>
    );
  }
  const json = isJsonScalar(ref.name);
  const hint = json ? 'JSON' : ref.name === 'DateTime' ? '2026-01-31T10:00:00Z' : ref.name === 'Int' || ref.name === 'Long' ? 'whole number' : ref.name === 'Float' ? 'number' : '';
  return (
    <>
      {json
        ? <textarea id={id} aria-label={label} rows={2} spellCheck={false} value={text} placeholder={hint} onChange={(event) => onChange(event.target.value)} aria-invalid={Boolean(error)} />
        : <input id={id} aria-label={label} spellCheck={false} value={text} placeholder={hint} inputMode={ref.name === 'Int' || ref.name === 'Long' || ref.name === 'Float' ? 'decimal' : undefined} onChange={(event) => onChange(event.target.value)} aria-invalid={Boolean(error)} />}
      {error && <small className="gql-error" role="alert">{error}</small>}
    </>
  );
}

export function ArgumentsForm({ schema, args, form, errors, onChange }: {
  schema: GraphqlSchema | null;
  args: ArgumentSpec[];
  form: Record<string, FormValue>;
  errors: ValueError[];
  onChange: (form: Record<string, FormValue>) => void;
}) {
  if (args.length === 0) return <p className="gql-empty">This operation takes no arguments.</p>;
  return (
    <div className="gql-arguments" role="group" aria-label="Arguments">
      {args.map((arg) => {
        const ref = parseTypeRef(arg.typeRef);
        const hasDefault = defaultFormValue(arg.default) !== null;
        return (
          <div className="gql-arg" key={arg.name} data-arg={arg.name}>
            <div className="gql-arg-label">
              <strong>{arg.name}</strong>
              {arg.required && <b className="required-mark" aria-label="required"> *</b>}
              <code>{arg.typeRef}</code>
              {hasDefault && <small className="gql-default">default {arg.default}</small>}
            </div>
            <ValueEditor schema={schema} typeRef={arg.typeRef} value={form[arg.name]} onChange={(next) => onChange({ ...form, [arg.name]: next })} path={arg.name} errors={errors} label={arg.name} />
            {arg.description && <small className="gql-hint">{arg.description}</small>}
            {ref.list && null}
          </div>
        );
      })}
    </div>
  );
}
