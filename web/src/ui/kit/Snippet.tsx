import { CopyButton } from "./CopyButton";

export function Snippet({ children }: { children: string }) {
  return (
    <div className="ui-snippet">
      <code className="ui-snippet-code">{children}</code>
      <CopyButton content={children} />
    </div>
  );
}
