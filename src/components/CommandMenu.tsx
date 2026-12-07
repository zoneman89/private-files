// ⌘K: jump to any tool.
import { useEffect } from "react";
import { Command, CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { GROUPS, TOOLS, type Tool } from "@/engine/tools";
import { ToolIcon } from "./icons";

export function CommandMenu({ open, setOpen, onSelect }: { open: boolean; setOpen: (v: boolean) => void; onSelect: (t: Tool) => void }) {
  useEffect(() => {
    const down = (e: KeyboardEvent) => { if (e.key === "k" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); setOpen(!open); } };
    addEventListener("keydown", down);
    return () => removeEventListener("keydown", down);
  }, [open]);
  return (
    <CommandDialog open={open} onOpenChange={setOpen} title="Find a tool" description="Search all tools">
      <Command>
      <CommandInput placeholder="What do you want to do? e.g. merge, sign, heic…" />
      <CommandList>
        <CommandEmpty>No tool found.</CommandEmpty>
        {GROUPS.map(g => (
          <CommandGroup key={g} heading={g}>
            {TOOLS.filter(t => t.group === g).map(t => (
              <CommandItem key={t.id} value={t.title} keywords={[t.desc, t.group]} onSelect={() => { onSelect(t); setOpen(false); }}>
                <ToolIcon id={t.id} /> <span className="whitespace-nowrap">{t.title}</span>
                <span className="ml-auto hidden min-w-0 truncate text-xs text-muted-foreground sm:block">{t.desc.split(".")[0]}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        ))}
      </CommandList>
      </Command>
    </CommandDialog>
  );
}
