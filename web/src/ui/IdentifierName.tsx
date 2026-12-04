import { cloneElement, type ReactElement } from "react";

import { identifierLabel } from "../domain/identifiers/schema";
import { Tooltip } from "./kit/Tooltip";

export function IdentifierName({
  id,
  render = <span />,
}: {
  id: string;
  render?: ReactElement;
}) {
  const label = identifierLabel(id);
  const name = cloneElement(render, undefined, label);
  return label === id ? name : <Tooltip title={id}>{name}</Tooltip>;
}
