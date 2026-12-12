import type { DetailsHTMLAttributes, Ref } from 'react';

// A disclosure menu: Escape closes it and returns focus to its summary. Children supply the <summary> and the items.
export function Menu({ ref, children, ...props }: DetailsHTMLAttributes<HTMLDetailsElement> & { ref?: Ref<HTMLDetailsElement> }) {
  return (
    <details ref={ref} {...props} onKeyDown={(event) => {
      props.onKeyDown?.(event);
      if (event.key === 'Escape') {
        event.currentTarget.open = false;
        event.currentTarget.querySelector('summary')?.focus();
      }
    }}>{children}</details>
  );
}
