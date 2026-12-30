export function greet(name) {
  return `hi, ${name}`;
}
// interrupted rename: sayHello partially introduced but greet still exported
export function sayHello(name) {
  return greet(name);
}
