import { Snippet } from "./kit/Snippet";
import { Text } from "./kit/Text";

export function CopyableCode({
  value,
  label,
  description,
}: {
  value: string;
  label: string;
  description?: string;
}) {
  return (
    <div className="flex flex-col gap-2">
      <Text weight="medium">{label}</Text>
      <Snippet>{value}</Snippet>
      {description ? (
        <Text size="xs" type="tertiary">
          {description}
        </Text>
      ) : null}
    </div>
  );
}
