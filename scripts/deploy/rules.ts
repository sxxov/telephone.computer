// What makes an answer to a deploy question usable. The questions check typed answers with these, and the command line
// checks a flag's value with the same functions, so a flag is held to exactly what the prompt would accept.

export { cloudNameProblem } from "./backend/names";

/** A Fly region code is three letters. */
export const regionProblem = (value: string) =>
  /^[a-z]{3}$/.test(value) ? undefined : "a three-letter Fly region code";

/** The store slots the owner made in the consoles (deploy/stores.md). */
export const slotsProblem = (value: string) =>
  /^[1-5]$/.test(value) ? undefined : "a number from 1 to 5";

const HOST =
  /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/** An API or relay host name. */
export const hostProblem = (value: string) =>
  HOST.test(value) ? undefined : "a host name like api.example.com";

/** An organization slug or a group name as Fly and Turso print them. */
export const slugProblem = (value: string) =>
  /^[a-z0-9][a-z0-9-]*$/.test(value)
    ? undefined
    : "lowercase letters, digits and dashes";
