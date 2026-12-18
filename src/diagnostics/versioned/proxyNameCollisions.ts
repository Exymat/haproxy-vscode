/** Flags shared section names that HAProxy warns about or rejects. */

import {
  PROXY_NAME_COLLISION_CODE,
  proxyNameCollisionDiagnostics,
} from "../proxyNameCollisionDiagnostics";
import type { WorkspaceVersionedRule } from "./types";

export const proxyNameCollisionsRule: WorkspaceVersionedRule = {
  id: "proxy-name-collisions",
  codes: [PROXY_NAME_COLLISION_CODE],
  appliesTo: {},
  scope: "workspace",
  run: (document, workspaceIndex, schema) =>
    proxyNameCollisionDiagnostics(document, workspaceIndex, schema),
};
