export function PartialMatches({ terms }: { terms: string[] }) {
  if (!terms.length) return null;
  return (
    <p
      data-clarity-mask=""
      className="mt-3 text-sm leading-6 text-[var(--muted-foreground)] [overflow-wrap:anywhere]"
    >
      <strong className="text-foreground">Partial matches excluded from coverage</strong>
      {' · '}
      {terms.slice(0, 8).join(', ')}
      {terms.length > 8 && ` and ${terms.length - 8} more`}. These appear only inside longer terms.
      Check whether they mean the same thing before editing.
    </p>
  );
}
