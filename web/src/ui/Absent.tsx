import { m } from "../paraglide/messages";
import { Text } from "./kit/Text";

export function Absent() {
  return (
    <Text as="span" type="quaternary">
      <span aria-hidden>—</span>
      <span className="sr-only">{m.ui_no_data()}</span>
    </Text>
  );
}
