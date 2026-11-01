import { Download } from "lucide-react";
import { BRAND } from "@/lib/brand";
import { Button } from "../ui/button";

export function ExtensionDownloadButton() {
  return (
    <Button asChild>
      <a href={BRAND.extensionUrl} download>
        <Download /> Download the extension
      </a>
    </Button>
  );
}

export function ExtensionInstallSteps() {
  return (
    <ol className="list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
      <li>Download the zip and unzip it. Keep the folder, because the browser loads the extension from it.</li>
      <li>
        In Chrome, Edge or Brave open <code>chrome://extensions</code> and turn on <strong>Developer mode</strong>.
      </li>
      <li>
        Click <strong>Load unpacked</strong> and pick the <code>askvdio-extension</code> folder.
      </li>
      <li>
        Click the {BRAND.name} icon in your toolbar and choose <strong>Connect to {BRAND.name}</strong>.
      </li>
    </ol>
  );
}
