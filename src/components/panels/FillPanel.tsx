// The PDF's form fields as inputs.
import { useEffect, useState } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { call, toPayload } from "@/engine/rpc";
import type { PanelProps } from "./types";

type FormField = { name: string; type: string; value?: string | boolean; options?: string[]; max?: number };
const NONE = "__none__";

export function FillPanel({ files: [f], onReady }: PanelProps) {
  const [fields, setFields] = useState<FormField[] | null>(null);
  const [values, setValues] = useState<Record<string, string | boolean>>({});

  useEffect(() => {
    let alive = true;
    (async () => {
      const [res] = await call("pdf", "formFields", [await toPayload(f)]);
      const list: FormField[] = JSON.parse(new TextDecoder().decode(res.data)).filter((x: FormField) => x.type !== "other");
      if (!alive) return;
      setFields(list);
      setValues(Object.fromEntries(list.map(x => [x.name, x.type === "checkbox" ? !!x.value : (x.value as string) || ""])));
    })().catch(e => onReady(null, e));
    return () => { alive = false; };
  }, [f]);

  useEffect(() => {
    if (fields) onReady({ values: () => values, test: { set: (k: string, v: string | boolean) => setValues(s => ({ ...s, [k]: v })) } });
  }, [fields, values]);

  if (!fields) return <p className="flex items-center gap-2 text-sm text-muted-foreground"><Spinner /> Reading form fields…</p>;
  if (!fields.length) return <p className="text-sm text-muted-foreground">This PDF has no fillable form fields.</p>;
  const set = (k: string, v: string | boolean) => setValues(s => ({ ...s, [k]: v }));
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">{fields.length} field{fields.length > 1 ? "s" : ""} found.</p>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(14rem,1fr))] gap-4">
        {fields.map(fl => fl.type === "checkbox" ? (
          <Label key={fl.name} className="flex items-center gap-2 self-end rounded-lg border p-3 font-normal">
            <Checkbox checked={!!values[fl.name]} onCheckedChange={v => set(fl.name, !!v)} aria-label={fl.name} /> {fl.name}
          </Label>
        ) : fl.options ? (
          <div key={fl.name} className="grid gap-2">
            <Label>{fl.name}</Label>
            <Select value={(values[fl.name] as string) || NONE} onValueChange={v => set(fl.name, v === NONE ? "" : v)}>
              <SelectTrigger className="w-full" aria-label={fl.name}><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>—</SelectItem>
                {fl.options.map(o => <SelectItem key={o} value={o}>{o}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        ) : (
          <div key={fl.name} className="grid gap-2">
            <Label htmlFor={`ff-${fl.name}`}>{fl.name}</Label>
            <Input id={`ff-${fl.name}`} maxLength={fl.max} value={values[fl.name] as string} onChange={e => set(fl.name, e.target.value)} />
          </div>
        ))}
      </div>
    </div>
  );
}
