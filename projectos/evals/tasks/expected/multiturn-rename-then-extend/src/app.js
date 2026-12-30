import { sayHello, sayGoodbye } from "./greeter.js";
export function run(name) {
  return `${sayHello(name)} / ${sayGoodbye(name)}`;
}
