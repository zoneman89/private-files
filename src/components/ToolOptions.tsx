// A tool's options, generated from its field list. Short choices are Kibo Choiceboxes (cards), the rest are inputs/selects.
import { Choicebox, ChoiceboxIndicator, ChoiceboxItem, ChoiceboxItemDescription, ChoiceboxItemHeader, ChoiceboxItemTitle } from "@/components/kibo-ui/choicebox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { Tool } from "@/engine/tools";

export function ToolOptions({ tool, values, onChange }: { tool: Tool; values: Record<string, string>; onChange: (id: string, v: string) => void }) {
  const fields = (tool.fields || []).filter(f => !f.showIf || f.showIf(values));
  if (!fields.length) return null;
  const choices = fields.filter(f => f.choice), rest = fields.filter(f => !f.choice);
  return (
    <div className="space-y-5">
      {choices.map(f => (
        <div key={f.id} className="space-y-2">
          <Label className="text-muted-foreground">{f.label}</Label>
          <Choicebox value={values[f.id]} onValueChange={v => onChange(f.id, v)} aria-label={f.label}
            className={`grid gap-2 ${f.options!.length === 2 ? "sm:grid-cols-2" : "sm:grid-cols-3"}`}>
            {f.options!.map(([v, label, hint]) => {
              const id = `${tool.id}-${f.id}-${v}`;
              return (
                <ChoiceboxItem key={v} value={v} id={id} className="has-data-[state=checked]:border-primary">
                  <ChoiceboxItemHeader>
                    <ChoiceboxItemTitle>{label}</ChoiceboxItemTitle>
                    {hint && <ChoiceboxItemDescription>{hint}</ChoiceboxItemDescription>}
                  </ChoiceboxItemHeader>
                  <ChoiceboxIndicator id={id} />
                </ChoiceboxItem>
              );
            })}
          </Choicebox>
        </div>
      ))}
      {rest.length > 0 && (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] gap-4">
          {rest.map(f => (
            <div key={f.id} className="grid gap-2">
              <Label htmlFor={`opt-${f.id}`} className="text-muted-foreground">{f.label}</Label>
              {f.type === "select" ? (
                <Select value={values[f.id]} onValueChange={v => onChange(f.id, v)}>
                  <SelectTrigger id={`opt-${f.id}`} className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent>{f.options!.map(([v, label]) => <SelectItem key={v} value={v}>{label}</SelectItem>)}</SelectContent>
                </Select>
              ) : (
                <Input id={`opt-${f.id}`} data-opt={f.id} type={f.type} value={values[f.id] ?? ""} placeholder={f.placeholder}
                  autoComplete={f.type === "password" ? "off" : undefined} onChange={e => onChange(f.id, e.target.value)} />
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
