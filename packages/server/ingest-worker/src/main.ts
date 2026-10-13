import { windowSteps } from "./pipeline";
import { runWorkerProcess } from "./process";

await runWorkerProcess((admitted, api) => windowSteps(admitted, api));
