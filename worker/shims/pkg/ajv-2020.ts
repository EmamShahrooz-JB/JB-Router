/**
 * Ajv-compatible facade backed by @cfworker/json-schema.
 *
 * Ajv compiles schemas with `new Function`, which the Workers runtime forbids.
 * @cfworker/json-schema interprets the schema instead (draft 2020-12), so tool
 * argument validation keeps its real behaviour on this platform.
 */
import { Validator, type Schema } from "@cfworker/json-schema";

export type ValidateFunction = (data: unknown) => boolean;

export default class Ajv2020 {
  constructor(_options: Record<string, unknown> = {}) {}

  compile(schema: Schema | boolean): ValidateFunction {
    if (typeof schema === "boolean") return () => schema;
    const validator = new Validator(schema, "2020-12", true);
    return (data: unknown) => validator.validate(data).valid;
  }
}
