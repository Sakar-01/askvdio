import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy, KeyRound, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { API_URL, api, ApiError } from "@/lib/api";
import { BRAND } from "@/lib/brand";
import { Button } from "../ui/button";
import { Card, Input, Skeleton, Spinner } from "../ui/primitives";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../ui/radix";

function CopyBlock({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="relative">
      <pre className="overflow-x-auto rounded-lg border bg-muted/50 p-3 pr-12 font-mono text-xs leading-relaxed">{text}</pre>
      <Button
        size="icon"
        variant="ghost"
        className="absolute right-1.5 top-1.5 h-7 w-7"
        aria-label="Copy"
        onClick={async () => {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        }}
      >
        {copied ? <Check /> : <Copy />}
      </Button>
    </div>
  );
}

export function McpConnect() {
  const qc = useQueryClient();
  const keys = useQuery({ queryKey: ["api-keys"], queryFn: api.apiKeys });
  const [name, setName] = useState("");
  const [newKey, setNewKey] = useState<string | null>(null);
  const create = useMutation({
    mutationFn: () => api.createApiKey(name.trim() || "MCP key"),
    onSuccess: (k) => {
      setNewKey(k.key);
      setName("");
      qc.invalidateQueries({ queryKey: ["api-keys"] });
    },
    onError: (e: ApiError) => toast.error(e.message),
  });
  const revoke = useMutation({
    mutationFn: api.revokeApiKey,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["api-keys"] });
      toast.success("Key revoked");
    },
  });

  const url = `${API_URL}/mcp`;
  const key = newKey ?? "YOUR_API_KEY";
  const slug = BRAND.name.toLowerCase();
  const configs = {
    claude: JSON.stringify(
      {
        mcpServers: {
          [slug]: {
            command: "npx",
            args: ["-y", "mcp-remote", url, "--header", "Authorization:${AUTH}"],
            env: { AUTH: `Bearer ${key}` },
          },
        },
      },
      null,
      2,
    ),
    cursor: JSON.stringify({ mcpServers: { [slug]: { url, headers: { Authorization: `Bearer ${key}` } } } }, null, 2),
    code: `claude mcp add --transport http ${slug} ${url} \\\n  --header "Authorization: Bearer ${key}"`,
  };

  return (
    <Card className="p-6">
      <h2 className="font-semibold">Use your videos in Claude and Cursor (MCP)</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Connect an MCP client to search your collections from your AI assistant. Tools: <code>find_moment</code>,{" "}
        <code>ask_videos</code>, <code>summarize_video</code>, <code>list_my_videos</code>. Answers and new summaries use
        your daily AI answers, same as the web app.
      </p>

      <div className="mt-5 space-y-2">
        <h3 className="text-sm font-medium">API keys</h3>
        {keys.isLoading ? (
          <Skeleton className="h-10" />
        ) : (
          <ul className="divide-y rounded-lg border">
            {keys.data?.length === 0 && <li className="p-3 text-sm text-muted-foreground">No keys yet.</li>}
            {keys.data?.map((k) => (
              <li key={k.id} className="flex items-center gap-3 p-3 text-sm">
                <KeyRound className="h-4 w-4 text-muted-foreground" />
                <span className="font-medium">{k.name}</span>
                <code className="text-xs text-muted-foreground">{k.prefix}…</code>
                <span className="ml-auto text-xs text-muted-foreground">
                  {k.last_used_at ? `Used ${new Date(k.last_used_at).toLocaleDateString()}` : "Never used"}
                </span>
                <Button
                  size="icon"
                  variant="ghost"
                  className="h-7 w-7 hover:text-destructive"
                  aria-label={`Revoke ${k.name}`}
                  onClick={() => revoke.mutate(k.id)}
                >
                  <Trash2 />
                </Button>
              </li>
            ))}
          </ul>
        )}
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            create.mutate();
          }}
        >
          <Input
            placeholder="Key name, e.g. Claude Desktop"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={60}
            aria-label="Key name"
          />
          <Button type="submit" variant="outline" disabled={create.isPending}>
            {create.isPending ? <Spinner /> : <Plus />} Create key
          </Button>
        </form>
        {newKey && (
          <div className="rounded-lg border border-warning/40 bg-warning/5 p-3">
            <p className="mb-2 text-sm font-medium">Copy your key now. It won't be shown again.</p>
            <CopyBlock text={newKey} />
          </div>
        )}
      </div>

      <div className="mt-6">
        <h3 className="mb-2 text-sm font-medium">Client setup</h3>
        <Tabs defaultValue="claude">
          <TabsList>
            <TabsTrigger value="claude">Claude Desktop</TabsTrigger>
            <TabsTrigger value="cursor">Cursor</TabsTrigger>
            <TabsTrigger value="code">Claude Code</TabsTrigger>
          </TabsList>
          <TabsContent value="claude" className="mt-3 space-y-2">
            <p className="text-xs text-muted-foreground">
              Add to <code>claude_desktop_config.json</code> (Settings → Developer → Edit config), then restart Claude.
              Needs Node.js.
            </p>
            <CopyBlock text={configs.claude} />
          </TabsContent>
          <TabsContent value="cursor" className="mt-3 space-y-2">
            <p className="text-xs text-muted-foreground">
              Add to <code>~/.cursor/mcp.json</code> (or <code>.cursor/mcp.json</code> in a project).
            </p>
            <CopyBlock text={configs.cursor} />
          </TabsContent>
          <TabsContent value="code" className="mt-3 space-y-2">
            <p className="text-xs text-muted-foreground">Run in your terminal.</p>
            <CopyBlock text={configs.code} />
          </TabsContent>
        </Tabs>
      </div>
    </Card>
  );
}
