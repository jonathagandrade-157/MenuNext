/** Campo de endereço com rótulo visível, usado no checkout e na consulta de entrega da vitrine. */
export function AddressField({ id, label, wrapper = "", className = "", ...input }: React.InputHTMLAttributes<HTMLInputElement> & { id: string; label: string; wrapper?: string }) {
  return (
    <div className={`min-w-0 ${wrapper}`}>
      <label htmlFor={id} className="mb-1 block text-label-sm text-text-muted">
        {label}
      </label>
      <input
        id={id}
        {...input}
        className={`w-full min-h-11 rounded-xl border border-border bg-surface-card px-3 py-2.5 text-body-md text-graphite placeholder:text-slate-400 focus:border-primary focus:outline-none focus:ring-[3px] focus:ring-primary/15 ${className}`}
      />
    </div>
  );
}
