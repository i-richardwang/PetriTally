import { z } from "zod";

import { corpusOperations } from "./corpus";
import type { AgentOperation } from "./definition";
import { experimentOperations } from "./experiments";
import { inferenceOperations } from "./inference";
import { modelOperations } from "./models";
import { trainingOperations } from "./training";

// Operation names are part of the public HTTP and MCP contract.
const operations: readonly AgentOperation[] = [
  ...experimentOperations,
  ...corpusOperations,
  ...modelOperations,
  ...trainingOperations,
  ...inferenceOperations,
];

export const agentOperations: ReadonlyMap<string, AgentOperation> = new Map(
  operations.map((operation) => [operation.name, operation]),
);

export function describeAgentOperations(scopes?: readonly string[]): {
  name: string;
  description: string;
  kind: AgentOperation["kind"];
  scopes: readonly string[];
  destructive: boolean;
  input: unknown;
  output: unknown;
}[] {
  return [...agentOperations.values()]
    .filter(
      (operation) =>
        !scopes || operation.scopes.some((scope) => scopes.includes(scope)),
    )
    .map(({ scopes, name, description, kind, destructive, input, output }) => ({
      scopes,
      name,
      description,
      kind,
      destructive,
      input: z.toJSONSchema(input, { io: "input" }),
      output: z.toJSONSchema(output, { io: "output" }),
    }));
}
