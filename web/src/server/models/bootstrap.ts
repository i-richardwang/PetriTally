import type { Connection } from "../infra/db/connection";
import { installBuiltinModels } from "./registry";

/** Runs migrations and registers builtins; closes the connection if either fails. */
export async function prepareDatabase(
  connection: Connection,
): Promise<Connection> {
  try {
    await connection.migrate();
    await installBuiltinModels(connection.db);
  } catch (error) {
    await connection.close();
    throw error;
  }
  return connection;
}
