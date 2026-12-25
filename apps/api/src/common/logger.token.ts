import { InjectionToken } from "@nestjs/common";
import { Logger } from "pino";

export const PINO_LOGGER: InjectionToken<Logger> = Symbol("PINO_LOGGER");
