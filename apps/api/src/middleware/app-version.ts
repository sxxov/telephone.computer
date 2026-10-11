import {
  APP_VERSION_HEADER,
  type UpgradeRequired,
} from "@telephone/contracts/http/app-version";
import { type } from "arktype";
import { createMiddleware } from "hono/factory";
import type { ApiEnvironment } from "../app";
import { AppVersion } from "../env";

export function appVersion(minVersion: string) {
  const minimum = minVersion.split(".").map(Number);
  return createMiddleware<ApiEnvironment>(async (context, next) => {
    const version = AppVersion(context.req.header(APP_VERSION_HEADER));
    let accepted = false;
    if (!(version instanceof type.errors)) {
      accepted = true;
      for (const [index, part] of version.split(".").entries()) {
        const difference = Number(part) - Number(minimum[index]);
        if (difference !== 0) {
          accepted = difference > 0;
          break;
        }
      }
    }
    if (!accepted) {
      const response: UpgradeRequired = {
        kind: "upgrade_required",
        minVersion,
      };
      return context.json(response, 426);
    }
    await next();
  });
}
